// 2号盘存：制单时快照账面数，确认时重读并锁库存，差额通过出入库流水调账。
// 差额为0不写流水；差额不为0必须写流水并挂到 t_business_flow_ref，保证库存与流水一致。
import { HttpError } from '../../shared/http.js';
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

const stocktakeSelect = `SELECT s.stocktake_id,s.inventory_id,i.depot_id,d.depot_name,i.warehouse_id,
  w.warehouse_name,i.material_id,m.material_name,s.book_quantity,s.actual_quantity,s.difference_quantity,
  s.reason,s.status,s.created_by,cu.real_name AS created_by_name,s.confirmed_by,fu.real_name AS confirmed_by_name,
  s.created_at,s.confirmed_at,s.request_id,s.cancelled_by,xu.real_name AS cancelled_by_name,s.cancelled_at,s.cancel_reason,
  r.flow_id AS adjust_flow_id
  FROM t_stocktake s
  JOIN t_grain_inventory i ON i.inventory_id=s.inventory_id
  JOIN t_grain_depot d ON d.depot_id=i.depot_id
  LEFT JOIN t_warehouse w ON w.warehouse_id=i.warehouse_id
  JOIN t_grain_material m ON m.material_id=i.material_id
  LEFT JOIN t_user cu ON cu.user_id=s.created_by
  LEFT JOIN t_user fu ON fu.user_id=s.confirmed_by
  LEFT JOIN t_user xu ON xu.user_id=s.cancelled_by
  LEFT JOIN t_business_flow_ref r ON r.business_type='stocktake' AND r.business_id=s.stocktake_id AND r.phase='adjustment'`;

// 列表筛选：粮库、状态、仓房、品种、制单时间与单号/原因关键字。
// 汇总与列表必须共用同一份 where，避免“列表有3条、合计却是全库”。
const stocktakeFilter = query => {
  const where = [];
  const params = [];
  if (query.depot_id) { where.push('i.depot_id=?'); params.push(query.depot_id); }
  if (query.status) { where.push('s.status=?'); params.push(query.status); }
  if (query.warehouse_id) { where.push('i.warehouse_id=?'); params.push(query.warehouse_id); }
  if (query.material_id) { where.push('i.material_id=?'); params.push(query.material_id); }
  if (query.start_time) { where.push('s.created_at>=?'); params.push(toDbDateTime(query.start_time)); }
  if (query.end_time) { where.push('s.created_at<?'); params.push(toDbDateTime(query.end_time)); }
  if (query.keyword) {
    where.push('(CAST(s.stocktake_id AS CHAR) LIKE ? OR s.reason LIKE ?)');
    params.push('%' + query.keyword + '%', '%' + query.keyword + '%');
  }
  return { clause: where.length ? ' WHERE ' + where.join(' AND ') : '', params };
};

export async function listStocktakes(repository, query) {
  const { page, pageSize, offset } = pageParams(query);
  if (repository.mode !== 'mysql') return { items: [], total: 0, page, page_size: pageSize, data_mode: repository.mode };
  const { clause, params } = stocktakeFilter(query);
  const [rows] = await repository.pool.execute(
    stocktakeSelect + clause + ` ORDER BY s.created_at DESC,s.stocktake_id DESC LIMIT ${pageSize} OFFSET ${offset}`, params);
  const [totals] = await repository.pool.execute(
    'SELECT COUNT(*) AS total FROM t_stocktake s JOIN t_grain_inventory i ON i.inventory_id=s.inventory_id' + clause, params);
  return { items: rows.map(normalizeRow), total: Number(totals[0].total), page, page_size: pageSize };
}

export async function getStocktake(repository, stocktakeId) {
  if (repository.mode !== 'mysql') throw new HttpError(404, '盘存单不存在');
  const [rows] = await repository.pool.execute(stocktakeSelect + ' WHERE s.stocktake_id=? LIMIT 1', [stocktakeId]);
  if (!rows.length) throw new HttpError(404, '盘存单不存在');
  return normalizeRow(rows[0]);
}

const sameBusiness = (row, body, user) =>
  String(row.inventory_id) === String(body.inventory_id) &&
  Number(row.actual_quantity) === Number(quantity(body.actual_quantity)) &&
  (row.reason ?? '') === body.reason &&
  String(row.created_by) === String(user.user_id);

