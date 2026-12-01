// 库存告警：2号在库存事务内调用共用告警入口 modules/alarms/service.js#syncAlarm。
// 3号已实现生命周期，按 HANDOFF-02 约定删除回退分支；调用点与事件口径保持不变。
import { syncAlarm } from '../alarms/service.js';

const beijingNow = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');

export const stockActiveKey = inventoryId => 'stock:' + inventoryId;

export async function applyStockAlarm(connection, { inventoryId, depotId, stockQuantity, minQuantity }) {
  if (minQuantity === null || minQuantity === undefined) return null;
  const event = {
    kind: 'stock', depot_id: String(depotId), inventory_id: String(inventoryId),
    value: String(Number(stockQuantity)), lower_limit: String(Number(minQuantity)), upper_limit: null,
    sample_time: beijingNow()
  };
  return syncAlarm(connection, event);
}

export async function currentThreshold(connection, inventoryId) {
  const [rows] = await connection.execute(
    'SELECT min_quantity FROM t_inventory_threshold WHERE inventory_id=? LIMIT 1', [inventoryId]);
  return rows.length ? Number(rows[0].min_quantity) : null;
}
