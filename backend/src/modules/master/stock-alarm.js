// 库存告警：2号只负责在库存事务内调用共用告警入口 modules/alarms/service.js#syncAlarm。
// 该入口目前由3号维护，生命周期尚未实现（返回501）；在它落地前本文件用等价本地实现兜底，
// 3号实现后把 fallback 分支删掉即可，调用点与事件口径保持不变。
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
  try {
    return await syncAlarm(connection, event);
  } catch (error) {
    // 只有"共用服务尚未实现"才回退；其他错误必须抛出，不能吞掉真实故障。
    if (error.status !== 501) throw error;
    return fallbackSync(connection, event);
  }
}

// 与契约一致的最小实现：严格低于下限触发、等于或高于恢复、持续异常只刷新最新值。
async function fallbackSync(connection, event) {
  const key = stockActiveKey(event.inventory_id);
  const value = Number(event.value);
  const lower = Number(event.lower_limit);
  if (value < lower) {
    const [result] = await connection.execute(
      `INSERT INTO t_alarm_event (kind,depot_id,inventory_id,source_iot_id,trigger_value,latest_value,
         lower_limit_snapshot,upper_limit_snapshot,status,triggered_at,last_seen_at,last_sample_time,recovered_at,active_key)
       VALUES ('stock',?,?,NULL,?,?,?,NULL,'active',?,?,?,NULL,?)
       ON DUPLICATE KEY UPDATE latest_value=VALUES(latest_value),last_seen_at=VALUES(last_seen_at),
         last_sample_time=VALUES(last_sample_time)`,
      [event.depot_id, event.inventory_id, value, value, lower,
        event.sample_time, event.sample_time, event.sample_time, key]);
    return { action: result.affectedRows === 1 ? 'created' : 'updated', alarm_id: null };
  }
  const [result] = await connection.execute(
    `UPDATE t_alarm_event SET status='recovered',recovered_at=?,latest_value=?,last_seen_at=?,
       last_sample_time=?,active_key=NULL
     WHERE active_key=?`, [event.sample_time, value, event.sample_time, event.sample_time, key]);
  return { action: result.affectedRows ? 'recovered' : 'unchanged', alarm_id: null };
}

export async function currentThreshold(connection, inventoryId) {
  const [rows] = await connection.execute(
    'SELECT min_quantity FROM t_inventory_threshold WHERE inventory_id=? LIMIT 1', [inventoryId]);
  return rows.length ? Number(rows[0].min_quantity) : null;
}
