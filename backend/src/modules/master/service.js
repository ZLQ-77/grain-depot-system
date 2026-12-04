// 2号业务层：主数据维护、零余额库存组合、出入库事务、流水查询、最低库存阈值与库存告警。
import { HttpError } from '../../shared/http.js';
import { withTransaction, requireMysql, toDbDateTime, normalizeRow, normalizeRows, quantity, isDuplicate, isForeignKey } from '../../data/writer.js';
import { applyStockAlarm, currentThreshold } from './stock-alarm.js';
import { flowSelect, flowReportSelect } from './inventory-core.js';

const pageParams = query => {
  const page = Number(query.page || 1);
  const pageSize = Number(query.page_size || 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw new HttpError(400, 'page 为正整数，page_size 范围1至100');
  return { page, pageSize, offset: (page - 1) * pageSize };
};

const count = async (connection, sql, params) => Number((await connection.execute(sql, params))[0][0].total);

const emptyPage = (page, pageSize, mode) => ({ items: [], total: 0, page, page_size: pageSize, data_mode: mode });

/* ---------------- 粮库 ---------------- */

export async function createDepot(repository, body) {
  return withTransaction(repository, async connection => {
    try {
      const [result] = await connection.execute(
        `INSERT INTO t_grain_depot (depot_code,depot_name,depot_type,area_code,address,longitude,latitude,total_capacity,status,update_time)
         VALUES (?,?,?,?,?,?,?,?,?,NOW())`,
        [body.depot_code, body.depot_name, body.depot_type ?? null, body.area_code, body.address ?? null,
          body.longitude, body.latitude, quantity(body.total_capacity), body.status ?? '正常']);
      const [rows] = await connection.execute('SELECT * FROM t_grain_depot WHERE depot_id=?', [result.insertId]);
      return normalizeRow(rows[0]);
    } catch (error) {
      if (isDuplicate(error)) throw new HttpError(409, '粮库编码已存在');
      throw error;
    }
  });
}

export async function updateDepot(repository, depotId, body) {
  return withTransaction(repository, async connection => {
    const [existing] = await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [depotId]);
    if (!existing.length) throw new HttpError(404, '粮库不存在');
    const [used] = await connection.execute(
      'SELECT COALESCE(SUM(storage_capacity),0) AS total FROM t_grain_inventory WHERE depot_id=?', [depotId]);
    const capacity = Number(quantity(body.total_capacity));
    if (Number(used[0].total) > capacity)
      throw new HttpError(409, `粮库总容量不能小于已占用容量 ${Number(used[0].total)} 吨`);
    // 仓房分配容量合计也不能超过粮库总容量，与“仓房容量不得超过所属粮库”双向一致。
    if (await repository.hasFoundation?.()) {
      const [[allocated]] = await connection.execute(
        'SELECT COALESCE(SUM(total_capacity),0) AS total FROM t_warehouse WHERE depot_id=?', [depotId]);
      if (Number(allocated.total) > capacity + 0.000001)
        throw new HttpError(409, `粮库总容量不能小于仓房分配容量合计 ${Number(allocated.total)} 吨`);
    }
    try {
      await connection.execute(
        `UPDATE t_grain_depot SET depot_code=?,depot_name=?,depot_type=?,area_code=?,address=?,longitude=?,latitude=?,
           total_capacity=?,status=?,update_time=NOW() WHERE depot_id=?`,
        [body.depot_code, body.depot_name, body.depot_type ?? null, body.area_code, body.address ?? null,
          body.longitude, body.latitude, capacity, body.status ?? '正常', depotId]);
    } catch (error) {
      if (isDuplicate(error)) throw new HttpError(409, '粮库编码已存在');
      throw error;
    }
    const [rows] = await connection.execute('SELECT * FROM t_grain_depot WHERE depot_id=?', [depotId]);
    return normalizeRow(rows[0]);
  });
}

