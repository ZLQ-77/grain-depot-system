// 2号调拨：草稿→在途→收货，跨库与仓间共用一套流程。
// 发运扣来源库存并写out流水，收货增目标库存并写in流水，两端在同一事务内完成。
import {hasVehicleDepot} from '../logistics/fleet.js';
import { HttpError } from '../../shared/http.js';
import { tasksForTransfer, checkTaskResources, closeTask } from '../transport/service.js';
import { withTransaction, quantity, normalizeRow, isDuplicate, toDbDateTime } from '../../data/writer.js';
import { applyStockAlarm, currentThreshold } from './stock-alarm.js';
import { lockInventory, assertCapacity, applyStockDelta, writeFlow, linkBusinessFlow, round2 } from './inventory-core.js';

const pageParams = query => {
  const page = Number(query.page || 1);
  const pageSize = Number(query.page_size || 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw new HttpError(400, 'page 为正整数，page_size 范围1至100');
  return { page, pageSize, offset: (page - 1) * pageSize };
};

const transferSelect = `SELECT t.transfer_id,t.source_inventory_id,i.depot_id AS source_depot_id,
  sd.depot_name AS source_depot_name,i.warehouse_id AS source_warehouse_id,sw.warehouse_name AS source_warehouse_name,
  i.material_id,m.material_name,t.target_warehouse_id,tw.depot_id AS target_depot_id,td.depot_name AS target_depot_name,
  tw.warehouse_name AS target_warehouse_name,t.quantity,t.status,t.created_by,cu.real_name AS created_by_name,
  t.dispatched_by,du.real_name AS dispatched_by_name,t.received_by,ru.real_name AS received_by_name,
  t.created_at,t.dispatched_at,t.received_at,t.request_id,t.remark,
  t.cancelled_by,xu.real_name AS cancelled_by_name,t.cancelled_at,t.cancel_reason,
  rd.flow_id AS dispatch_flow_id,rr.flow_id AS receipt_flow_id
  FROM t_transfer t
  JOIN t_grain_inventory i ON i.inventory_id=t.source_inventory_id
  JOIN t_grain_depot sd ON sd.depot_id=i.depot_id
  LEFT JOIN t_warehouse sw ON sw.warehouse_id=i.warehouse_id
  JOIN t_grain_material m ON m.material_id=i.material_id
  JOIN t_warehouse tw ON tw.warehouse_id=t.target_warehouse_id
  JOIN t_grain_depot td ON td.depot_id=tw.depot_id
  LEFT JOIN t_user cu ON cu.user_id=t.created_by
  LEFT JOIN t_user du ON du.user_id=t.dispatched_by
  LEFT JOIN t_user ru ON ru.user_id=t.received_by
  LEFT JOIN t_user xu ON xu.user_id=t.cancelled_by
  LEFT JOIN t_business_flow_ref rd ON rd.business_type='transfer' AND rd.business_id=t.transfer_id AND rd.phase='dispatch'
  LEFT JOIN t_business_flow_ref rr ON rr.business_type='transfer' AND rr.business_id=t.transfer_id AND rr.phase='receipt'`;

const transferFrom = ` FROM t_transfer t
  JOIN t_grain_inventory i ON i.inventory_id=t.source_inventory_id
  JOIN t_warehouse tw ON tw.warehouse_id=t.target_warehouse_id`;

// 仓管按“本库相关”可见：调出或调入任一端属于该库都算。
// direction=out 只看本库调出，direction=in 只看本库调入（“待本库收货”用 in + status=in_transit）。
const transferFilter = query => {
  if (query.direction && !query.depot_id)
    throw new HttpError(400, 'direction 需要与 depot_id 一起使用');
  const where = [];
  const params = [];
  if (query.depot_id) { where.push('(i.depot_id=? OR tw.depot_id=?)'); params.push(query.depot_id, query.depot_id); }
  if (query.direction === 'in') { where.push('tw.depot_id=?'); params.push(query.depot_id); }
  if (query.direction === 'out') { where.push('i.depot_id=?'); params.push(query.depot_id); }
  if (query.status) { where.push('t.status=?'); params.push(query.status); }
  if (query.source_warehouse_id) { where.push('i.warehouse_id=?'); params.push(query.source_warehouse_id); }
  if (query.target_warehouse_id) { where.push('t.target_warehouse_id=?'); params.push(query.target_warehouse_id); }
  // 6号报表在途量需随品种筛选：按来源库存的品种过滤，与在库明细同口径。
  if (query.material_id) { where.push('i.material_id=?'); params.push(query.material_id); }
  if (query.start_time) { where.push('t.created_at>=?'); params.push(toDbDateTime(query.start_time)); }
  if (query.end_time) { where.push('t.created_at<?'); params.push(toDbDateTime(query.end_time)); }
  if (query.keyword) {
    where.push('(CAST(t.transfer_id AS CHAR) LIKE ? OR t.remark LIKE ?)');
    params.push('%' + query.keyword + '%', '%' + query.keyword + '%');
  }
  return { clause: where.length ? ' WHERE ' + where.join(' AND ') : '', params };
};

// 6号报表专用：只取在途汇总，复用同一筛选口径，不返回明细。
export async function queryTransitSummary(repository, filters = {}) {
  if (repository.mode !== 'mysql') return { in_transit_quantity: 0 };
  const { clause, params } = transferFilter(filters);
  const [rows] = await repository.pool.execute(
    `SELECT COALESCE(SUM(t.quantity),0) AS total` + transferFrom + clause +
    (clause ? ' AND t.status=\'in_transit\'' : " WHERE t.status='in_transit'"), params);
  return { in_transit_quantity: Number(rows[0].total) };
}

// 6号报表专用：在途调拨单明细，供单独导出，与在途汇总同一筛选口径。
export async function queryTransitRows(repository, filters = {}) {
  if (repository.mode !== 'mysql') return [];
  const { clause, params } = transferFilter(filters);
  const [rows] = await repository.pool.execute(
    transferSelect + clause + (clause ? ' AND t.status=\'in_transit\'' : " WHERE t.status='in_transit'") +
    ' ORDER BY t.dispatched_at DESC,t.transfer_id DESC', params);
  return rows.map(normalizeRow);
}

export async function listTransfers(repository, query) {
  const { page, pageSize, offset } = pageParams(query);
  if (repository.mode !== 'mysql') return { items: [], total: 0, page, page_size: pageSize, summary: { in_transit_quantity: 0 }, data_mode: repository.mode };
  const { clause, params } = transferFilter(query);
  const [rows] = await repository.pool.execute(
    transferSelect + clause + ` ORDER BY t.created_at DESC,t.transfer_id DESC LIMIT ${pageSize} OFFSET ${offset}`, params);
  const [totals] = await repository.pool.execute('SELECT COUNT(*) AS total' + transferFrom + clause, params);
  const [transit] = await repository.pool.execute(
    `SELECT COALESCE(SUM(t.quantity),0) AS total` + transferFrom + clause +
    (clause ? ' AND t.status=\'in_transit\'' : " WHERE t.status='in_transit'"), params);
  return {
    items: rows.map(normalizeRow), total: Number(totals[0].total), page, page_size: pageSize,
    summary: { in_transit_quantity: Number(transit[0].total) }
  };
}

export async function getTransfer(repository, transferId) {
  if (repository.mode !== 'mysql') throw new HttpError(404, '调拨单不存在');
  const [rows] = await repository.pool.execute(transferSelect + ' WHERE t.transfer_id=? LIMIT 1', [transferId]);
  if (!rows.length) throw new HttpError(404, '调拨单不存在');
  return normalizeRow(rows[0]);
}

const sameBusiness = (row, body, user) =>
  String(row.source_inventory_id) === String(body.source_inventory_id) &&
  String(row.target_warehouse_id) === String(body.target_warehouse_id) &&
  sameDepots(row, body) &&
  Number(row.quantity) === Number(quantity(body.quantity)) &&
  (row.remark ?? '') === (body.remark ?? '') &&
  String(row.created_by) === String(user.user_id);

const sameDepots = (row, body) => (!body.source_depot_id || String(row.source_depot_id) === body.source_depot_id) &&
  (!body.target_depot_id || String(row.target_depot_id) === body.target_depot_id);

async function lockTransferDepots(connection, sourceDepot, targetDepot) {
  const ids = [...new Set([String(sourceDepot), String(targetDepot)])].sort((left, right) => BigInt(left) < BigInt(right) ? -1 : 1);
  for (const id of ids) await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [id]);
}

