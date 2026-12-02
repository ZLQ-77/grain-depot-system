// 3号：仓房级粮情监测。
// 严格按1号约定：使用t_warehouse_environment_threshold；活跃键 temperature:warehouse:<id> / humidity:warehouse:<id>，
// 不复用旧depot级告警；阈值严格超出才告警，等于阈值算正常。
import { HttpError } from '../../shared/http.js';

const KIND_FIELDS = {
  temperature: { value: 'temperature', min: 'temperature_min', max: 'temperature_max', label: '温度' },
  humidity: { value: 'humidity', min: 'humidity_min', max: 'humidity_max', label: '湿度' }
};

function decimal(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new HttpError(400, name + ' 必须是数字');
  return Number(number.toFixed(2));
}

function violated(kind, value, threshold) {
  const field = KIND_FIELDS[kind];
  const min = Number(threshold[field.min]);
  const max = Number(threshold[field.max]);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (value > max) return { side: 'high', limit: max };
  if (value < min) return { side: 'low', limit: min };
  return null;
}

function activeKey(kind, warehouseId) {
  return kind + ':warehouse:' + warehouseId;
}

function beijingStamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return new Date().toISOString();
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

// 录入仓房粮情后评估温湿度告警；events为可写告警数组（demo副本），mysql模式由调用方事务写入。
export function evaluateWarehouseSample({ alarms, threshold, sample, warehouseId, depotId, now = Date.now(), nextId = () => '0' }) {
  const created = [];
  const updated = [];
  const sampleTime = sample.collect_time ? Date.parse(sample.collect_time) : now;
  for (const kind of Object.keys(KIND_FIELDS)) {
    const value = decimal(sample[KIND_FIELDS[kind].value], KIND_FIELDS[kind].label);
    const hit = violated(kind, value, threshold);
    const key = activeKey(kind, warehouseId);
    const existing = alarms.find(item => item.active_key === key && item.status === 'active');
    if (!hit) {
      if (existing) {
        // 迟到的历史正常数据不能清除较新的告警：只有采样时间不早于告警最近采样时间才恢复。
        const existingTime = Date.parse(existing.last_sample_time || existing.triggered_at || 0);
        if (sampleTime >= existingTime) {
          existing.status = 'recovered';
          existing.recovered_at = beijingStamp(now);
          existing.updated_at = beijingStamp(now);
          existing.latest_value = value;
          existing.active_key = '';
          updated.push(existing);
        }
      }
      continue;
    }
    if (existing) {
      // 持续超限只更新最近值，不新增；迟到的历史数据不能清除较新告警。
      if (sampleTime >= Date.parse(existing.last_sample_time || existing.triggered_at || 0)) {
        existing.latest_value = value;
        existing.last_value = value;
        existing.last_sample_time = beijingStamp(sampleTime);
        existing.updated_at = beijingStamp(now);
        updated.push(existing);
      }
      continue;
    }
    const alarm = {
      alarm_id: nextId('alarms', 'alarm_id'),
      kind,
      depot_id: String(depotId),
      warehouse_id: String(warehouseId),
      status: 'active',
      severity: hit.side === 'high' && value > hit.limit * 1.1 ? 'high' : 'medium',
      trigger_value: value,
      latest_value: value,
      lower_limit_snapshot: threshold[KIND_FIELDS[kind].min],
      upper_limit_snapshot: threshold[KIND_FIELDS[kind].max],
      triggered_at: beijingStamp(sampleTime),
      last_seen_at: beijingStamp(now),
      last_sample_time: beijingStamp(sampleTime),
      recovered_at: null,
      active_key: key,
      source: 'warehouse_iot',
      message: '仓房' + KIND_FIELDS[kind].label + (hit.side === 'high' ? '超出上限' : '低于下限'),
      updated_at: beijingStamp(now)
    };
    alarms.push(alarm);
    created.push(alarm);
  }
  return { created, updated };
}

export function toWarehouseThresholdView(row) {
  if (!row) return null;
  return {
    threshold_id: String(row.threshold_id),
    warehouse_id: String(row.warehouse_id),
    temperature_min: Number(row.temperature_min),
    temperature_max: Number(row.temperature_max),
    humidity_min: Number(row.humidity_min),
    humidity_max: Number(row.humidity_max),
    updated_by: row.updated_by === null ? null : String(row.updated_by),
    update_time: row.update_time
  };
}

export function buildWarehouseMonitoring({ warehouse, threshold, snapshot, now = Date.now() }) {
  const warehouseId = String(warehouse.warehouse_id);
  const iot = (snapshot.iot || []).filter(row => String(row.warehouse_id || '') === warehouseId);
  const latest = iot.slice().sort((a, b) => Date.parse(b.collect_time) - Date.parse(a.collect_time))[0] || null;
  const alarms = (snapshot.alarms || []).filter(row =>
    String(row.warehouse_id || '') === warehouseId && row.status === 'active');
  const configured = !!threshold;
  return {
    warehouse_id: warehouseId,
    depot_id: String(warehouse.depot_id),
    warehouse_name: warehouse.warehouse_name,
    configured,
    threshold: configured ? toWarehouseThresholdView(threshold) : null,
    latest: latest ? {
      temperature: Number(latest.temperature),
      humidity: Number(latest.humidity),
      collect_time: latest.collect_time,
      data_source: latest.data_source || 'warehouse_iot'
    } : null,
    active_alarms: alarms,
    data_mode: snapshot.data_mode || null
  };
}