export async function deleteDepot(repository, depotId) {
  return withTransaction(repository, async connection => {
    const [existing] = await connection.execute('SELECT * FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [depotId]);
    if (!existing.length) throw new HttpError(404, '粮库不存在');
    const [stock] = await connection.execute(
      'SELECT COUNT(*) AS total, COALESCE(SUM(stock_quantity),0) AS quantity FROM t_grain_inventory WHERE depot_id=?', [depotId]);
    if (Number(stock[0].total) > 0)
      throw new HttpError(409, Number(stock[0].quantity) > 0
        ? `该粮库仍有库存 ${Number(stock[0].quantity)} 吨，不能删除`
        : '该粮库仍有库存记录，不能删除');
    for (const [sql, message] of [
      ['SELECT COUNT(*) AS total FROM t_route WHERE start_depot_id=? OR end_depot_id=?', '该粮库被运输路线引用，不能删除'],
      ['SELECT COUNT(*) AS total FROM t_iot_data WHERE depot_id=?', '该粮库存在粮情采集数据，不能删除'],
      ['SELECT COUNT(*) AS total FROM t_alarm_event WHERE depot_id=?', '该粮库存在告警记录，不能删除'],
      ['SELECT COUNT(*) AS total FROM t_environment_threshold WHERE depot_id=?', '该粮库已配置温湿度阈值，不能删除']
    ]) {
      const params = message.includes('路线') ? [depotId, depotId] : [depotId];
      if (await count(connection, sql, params)) throw new HttpError(409, message);
    }
    try {
      await connection.execute('DELETE FROM t_grain_depot WHERE depot_id=?', [depotId]);
    } catch (error) {
      if (isForeignKey(error)) throw new HttpError(409, '该粮库仍被其他业务数据引用，不能删除');
      throw error;
    }
    return normalizeRow(existing[0]);
  });
}

/* ---------------- 粮食品种 ---------------- */

export async function createMaterial(repository, body) {
  return withTransaction(repository, async connection => {
    try {
      const [result] = await connection.execute(
        `INSERT INTO t_grain_material (material_code,material_name,grain_type,grade,unit,moisture_standard,remark)
         VALUES (?,?,?,?,?,?,?)`,
        [body.material_code, body.material_name, body.grain_type ?? null, body.grade ?? null,
          body.unit ?? '吨', body.moisture_standard ?? null, body.remark ?? null]);
      const [rows] = await connection.execute('SELECT * FROM t_grain_material WHERE material_id=?', [result.insertId]);
      return normalizeRow(rows[0]);
    } catch (error) {
      if (isDuplicate(error)) throw new HttpError(409, '物资编码已存在');
      throw error;
    }
  });
}

export async function updateMaterial(repository, materialId, body) {
  return withTransaction(repository, async connection => {
    const [existing] = await connection.execute('SELECT material_id FROM t_grain_material WHERE material_id=? FOR UPDATE', [materialId]);
    if (!existing.length) throw new HttpError(404, '物资不存在');
    try {
      await connection.execute(
        `UPDATE t_grain_material SET material_code=?,material_name=?,grain_type=?,grade=?,unit=?,moisture_standard=?,remark=?
         WHERE material_id=?`,
        [body.material_code, body.material_name, body.grain_type ?? null, body.grade ?? null,
          body.unit ?? '吨', body.moisture_standard ?? null, body.remark ?? null, materialId]);
    } catch (error) {
      if (isDuplicate(error)) throw new HttpError(409, '物资编码已存在');
      throw error;
    }
    const [rows] = await connection.execute('SELECT * FROM t_grain_material WHERE material_id=?', [materialId]);
    return normalizeRow(rows[0]);
  });
}

export async function deleteMaterial(repository, materialId) {
  return withTransaction(repository, async connection => {
    const [existing] = await connection.execute('SELECT * FROM t_grain_material WHERE material_id=? FOR UPDATE', [materialId]);
    if (!existing.length) throw new HttpError(404, '物资不存在');
    if (await count(connection, 'SELECT COUNT(*) AS total FROM t_grain_inventory WHERE material_id=?', [materialId]))
      throw new HttpError(409, '该物资存在库存记录，不能删除');
    try {
      await connection.execute('DELETE FROM t_grain_material WHERE material_id=?', [materialId]);
    } catch (error) {
      if (isForeignKey(error)) throw new HttpError(409, '该物资仍被其他业务数据引用，不能删除');
      throw error;
    }
    return normalizeRow(existing[0]);
  });
}

/* ---------------- 零余额库存组合 ---------------- */

export async function createInventory(repository, body) {
  const upgraded=await repository.hasFoundation?.();
  return withTransaction(repository, async connection => {
    if (!await count(connection, 'SELECT COUNT(*) AS total FROM t_grain_depot WHERE depot_id=?', [body.depot_id]))
      throw new HttpError(404, '粮库不存在');
    if (!await count(connection, 'SELECT COUNT(*) AS total FROM t_grain_material WHERE material_id=?', [body.material_id]))
      throw new HttpError(404, '物资不存在');
    if(upgraded){
      const [warehouses]=await connection.execute('SELECT * FROM t_warehouse WHERE depot_id=?'+(body.warehouse_id?' AND warehouse_id=?':'')+' ORDER BY warehouse_id LIMIT 1',[body.depot_id,...(body.warehouse_id?[body.warehouse_id]:[])]);
      if(!warehouses.length)throw new HttpError(404,'所选仓房不存在或不属于该粮库');
      try{const [r]=await connection.execute('INSERT INTO t_grain_inventory(depot_id,warehouse_id,material_id,stock_quantity,available_quantity,storage_capacity,update_time,remark) VALUES(?,?,?,0,0,0,NOW(),?)',[body.depot_id,warehouses[0].warehouse_id,body.material_id,body.remark||null]);const [rows]=await connection.execute('SELECT * FROM t_grain_inventory WHERE inventory_id=?',[r.insertId]);return normalizeRow(rows[0]);}
      catch(e){if(isDuplicate(e))throw new HttpError(409,'该仓房与品种组合已存在');throw e;}
    }
    try {
      const [result] = await connection.execute(
        `INSERT INTO t_grain_inventory (depot_id,material_id,stock_quantity,available_quantity,storage_capacity,update_time,remark)
         VALUES (?,?,0,0,0,NOW(),?)`, [body.depot_id, body.material_id, body.remark ?? null]);
      const [rows] = await connection.execute('SELECT * FROM t_grain_inventory WHERE inventory_id=?', [result.insertId]);
      return normalizeRow(rows[0]);
    } catch (error) {
      if (isDuplicate(error)) throw new HttpError(409, '该粮库与物资的库存组合已存在');
      throw error;
    }
  });
}

/* ---------------- 出入库事务 ---------------- */

// 幂等内容比较：规范化编号、类型、两位数量、同一时刻、备注（缺省空串）与登录经办人。
const sameBusiness = (flow, body, user) =>
  String(flow.inventory_id) === String(body.inventory_id) &&
  flow.flow_type === body.flow_type &&
  Number(flow.quantity) === Number(quantity(body.quantity)) &&
  String(flow.operation_time) === toDbDateTime(body.operation_time) &&
  (flow.remark ?? '') === (body.remark ?? '') &&
  String(flow.operator_user_id) === String(user.user_id);

export async function createStockFlow(repository, body, user) {
  const qty = Number(quantity(body.quantity));
  const operationTime = toDbDateTime(body.operation_time);
  try {
    return await withTransaction(repository, async connection => {
      const [replayed] = await connection.execute(flowSelect + ' WHERE f.request_id=? LIMIT 1', [body.request_id]);
      if (replayed.length) {
        if (!sameBusiness(replayed[0], body, user)) throw new HttpError(409, '相同 request_id 已用于不同业务，请生成新的 request_id');
        return { flow: normalizeRow(replayed[0]), replayed: true };
      }
      // 用整行读取，兼容尚未执行002的旧库（此时没有warehouse_id列）。
      const [preview] = await connection.execute('SELECT * FROM t_grain_inventory WHERE inventory_id=?', [body.inventory_id]);
      if (!preview.length) throw new HttpError(404, '库存记录不存在');
      const depotId = preview[0].depot_id;
      // 统一加锁顺序：粮库→仓房→库存，与盘存/调拨保持一致，避免并发时互相死锁。
      const [depotRows] = await connection.execute('SELECT depot_id,total_capacity FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [depotId]);
      if (!depotRows.length) throw new HttpError(404, '粮库不存在');
      let warehouseRow = null;
      if (preview[0].warehouse_id !== null && preview[0].warehouse_id !== undefined) {
        const [warehouses] = await connection.execute(
          'SELECT total_capacity,status FROM t_warehouse WHERE warehouse_id=? FOR UPDATE', [preview[0].warehouse_id]);
        warehouseRow = warehouses.length ? warehouses[0] : null;
      }
      const [rows] = await connection.execute('SELECT * FROM t_grain_inventory WHERE inventory_id=? FOR UPDATE', [body.inventory_id]);
      if (!rows.length) throw new HttpError(404, '库存记录不存在');
      const current = rows[0];
      const stock = Number(current.stock_quantity);
      const available = Number(current.available_quantity);
      if(current.warehouse_id){
        if(!warehouseRow||(warehouseRow.status!=='正常'&&!(warehouseRow.status==='停止入库'&&body.flow_type==='out')))
          throw new HttpError(409,'当前仓房状态不允许办理该出入库操作');
        if(body.flow_type==='in'){const [[used]]=await connection.execute('SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE warehouse_id=?',[current.warehouse_id]);if(Number(used.total)+qty>Number(warehouseRow.total_capacity)+.000001)throw new HttpError(409,'超出仓房容量');}
      }
      if (body.flow_type === 'in') {
        const [used] = await connection.execute(
          'SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE depot_id=?', [depotId]);
        const totalCapacity = Number(depotRows[0].total_capacity);
        if (Number(used[0].total) + qty > totalCapacity + 0.000001)
          throw new HttpError(409, `超出粮库总容量：已占用 ${Number(used[0].total)} 吨，总容量 ${totalCapacity} 吨`);
      } else if (available + 0.000001 < qty) {
        throw new HttpError(409, `可用库存不足：当前可用 ${available} 吨，申请出库 ${qty} 吨`);
      }
      const nextStock = body.flow_type === 'in' ? stock + qty : stock - qty;
      const nextAvailable = body.flow_type === 'in' ? available + qty : available - qty;
      // storage_capacity是已占用库容，本阶段由出入库赋为新库存数；出库用可用量条件兜住并发。
      const [updated] = body.flow_type === 'in'
        ? await connection.execute(
          `UPDATE t_grain_inventory SET stock_quantity=?,available_quantity=?,storage_capacity=?,update_time=NOW()
           WHERE inventory_id=?`, [nextStock, nextAvailable, nextStock, body.inventory_id])
        : await connection.execute(
          `UPDATE t_grain_inventory SET stock_quantity=?,available_quantity=?,storage_capacity=?,update_time=NOW()
           WHERE inventory_id=? AND available_quantity>=?`, [nextStock, nextAvailable, nextStock, body.inventory_id, qty]);
      if (!updated.affectedRows) throw new HttpError(409, '库存已变化，请刷新后重试');
      let flowId;
      try {
        const [insert] = await connection.execute(
          `INSERT INTO t_stock_flow (inventory_id,flow_type,quantity,before_stock,after_stock,before_available,
             after_available,operation_time,operator_user_id,request_id,remark,created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW())`,
          [body.inventory_id, body.flow_type, qty, stock, nextStock, available, nextAvailable,
            operationTime, user.user_id, body.request_id, body.remark ?? null]);
        flowId = insert.insertId;
      } catch (error) {
        if (isDuplicate(error, 'uk_flow_request')) throw new HttpError(409, 'request_id 并发重复，请重试');
        throw error;
      }
      await applyStockAlarm(connection, {
        inventoryId: body.inventory_id, depotId, stockQuantity: nextStock,
        minQuantity: await currentThreshold(connection, body.inventory_id)
      });
      const [created] = await connection.execute(flowSelect + ' WHERE f.flow_id=?', [flowId]);
      return { flow: normalizeRow(created[0]), replayed: false };
    });
  } catch (error) {
    // 并发同request_id：另一事务先提交，本事务回滚后按幂等重放返回原记录。
    if (error.status === 409 && error.message.startsWith('request_id 并发重复')) {
      requireMysql(repository);
      const [rows] = await repository.pool.execute(flowSelect + ' WHERE f.request_id=? LIMIT 1', [body.request_id]);
      if (rows.length) {
        if (!sameBusiness(rows[0], body, user)) throw new HttpError(409, '相同 request_id 已用于不同业务，请生成新的 request_id');
        return { flow: normalizeRow(rows[0]), replayed: true };
      }
    }
    throw error;
  }
}

/* ---------------- 流水查询（6号报表复用） ---------------- */

function flowFilter(filters) {
  const where = [];
  const params = [];
  if (filters.depot_id) { where.push('i.depot_id=?'); params.push(filters.depot_id); }
  if (filters.material_id) { where.push('i.material_id=?'); params.push(filters.material_id); }
  if (filters.flow_type) { where.push('f.flow_type=?'); params.push(filters.flow_type); }
  const timeColumn = filters.time_basis === 'effective' ? 'f.created_at' : 'f.operation_time';
  if (filters.start_time) { where.push(`${timeColumn}>=?`); params.push(toDbDateTime(filters.start_time)); }
  if (filters.end_time) { where.push(`${timeColumn}<?`); params.push(toDbDateTime(filters.end_time)); }
  return { clause: where.length ? ' WHERE ' + where.join(' AND ') : '', params };
}

// 不带分页的全量查询，供6号统计与CSV导出复用，避免重复实现筛选口径。
// 用 flowReportSelect 带出 t_business_flow_ref 的真实业务类别，request_id 不再作为财务统计依据。
// 002之前的老库没有 t_business_flow_ref，此时退回 flowSelect，保证旧库流水导出不因缺表500。
export async function queryStockFlows(repository, filters = {}) {
  if (repository.mode !== 'mysql') return [];
  const { clause, params } = flowFilter(filters);
  const select = await repository.hasFoundation?.() ? flowReportSelect : flowSelect;
  const [rows] = await repository.pool.execute(
    select + clause + ' ORDER BY f.created_at DESC,f.flow_id DESC', params);
  return normalizeRows(rows);
}

export async function listStockFlows(repository, query) {
  const { page, pageSize, offset } = pageParams(query);
  if (repository.mode !== 'mysql') return emptyPage(page, pageSize, repository.mode);
  const { clause, params } = flowFilter(query);
  // 002起带出 t_business_flow_ref 的业务类别，供前端把盘盈盘亏、内部调拨
  // 与真实出入库分开显示。流水本身必须保留，否则库存账断链、无法对账。
  const foundation = await repository.hasFoundation?.() ? true : false;
  const [rows] = await repository.pool.execute(
    (foundation ? flowReportSelect : flowSelect) + clause +
    ` ORDER BY f.created_at DESC,f.flow_id DESC LIMIT ${pageSize} OFFSET ${offset}`, params);
  const [totals] = await repository.pool.execute(
    `SELECT COUNT(*) AS total FROM t_stock_flow f JOIN t_grain_inventory i ON i.inventory_id=f.inventory_id` + clause, params);
  return { items: normalizeRows(rows), total: Number(totals[0].total), page, page_size: pageSize };
}

export async function getStockFlow(repository, flowId) {
  if (repository.mode !== 'mysql') throw new HttpError(404, '流水不存在');
  const [rows] = await repository.pool.execute(flowSelect + ' WHERE f.flow_id=? LIMIT 1', [flowId]);
  if (!rows.length) throw new HttpError(404, '流水不存在');
  return normalizeRow(rows[0]);
}

/* ---------------- 最低库存阈值 ---------------- */

const thresholdSelect = `SELECT t.threshold_id,i.inventory_id,i.depot_id,i.material_id,t.min_quantity,
  i.stock_quantity,i.available_quantity,t.updated_by,t.update_time
  FROM t_grain_inventory i LEFT JOIN t_inventory_threshold t ON t.inventory_id=i.inventory_id`;

const thresholdView = row => {
  const configured = row.min_quantity !== null && row.min_quantity !== undefined;
  const view = normalizeRow(row);
  view.configured = configured;
  view.is_low = configured && Number(row.stock_quantity) < Number(row.min_quantity);
  if (!configured) { view.threshold_id = null; view.min_quantity = null; view.updated_by = null; view.update_time = null; }
  return view;
};

export async function listInventoryThresholds(repository, query) {
  const { page, pageSize, offset } = pageParams(query);
  if (repository.mode !== 'mysql') return emptyPage(page, pageSize, repository.mode);
  const where = [];
  const params = [];
  if (query.depot_id) { where.push('i.depot_id=?'); params.push(query.depot_id); }
  if (query.material_id) { where.push('i.material_id=?'); params.push(query.material_id); }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const [rows] = await repository.pool.execute(
    thresholdSelect + clause + ` ORDER BY i.depot_id,i.material_id LIMIT ${pageSize} OFFSET ${offset}`, params);
  const [totals] = await repository.pool.execute(
    'SELECT COUNT(*) AS total FROM t_grain_inventory i' + clause, params);
  return { items: rows.map(thresholdView), total: Number(totals[0].total), page, page_size: pageSize };
}

// 不分页的阈值全量查询，供6号库存报表统计 low_inventory_count 与CSV导出复用。
export async function queryInventoryThresholds(repository, filters = {}) {
  if (repository.mode !== 'mysql') return [];
  const where = [];
  const params = [];
  if (filters.depot_id) { where.push('i.depot_id=?'); params.push(filters.depot_id); }
  if (filters.material_id) { where.push('i.material_id=?'); params.push(filters.material_id); }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const [rows] = await repository.pool.execute(
    thresholdSelect + clause + ' ORDER BY i.depot_id,i.material_id', params);
  return rows.map(thresholdView);
}

// 库存行+粮库/品种名称+最低阈值，一次JOIN到位，供6号库存报表与导出直接使用。
const inventoryReportSelect = `SELECT i.inventory_id,i.depot_id,d.depot_code,d.depot_name,
  i.material_id,m.material_code,m.material_name,i.warehouse_id,w.warehouse_code,w.warehouse_name,
  i.stock_quantity,i.available_quantity,i.storage_capacity,i.update_time,t.min_quantity
  FROM t_grain_inventory i
  JOIN t_grain_depot d ON d.depot_id=i.depot_id
  JOIN t_grain_material m ON m.material_id=i.material_id
  LEFT JOIN t_warehouse w ON w.warehouse_id=i.warehouse_id
  LEFT JOIN t_inventory_threshold t ON t.inventory_id=i.inventory_id`;

// 002之前的老库没有 t_warehouse 和 inventory.warehouse_id，报表退回不带仓房维度的版本。
const inventoryLegacySelect = `SELECT i.inventory_id,i.depot_id,d.depot_code,d.depot_name,
  i.material_id,m.material_code,m.material_name,
  i.stock_quantity,i.available_quantity,i.storage_capacity,i.update_time,t.min_quantity
  FROM t_grain_inventory i
  JOIN t_grain_depot d ON d.depot_id=i.depot_id
  JOIN t_grain_material m ON m.material_id=i.material_id
  LEFT JOIN t_inventory_threshold t ON t.inventory_id=i.inventory_id`;

export async function queryInventoryRows(repository, filters = {}) {
  if (repository.mode !== 'mysql') return [];
  const hasWarehouse = await repository.hasFoundation?.() ? true : false;
  const where = [];
  const params = [];
  if (filters.depot_id) { where.push('i.depot_id=?'); params.push(filters.depot_id); }
  if (filters.material_id) { where.push('i.material_id=?'); params.push(filters.material_id); }
  // 老库没有任何仓房，按仓房筛选必然为空，用恒假条件表达，避免报未知列。
  if (filters.warehouse_id) {
    if (hasWarehouse) { where.push('i.warehouse_id=?'); params.push(filters.warehouse_id); }
    else where.push('1=0');
  }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const select = hasWarehouse ? inventoryReportSelect : inventoryLegacySelect;
  const orderBy = hasWarehouse ? ' ORDER BY i.depot_id,i.warehouse_id,i.material_id' : ' ORDER BY i.depot_id,i.material_id';
  const [rows] = await repository.pool.execute(select + clause + orderBy, params);
  return rows.map(row => {
    const view = normalizeRow(row);
    view.configured = row.min_quantity !== null && row.min_quantity !== undefined;
    view.is_low = view.configured && Number(row.stock_quantity) < Number(row.min_quantity);
    return view;
  });
}

export async function setInventoryThreshold(repository, inventoryId, body, user) {
  return withTransaction(repository, async connection => {
    const [rows] = await connection.execute(
      'SELECT inventory_id,depot_id,stock_quantity FROM t_grain_inventory WHERE inventory_id=? FOR UPDATE', [inventoryId]);
    if (!rows.length) throw new HttpError(404, '库存记录不存在');
    await connection.execute(
      `INSERT INTO t_inventory_threshold (inventory_id,min_quantity,updated_by,update_time) VALUES (?,?,?,NOW())
       ON DUPLICATE KEY UPDATE min_quantity=VALUES(min_quantity),updated_by=VALUES(updated_by),update_time=NOW()`,
      [inventoryId, quantity(body.min_quantity), user.user_id]);
    // 阈值改动后按当前库存重新评估，等于或高于新阈值即解除。
    await applyStockAlarm(connection, {
      inventoryId, depotId: rows[0].depot_id, stockQuantity: rows[0].stock_quantity,
      minQuantity: Number(quantity(body.min_quantity))
    });
    const [created] = await connection.execute(thresholdSelect + ' WHERE i.inventory_id=?', [inventoryId]);
    return thresholdView(created[0]);
  });
}