export async function createTransfer(repository, body, user) {
  const qty = Number(quantity(body.quantity));
  try {
    return await withTransaction(repository, async connection => {
      const [replayed] = await connection.execute(transferSelect + ' WHERE t.request_id=? LIMIT 1', [body.request_id]);
      if (replayed.length) {
        if (!sameBusiness(replayed[0], body, user))
          throw new HttpError(409, '相同 request_id 已用于不同调拨单，请生成新的 request_id');
        return { transfer: normalizeRow(replayed[0]), replayed: true };
      }
      const [sources] = await connection.execute(
        'SELECT inventory_id,depot_id,warehouse_id,material_id,available_quantity FROM t_grain_inventory WHERE inventory_id=?',
        [body.source_inventory_id]);
      if (!sources.length) throw new HttpError(404, '来源库存不存在');
      const source = sources[0];
      const [targets] = await connection.execute(
        'SELECT * FROM t_warehouse WHERE warehouse_id=?', [body.target_warehouse_id]);
      if (!targets.length) throw new HttpError(404, '目标仓房不存在');
      const target = targets[0];
      if (source.warehouse_id === null || source.warehouse_id === undefined)
        throw new HttpError(409, '来源库存未关联仓房，请先在仓房库存中补齐后再办理调拨');
      if (String(source.warehouse_id) === String(body.target_warehouse_id))
        throw new HttpError(409, '调出与调入不能是同一仓房');
      if (!sameDepots({source_depot_id:source.depot_id,target_depot_id:target.depot_id}, body))
        throw new HttpError(400, '所选粮库与调出库存或调入仓房不匹配');
      await lockTransferDepots(connection,source.depot_id,target.depot_id);
      const { warehouse } = await lockInventory(connection, body.source_inventory_id);
      if (!warehouse || !['正常','停止入库'].includes(warehouse.status))
        throw new HttpError(409, '调出仓房状态不允许新建调拨');
      const [[destination]] = await connection.execute('SELECT status FROM t_warehouse WHERE warehouse_id=?',[body.target_warehouse_id]);
      if (!destination || destination.status !== '正常') throw new HttpError(409, '调入仓房不接收入库，不能新建调拨');
      let result;
      try {
        const [inserted] = await connection.execute(
          `INSERT INTO t_transfer (source_inventory_id,target_warehouse_id,quantity,status,created_by,created_at,request_id,remark)
           VALUES (?,?,?,'draft',?,NOW(),?,?)`,
          [body.source_inventory_id, body.target_warehouse_id, qty, user.user_id, body.request_id, body.remark ?? null]);
        result = inserted;
      } catch (error) {
        // 并发同request_id：唯一键拦截，回滚后由外层按幂等重放处理，不能变成500。
        if (isDuplicate(error, 'uk_transfer_request')) throw new HttpError(409, 'request_id 并发重复，请重试');
        throw error;
      }
      const [rows] = await connection.execute(transferSelect + ' WHERE t.transfer_id=?', [result.insertId]);
      return { transfer: normalizeRow(rows[0]), replayed: false };
    });
  } catch (error) {
    if (error.status === 409 && /request_id/.test(error.message) && repository.pool) {
      const [rows] = await repository.pool.execute(transferSelect + ' WHERE t.request_id=? LIMIT 1', [body.request_id]);
      if (rows.length) {
        if (!sameBusiness(rows[0], body, user)) throw new HttpError(409, '相同 request_id 已用于不同调拨单，请生成新的 request_id');
        return { transfer: normalizeRow(rows[0]), replayed: true };
      }
    }
    throw error;
  }
}

