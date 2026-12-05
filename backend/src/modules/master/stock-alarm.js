// 库存事务内调用共用告警入口 modules/alarms/service.js#syncAlarm。
// 告警生命周期由告警模块统一管理，此处不做降级处理。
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