export async function createStocktake(repository, body, user) {
  const actual = Number(quantity(body.actual_quantity));
  try {
    return await withTransaction(repository, async connection => {
      const [replayed] = await connection.execute(stocktakeSelect + ' WHERE s.request_id=? LIMIT 1', [body.request_id]);
      if (replayed.length) {
        if (!sameBusiness(replayed[0], body, user))
          throw new HttpError(409, '相同 request_id 已用于不同盘存单，请生成新的 request_id');
        return { stocktake: normalizeRow(replayed[0]), replayed: true };
      }
      // 账面数以加锁后的库存为准，前端只能提交实盘数。
      const { inventory, warehouse } = await lockInventory(connection, body.inventory_id);
      if (warehouse?.status === '停用' && Number(inventory.stock_quantity) === 0)
        throw new HttpError(409, '已退出使用且无库存的仓房不能新建盘存');
      const book = round2(inventory.stock_quantity);
      let result;
      try {
        const [inserted] = await connection.execute(
          `INSERT INTO t_stocktake (inventory_id,book_quantity,actual_quantity,difference_quantity,reason,status,
             created_by,created_at,request_id) VALUES (?,?,?,?,?,'draft',?,NOW(),?)`,
          [body.inventory_id, book, actual, round2(actual - book), body.reason, user.user_id, body.request_id]);
        result = inserted;
      } catch (error) {
        // 并发同request_id：唯一键拦截，回滚后由外层按幂等重放处理，不能变成500。
        if (isDuplicate(error, 'uk_stocktake_request')) throw new HttpError(409, 'request_id 并发重复，请重试');
        throw error;
      }
      const [rows] = await connection.execute(stocktakeSelect + ' WHERE s.stocktake_id=?', [result.insertId]);
      return { stocktake: normalizeRow(rows[0]), replayed: false };
    });
  } catch (error) {
    // 并发同request_id：另一事务先提交，本事务回滚后按幂等重放返回原单据。
    if (error.status === 409 && /request_id/.test(error.message) && repository.pool) {
      const [rows] = await repository.pool.execute(stocktakeSelect + ' WHERE s.request_id=? LIMIT 1', [body.request_id]);
      if (rows.length) {
        if (!sameBusiness(rows[0], body, user)) throw new HttpError(409, '相同 request_id 已用于不同盘存单，请生成新的 request_id');
        return { stocktake: normalizeRow(rows[0]), replayed: true };
      }
    }
    throw error;
  }
}

export async function confirmStocktake(repository, stocktakeId, user) {
  return withTransaction(repository, async connection => {
    const [records] = await connection.execute(
      'SELECT * FROM t_stocktake WHERE stocktake_id=? FOR UPDATE', [stocktakeId]);
    if (!records.length) throw new HttpError(404, '盘存单不存在');
    const record = records[0];
    if (record.status !== 'draft')
      throw new HttpError(409, record.status === 'confirmed' ? '该盘存单已确认，不能重复调账' : '该盘存单已取消，不能确认');

    const { inventory, depot, warehouse } = await lockInventory(connection, record.inventory_id);
    const book = round2(inventory.stock_quantity);
    const bookAtCreate = round2(record.book_quantity);
    if (Math.abs(book - bookAtCreate) > 0.000001)
      throw new HttpError(409, `账面库存已变化：制单时 ${bookAtCreate} 吨，当前 ${book} 吨，请重新盘存`);

    const actual = round2(record.actual_quantity);
    if (warehouse?.status === '停用' && book === 0 && actual > 0)
      throw new HttpError(409, '已退出使用的空仓不能增加库存，请先恢复仓房使用');
    const difference = round2(actual - book);
    let flowId = null;
    if (difference !== 0) {
      if (difference > 0) await assertCapacity(connection, { depot, warehouse, addQuantity: difference });
      const change = await applyStockDelta(connection, { inventory, delta: difference });
      flowId = await writeFlow(connection, {
        inventoryId: record.inventory_id,
        flowType: difference > 0 ? 'in' : 'out',
        qty: Math.abs(difference),
        ...change,
        operatorUserId: user.user_id,
        requestId: `STK-${stocktakeId}-ADJ`,
        remark: `盘存${difference > 0 ? '盘盈' : '盘亏'}调整：${record.reason}`.slice(0, 200)
      });
      await linkBusinessFlow(connection, {
        flowId, businessType: 'stocktake', businessId: stocktakeId, phase: 'adjustment'
      });
    }

    const [updated] = await connection.execute(
      `UPDATE t_stocktake SET status='confirmed',confirmed_by=?,confirmed_at=NOW(),difference_quantity=?
       WHERE stocktake_id=? AND status='draft'`, [user.user_id, difference, stocktakeId]);
    if (!updated.affectedRows) throw new HttpError(409, '盘存单状态已变化，请刷新后重试');

    await applyStockAlarm(connection, {
      inventoryId: record.inventory_id, depotId: depot.depot_id, stockQuantity: actual,
      minQuantity: await currentThreshold(connection, record.inventory_id)
    });

    const [rows] = await connection.execute(stocktakeSelect + ' WHERE s.stocktake_id=?', [stocktakeId]);
    return { stocktake: normalizeRow(rows[0]), flow_id: flowId === null ? null : String(flowId) };
  });
}

// 作废草稿盘存单：只改状态与审计字段，不动库存、不写流水；已确认单据不可作废。
export async function cancelStocktake(repository, stocktakeId, body, user) {
  return withTransaction(repository, async connection => {
    const [records] = await connection.execute(
      'SELECT * FROM t_stocktake WHERE stocktake_id=? FOR UPDATE', [stocktakeId]);
    if (!records.length) throw new HttpError(404, '盘存单不存在');
    const record = records[0];
    if (record.status === 'confirmed')
      throw new HttpError(409, '已确认的盘存单不能作废，库存调整不可撤销');
    if (record.status === 'cancelled')
      throw new HttpError(409, '该盘存单已作废');
    const [updated] = await connection.execute(
      `UPDATE t_stocktake SET status='cancelled',cancelled_by=?,cancelled_at=NOW(),cancel_reason=?
       WHERE stocktake_id=? AND status='draft'`,
      [user.user_id, body.reason ?? null, stocktakeId]);
    if (!updated.affectedRows) throw new HttpError(409, '盘存单状态已变化，请刷新后重试');
    const [rows] = await connection.execute(stocktakeSelect + ' WHERE s.stocktake_id=?', [stocktakeId]);
    return normalizeRow(rows[0]);
  });
}