const statusMessage = {
  draft: '调拨单尚未发运，不能执行该操作',
  in_transit: '调拨单已在途，不能执行该操作',
  received: '调拨单已收货，不能执行该操作',
  cancelled: '调拨单已取消，不能执行该操作'
};

// 发运前的接收条件预检查：只读，不加锁、不预留容量。
// 目的是避免“目标仓早已停用/明显没容量还发运”；最终能否收货仍以收货事务的重新校验为准。
async function assertReceivable(connection, warehouseId, qty, sourceDepotId) {
  const [warehouses] = await connection.execute('SELECT * FROM t_warehouse WHERE warehouse_id=?', [warehouseId]);
  if (!warehouses.length) throw new HttpError(404, '目标仓房不存在');
  const warehouse = warehouses[0];
  if (warehouse.status !== '正常')
    throw new HttpError(409, `目标仓房当前状态为「${warehouse.status}」，不能发运`);
  const [[used]] = await connection.execute(
    'SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE warehouse_id=?', [warehouse.warehouse_id]);
  const capacity = Number(warehouse.total_capacity);
  if (Number(used.total) + qty > capacity + 0.000001)
    throw new HttpError(409, `目标仓房剩余容量不足：已占用 ${Number(used.total)} 吨，容量 ${capacity} 吨，本次 ${qty} 吨`);
  const [[depot]] = await connection.execute(
    'SELECT total_capacity FROM t_grain_depot WHERE depot_id=?', [warehouse.depot_id]);
  if (depot && String(sourceDepotId) !== String(warehouse.depot_id)) {
    const [[depotUsed]] = await connection.execute(
      'SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE depot_id=?', [warehouse.depot_id]);
    if (Number(depotUsed.total) + qty > Number(depot.total_capacity) + 0.000001)
      throw new HttpError(409, `目标粮库剩余容量不足：已占用 ${Number(depotUsed.total)} 吨，总容量 ${Number(depot.total_capacity)} 吨`);
  }
}

