// 2号库存内核：统一加锁顺序（粮库→仓房→库存）、容量校验、库存变动与流水写入。
// 出入库、盘存调账、调拨发运/收货都走这里，保证“库存变了就一定有对应流水”。
import { HttpError } from '../../shared/http.js';
import { isDuplicate, normalizeRow } from '../../data/writer.js';

export const flowSelect = `SELECT f.flow_id,f.inventory_id,i.depot_id,i.material_id,f.flow_type,f.quantity,
  f.before_stock,f.after_stock,f.before_available,f.after_available,f.operation_time,
  f.operator_user_id,u.real_name AS operator_name,f.request_id,f.remark,f.created_at
  FROM t_stock_flow f
  JOIN t_grain_inventory i ON i.inventory_id=f.inventory_id
  LEFT JOIN t_user u ON u.user_id=f.operator_user_id`;

// 6号报表专用：带 t_business_flow_ref 真实关联，用于区分对外出入库与内部调拨/盘存调整。
// 不改动 flowSelect 本体的001旧库兼容性；只有报表查询才要求002的关联表。
export const flowReportSelect = `SELECT f.flow_id,f.inventory_id,i.depot_id,i.material_id,i.warehouse_id,
  f.flow_type,f.quantity,f.before_stock,f.after_stock,f.before_available,f.after_available,f.operation_time,
  f.operator_user_id,u.real_name AS operator_name,f.request_id,f.remark,f.created_at,
  r.business_type,r.phase AS business_phase
  FROM t_stock_flow f
  JOIN t_grain_inventory i ON i.inventory_id=f.inventory_id
  LEFT JOIN t_user u ON u.user_id=f.operator_user_id
  LEFT JOIN t_business_flow_ref r ON r.flow_id=f.flow_id`;

export const round2 = value => Math.round(Number(value) * 100) / 100;

// 先读一次拿所属关系，再按粮库→仓房→库存的固定顺序加锁。
// 顺序一旦不统一，盘存与调拨并发时会互相等锁。
export async function lockInventory(connection, inventoryId) {
  const [preview] = await connection.execute(
    'SELECT inventory_id,depot_id,warehouse_id FROM t_grain_inventory WHERE inventory_id=?', [inventoryId]);
  if (!preview.length) throw new HttpError(404, '库存记录不存在');
  const [depots] = await connection.execute(
    'SELECT * FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [preview[0].depot_id]);
  if (!depots.length) throw new HttpError(404, '粮库不存在');
  let warehouse = null;
  if (preview[0].warehouse_id !== null && preview[0].warehouse_id !== undefined) {
    const [rows] = await connection.execute(
      'SELECT * FROM t_warehouse WHERE warehouse_id=? FOR UPDATE', [preview[0].warehouse_id]);
    warehouse = rows.length ? rows[0] : null;
  }
  const [rows] = await connection.execute(
    'SELECT * FROM t_grain_inventory WHERE inventory_id=? FOR UPDATE', [inventoryId]);
  if (!rows.length) throw new HttpError(404, '库存记录不存在');
  return { inventory: rows[0], depot: depots[0], warehouse };
}

// 入库/盘盈/收货前的容量校验：仓房容量与粮库总容量都要过。
export async function assertCapacity(connection, { depot, warehouse, addQuantity }) {
  const add = round2(addQuantity);
  if (!(add > 0)) return;
  if (warehouse) {
    const [[used]] = await connection.execute(
      'SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE warehouse_id=?', [warehouse.warehouse_id]);
    const capacity = Number(warehouse.total_capacity);
    if (Number(used.total) + add > capacity + 0.000001)
      throw new HttpError(409, `超出仓房容量：${warehouse.warehouse_name} 已占用 ${Number(used.total)} 吨，容量 ${capacity} 吨`);
  }
  if (depot) {
    const [[used]] = await connection.execute(
      'SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE depot_id=?', [depot.depot_id]);
    const capacity = Number(depot.total_capacity);
    if (Number(used.total) + add > capacity + 0.000001)
      throw new HttpError(409, `超出粮库总容量：已占用 ${Number(used.total)} 吨，总容量 ${capacity} 吨`);
  }
}

// storage_capacity是已占用库容，按最终口径随库存赋值，不做独立增减。
export async function applyStockDelta(connection, { inventory, delta }) {
  const beforeStock = round2(inventory.stock_quantity);
  const beforeAvailable = round2(inventory.available_quantity);
  const afterStock = round2(beforeStock + Number(delta));
  const afterAvailable = round2(beforeAvailable + Number(delta));
  if (afterStock < 0)
    throw new HttpError(409, `库存不足：当前库存 ${beforeStock} 吨，需要减少 ${Math.abs(Number(delta))} 吨`);
  if (afterAvailable < 0)
    throw new HttpError(409, `可用库存不足：当前可用 ${beforeAvailable} 吨，需要减少 ${Math.abs(Number(delta))} 吨`);
  const [updated] = await connection.execute(
    `UPDATE t_grain_inventory SET stock_quantity=?,available_quantity=?,storage_capacity=?,update_time=NOW()
     WHERE inventory_id=? AND stock_quantity=? AND available_quantity=?`,
    [afterStock, afterAvailable, afterStock, inventory.inventory_id, beforeStock, beforeAvailable]);
  if (!updated.affectedRows) throw new HttpError(409, '库存已变化，请刷新后重试');
  return { beforeStock, afterStock, beforeAvailable, afterAvailable };
}

export async function writeFlow(connection, {
  inventoryId, flowType, qty, beforeStock, afterStock, beforeAvailable, afterAvailable,
  operatorUserId, requestId, remark = null, operationTime = null
}) {
  try {
    const [result] = await connection.execute(
      `INSERT INTO t_stock_flow (inventory_id,flow_type,quantity,before_stock,after_stock,before_available,
         after_available,operation_time,operator_user_id,request_id,remark,created_at)
       VALUES (?,?,?,?,?,?,?,COALESCE(?,NOW()),?,?,?,NOW())`,
      [inventoryId, flowType, round2(qty), beforeStock, afterStock, beforeAvailable, afterAvailable,
        operationTime, operatorUserId, requestId, remark]);
    return result.insertId;
  } catch (error) {
    if (isDuplicate(error, 'uk_flow_request')) throw new HttpError(409, '该单据已生成过库存流水，不能重复办理');
    throw error;
  }
}

// 单据与流水一一对应，(business_type,business_id,phase)唯一，从库层挡住重复确认。
export async function linkBusinessFlow(connection, { flowId, businessType, businessId, phase }) {
  try {
    await connection.execute(
      'INSERT INTO t_business_flow_ref (flow_id,business_type,business_id,phase) VALUES (?,?,?,?)',
      [flowId, businessType, businessId, phase]);
  } catch (error) {
    if (isDuplicate(error)) throw new HttpError(409, '该单据已生成过对应流水，不能重复办理');
    throw error;
  }
}

export async function getFlow(connection, flowId) {
  const [rows] = await connection.execute(flowSelect + ' WHERE f.flow_id=?', [flowId]);
  return rows.length ? normalizeRow(rows[0]) : null;
}
