import { params } from '../master/common.js';
import { supplemental, warehousePath } from './capabilities.js';
import { lookupRows } from './ui.js';

export const environmentalKinds = [['temperature', '温度'], ['humidity', '湿度']];
const statusLabels = new Map([
  ['normal', '未超限'], ['low', '低于下限'], ['high', '高于上限'],
  ['unconfigured', '阈值未配置'], ['no_data', '暂无采样'], ['stale', '数据已过期']
]);
export const statusText = status => statusLabels.get(status) ?? '未返回判定';

export function validityText(status) {
  return status === '正常' ? '记录有效' : status ?? '未返回有效性';
}

export function freshness(record) {
  if (!record.latest_iot) return '暂无采样';
  return typeof record.is_stale === 'boolean' ? (record.is_stale ? '已过期' : '未过期') : '未返回时效';
}

export function judgmentText(record, kind) {
  if (!record.latest_iot) return '暂无采样';
  const status = record[`${kind}_status`];
  return record.is_stale && status !== 'unconfigured' ? '数据已过期' : statusText(status);
}

export function sameSample(sample, monitoring) {
  return sample?.iot_id != null && monitoring?.latest_iot?.iot_id != null &&
    String(sample.iot_id) === String(monitoring.latest_iot.iot_id);
}

export async function sampleAssessment(ctx, sample, scope, { warehouseMonitoring, warehouseAlarms = false }) {
  if (scope.warehouse_id && !warehouseMonitoring) return null;
  const monitoring = scope.warehouse_id ? await ctx.api(warehousePath(supplemental.monitoring, scope.warehouse_id))
    : (await ctx.api(`/monitoring/latest?${params({ depot_id: scope.depot_id, page: 1, page_size: 1 })}`)).items[0];
  if (!sameSample(sample, monitoring)) return null;
  const recovered = [];
  if ((!scope.warehouse_id || warehouseAlarms) && ctx.can('alarm:read') && !monitoring.is_stale && monitoring.latest_iot.collect_time) {
    const stamp = Date.parse(monitoring.latest_iot.collect_time);
    const end = Number.isFinite(stamp) ? new Date(stamp + 1000).toISOString() : null;
    if (end) {
      for (const [kind, label] of environmentalKinds) {
        if (monitoring[`${kind}_status`] !== 'normal') continue;
        try {
          const alarms = await lookupRows(ctx, `/alarms?${params({ depot_id: scope.depot_id, warehouse_id: scope.warehouse_id, kind, status: 'recovered', end_time: end })}`);
          if (alarms.some(event => event.recovered_at && Date.parse(event.recovered_at) === stamp && Date.parse(event.last_sample_time) === stamp)) recovered.push(label);
        } catch {
          return { monitoring, recovered, historyUnavailable: true };
        }
      }
    }
  }
  return { monitoring, recovered };
}