export async function dispatchTransfer(repository, transferId, user) {
  return withTransaction(repository, async connection => {
    const [records] = await connection.execute(
      'SELECT * FROM t_transfer WHERE transfer_id=? FOR UPDATE', [transferId]);
    if (!records.length) throw new HttpError(404, '调拨单不存在');
    const record = records[0];
    if (record.status !== 'draft') throw new HttpError(409, statusMessage[record.status] || '调拨单状态不允许发运');
    const [[source]] = await connection.execute('SELECT depot_id FROM t_grain_inventory WHERE inventory_id=?',[record.source_inventory_id]);
    const [[target]] = await connection.execute('SELECT depot_id FROM t_warehouse WHERE warehouse_id=?',[record.target_warehouse_id]);
    if (!source || !target) throw new HttpError(404, '调出库存或调入仓房不存在');
    const tasks=await tasksForTransfer(connection,transferId,{requireBinding:String(source.depot_id)!==String(target.depot_id)});
    if(tasks.length&&tasks.some(t=>t.assigned_quantity!=null)&&Math.abs(tasks.reduce((n,t)=>n+Number(t.assigned_quantity),0)-Number(record.quantity))>.00001)throw new HttpError(409,'车辆配载合计与调拨数量不一致，请检查配载');
    for(const task of tasks){
      if(task.status!=='assigned')throw new HttpError(409,'运输任务状态不允许发运');
      await checkTaskResources(connection,task,task.assigned_quantity??record.quantity);
    }
    await lockTransferDepots(connection,source.depot_id,target.depot_id);
    const { inventory, depot, warehouse } = await lockInventory(connection, record.source_inventory_id);
    if (!warehouse || !['正常','停止入库'].includes(warehouse.status)) throw new HttpError(409, '调出仓房状态不允许发运');
    const qty = round2(record.quantity);
    if (round2(inventory.available_quantity) + 0.000001 < qty)
      throw new HttpError(409, `可用库存不足：当前可用 ${round2(inventory.available_quantity)} 吨，调拨 ${qty} 吨`);
    await assertReceivable(connection, record.target_warehouse_id, qty, source.depot_id);

    const change = await applyStockDelta(connection, { inventory, delta: -qty });
    const flowId = await writeFlow(connection, {
      inventoryId: record.source_inventory_id, flowType: 'out', qty, ...change,
      operatorUserId: user.user_id, requestId: `TRF-${transferId}-OUT`,
      remark: `调拨出库至仓房${record.target_warehouse_id}`.slice(0, 200)
    });
    await linkBusinessFlow(connection, { flowId, businessType: 'transfer', businessId: transferId, phase: 'dispatch' });

    const [updated] = await connection.execute(
      `UPDATE t_transfer SET status='in_transit',dispatched_by=?,dispatched_at=NOW()
       WHERE transfer_id=? AND status='draft'`, [user.user_id, transferId]);
    if (!updated.affectedRows) throw new HttpError(409, '调拨单状态已变化，请刷新后重试');
    for(const task of tasks){
      await connection.execute("UPDATE t_transport_task SET status='in_transit',updated_at=NOW() WHERE task_id=?",[task.task_id]);
      if(await hasVehicleDepot(connection)){
        await connection.execute('UPDATE t_vehicle_depot SET current_depot_id=NULL,updated_at=NOW() WHERE vehicle_id=?',[task.vehicle_id]);
        await connection.execute("UPDATE t_vehicle SET status='运输中' WHERE vehicle_id=?",[task.vehicle_id]);
      }
    }

    await applyStockAlarm(connection, {
      inventoryId: record.source_inventory_id, depotId: depot.depot_id, stockQuantity: change.afterStock,
      minQuantity: await currentThreshold(connection, record.source_inventory_id)
    });

    const [rows] = await connection.execute(transferSelect + ' WHERE t.transfer_id=?', [transferId]);
    return { transfer: normalizeRow(rows[0]), flow_id: String(flowId) };
  });
}

export async function receiveTransfer(repository, transferId, user) {
  return withTransaction(repository, async connection => {
    const [records] = await connection.execute(
      'SELECT * FROM t_transfer WHERE transfer_id=? FOR UPDATE', [transferId]);
    if (!records.length) throw new HttpError(404, '调拨单不存在');
    const record = records[0];
    if (record.status !== 'in_transit') throw new HttpError(409, statusMessage[record.status] || '调拨单状态不允许收货');
    const tasks=await tasksForTransfer(connection,transferId);

    const [sources] = await connection.execute(
      'SELECT material_id FROM t_grain_inventory WHERE inventory_id=?', [record.source_inventory_id]);
    if (!sources.length) throw new HttpError(404, '来源库存不存在');
    const materialId = sources[0].material_id;

    const [preview] = await connection.execute(
      'SELECT depot_id FROM t_warehouse WHERE warehouse_id=?', [record.target_warehouse_id]);
    if (!preview.length) throw new HttpError(404, '目标仓房不存在');
    // 固定顺序：目标粮库→目标仓房→目标库存。
    const [depots] = await connection.execute(
      'SELECT * FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [preview[0].depot_id]);
    if (!depots.length) throw new HttpError(404, '目标粮库不存在');
    const [warehouses] = await connection.execute(
      'SELECT * FROM t_warehouse WHERE warehouse_id=? FOR UPDATE', [record.target_warehouse_id]);
    if (!warehouses.length) throw new HttpError(404, '目标仓房不存在');
    const warehouse = warehouses[0];
    if (user.role === '粮库管理员' && String(user.depot_id) !== String(warehouse.depot_id))
      throw new HttpError(403, '仅目标粮库的仓管可以收货');
    if (warehouse.status !== '正常') throw new HttpError(409, '目标仓房不处于正常状态，不能收货');

    let [targetRows] = await connection.execute(
      'SELECT * FROM t_grain_inventory WHERE warehouse_id=? AND material_id=? FOR UPDATE',
      [warehouse.warehouse_id, materialId]);
    if (!targetRows.length) {
      // 目标仓房还没有该品种库存时自动建零余额行，否则收货无行可挂。
      try {
        const [insert] = await connection.execute(
          `INSERT INTO t_grain_inventory (depot_id,warehouse_id,material_id,stock_quantity,available_quantity,
             storage_capacity,update_time) VALUES (?,?,?,0,0,0,NOW())`,
          [warehouse.depot_id, warehouse.warehouse_id, materialId]);
        [targetRows] = await connection.execute(
          'SELECT * FROM t_grain_inventory WHERE inventory_id=? FOR UPDATE', [insert.insertId]);
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        [targetRows] = await connection.execute(
          'SELECT * FROM t_grain_inventory WHERE warehouse_id=? AND material_id=? FOR UPDATE',
          [warehouse.warehouse_id, materialId]);
      }
    }
    const target = targetRows[0];
    const qty = round2(record.quantity);
    await assertCapacity(connection, { depot: depots[0], warehouse, addQuantity: qty });

    const change = await applyStockDelta(connection, { inventory: target, delta: qty });
    const flowId = await writeFlow(connection, {
      inventoryId: target.inventory_id, flowType: 'in', qty, ...change,
      operatorUserId: user.user_id, requestId: `TRF-${transferId}-IN`,
      remark: `调拨入库：来源库存${record.source_inventory_id}`.slice(0, 200)
    });
    await linkBusinessFlow(connection, { flowId, businessType: 'transfer', businessId: transferId, phase: 'receipt' });

    const [updated] = await connection.execute(
      `UPDATE t_transfer SET status='received',received_by=?,received_at=NOW()
       WHERE transfer_id=? AND status='in_transit'`, [user.user_id, transferId]);
    if (!updated.affectedRows) throw new HttpError(409, '调拨单状态已变化，请刷新后重试');
    for(const task of tasks)await closeTask(connection,task,'closed','调拨已人工确认收货');

    await applyStockAlarm(connection, {
      inventoryId: target.inventory_id, depotId: warehouse.depot_id, stockQuantity: change.afterStock,
      minQuantity: await currentThreshold(connection, target.inventory_id)
    });

    const [rows] = await connection.execute(transferSelect + ' WHERE t.transfer_id=?', [transferId]);
    return { transfer: normalizeRow(rows[0]), flow_id: String(flowId), target_inventory_id: String(target.inventory_id) };
  });
}

export async function cancelTransfer(repository, transferId, body, user) {
  return withTransaction(repository, async connection => {
    const [records] = await connection.execute(
      'SELECT * FROM t_transfer WHERE transfer_id=? FOR UPDATE', [transferId]);
    if (!records.length) throw new HttpError(404, '调拨单不存在');
    if (records[0].status !== 'draft') throw new HttpError(409, statusMessage[records[0].status] || '仅草稿调拨单可取消');
    const tasks=await tasksForTransfer(connection,transferId);
    const [updated] = await connection.execute(
      `UPDATE t_transfer SET status='cancelled',cancelled_by=?,cancelled_at=NOW(),cancel_reason=?
       WHERE transfer_id=? AND status='draft'`,
      [user.user_id, body?.reason ?? null, transferId]);
    if (!updated.affectedRows) throw new HttpError(409, '调拨单状态已变化，请刷新后重试');
    for(const task of tasks)await closeTask(connection,task,'cancelled','调拨草稿已取消');
    const [rows] = await connection.execute(transferSelect + ' WHERE t.transfer_id=?', [transferId]);
    return normalizeRow(rows[0]);
  });
}
