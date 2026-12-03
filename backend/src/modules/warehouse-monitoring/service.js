// 3号：仓房级粮情监测。
// 严格按1号约定：使用t_warehouse_environment_threshold；活跃键 temperature:warehouse:<id> / humidity:warehouse:<id>，
// 不复用旧depot级告警；阈值严格超出才告警，等于阈值算正常。
import { HttpError } from '../../shared/http.js';
import { parseTime } from '../gis/service.js';
import { decideAlarmTransition, isFutureSample, isStaleSample, SAMPLE_FRESH_MS } from '../alarms/service.js';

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
  // 未来时间的异常样本不参与当前状态计算（采集入口也会拒绝）。
  if (isFutureSample(sampleTime, now)) return { created, updated };
  for (const kind of Object.keys(KIND_FIELDS)) {
    const value = decimal(sample[KIND_FIELDS[kind].value], KIND_FIELDS[kind].label);
    const hit = violated(kind, value, threshold);
    const key = activeKey(kind, warehouseId);
    const existing = alarms.find(item => item.active_key === key && item.status === 'active');
    // 历史补录防御：比较范围是该仓房该类别所有告警（含已恢复）的最新样本时间，
    // 不能只看活跃告警，否则已恢复告警会被更早的越界补录重新打开。
    let lastSampleMs = NaN;
    for (const item of alarms) {
      if (item.kind !== kind || String(item.warehouse_id ?? '') !== String(warehouseId)) continue;
      const itemTime = parseTime(item.last_sample_time);
      if (Number.isFinite(itemTime) && (!Number.isFinite(lastSampleMs) || itemTime > lastSampleMs)) lastSampleMs = itemTime;
    }
    const decision = decideAlarmTransition({
      active: existing, lastSampleMs, violated: !!hit, lower: threshold[KIND_FIELDS[kind].min],
      upper: threshold[KIND_FIELDS[kind].max], sampleTimeMs: sampleTime, nowMs: now
    });
    if (decision.action === 'updated') {
      existing.latest_value = value;
      existing.last_value = value;
      existing.last_sample_time = beijingStamp(sampleTime);
      existing.updated_at = beijingStamp(now);
      updated.push(existing);
      continue;
    }
    if (decision.action === 'recovered') {
      existing.status = 'recovered';
      existing.recovered_at = beijingStamp(now);
      existing.updated_at = beijingStamp(now);
      existing.latest_value = value;
      existing.active_key = '';
      updated.push(existing);
      continue;
    }
    if (decision.action !== 'created') continue;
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

// 仓房阈值保存后用最新有效样本重算告警，保持监测状态与活跃告警一致。
// 返回 created/updated 供调用方在事务内持久化；保留原告警的触发阈值快照（由 evaluateWarehouseSample 保证）。
export function reevaluateWarehouseLatest({ alarms, threshold, snapshot, warehouseId, depotId, now = Date.now(), nextId }) {
  const rows = (snapshot.iot || [])
    .filter(row => String(row.warehouse_id || '') === String(warehouseId))
    .map(row => ({ row, ms: parseTime(row.collect_time) }))
    .filter(item => Number.isFinite(item.ms) && !isFutureSample(item.ms, now) && !isStaleSample(item.ms, now))
    .sort((a, b) => b.ms - a.ms || (Number(b.row.iot_id) - Number(a.row.iot_id)));
  const latest = rows[0]?.row;
  if (!latest) return { created: [], updated: [], reevaluated: false };
  const result = evaluateWarehouseSample({
    alarms, threshold, sample: latest, warehouseId, depotId, now, nextId
  });
  return { ...result, reevaluated: true, sample_time: latest.collect_time };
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
  const iot = (snapshot.iot || []).filter(row => {
    if (String(row.warehouse_id || '') !== warehouseId) return false;
    const time = parseTime(row.collect_time);
    const valid = value => value != null && String(value).trim() !== '' && Number.isFinite(Number(value));
    return row.data_status!=='关联异常' && valid(row.temperature) && valid(row.humidity) && Number.isFinite(time) && !isFutureSample(time, now);
  });
  const latest = iot.slice().sort((left, right) => parseTime(right.collect_time) - parseTime(left.collect_time) ||
    (BigInt(right.iot_id || 0) > BigInt(left.iot_id || 0) ? 1 : BigInt(right.iot_id || 0) < BigInt(left.iot_id || 0) ? -1 : 0))[0] || null;
  const alarms = (snapshot.alarms || []).filter(row =>
    String(row.warehouse_id || '') === warehouseId && row.status === 'active');
  const configured = !!threshold;
  const classify=kind=>!threshold?'unconfigured':!latest?'no_data':isStaleSample(parseTime(latest.collect_time),now)?'stale':Number(latest[kind])<Number(threshold[kind+'_min'])?'low':Number(latest[kind])>Number(threshold[kind+'_max'])?'high':'normal';
  const latestMs = latest ? parseTime(latest.collect_time) : NaN;
  const hasValidSample = !!latest && Number.isFinite(latestMs) && !isStaleSample(latestMs, now);
  const stock = (snapshot.inventories || []).filter(row=>String(row.warehouse_id)===warehouseId)
    .reduce((total,row)=>total+Number(row.stock_quantity||0),0);
  const required = warehouse.status !== '停用' || stock > 0;
  const monitoringReasons = [...(!configured ? ['阈值未配置'] : []), ...(!latest ? ['暂无有效采样'] : !hasValidSample ? ['采样超时，数据已过期'] : [])];
  return {
    warehouse_id: warehouseId,
    depot_id: String(warehouse.depot_id),
    warehouse_name: warehouse.warehouse_name,
    configured,
    stock_quantity: stock,
    monitoring_state: !required ? 'not_required' : monitoringReasons.length ? 'not_ready' : 'ready',
    monitoring_reasons: required ? monitoringReasons : [],
    sample_timeout_hours: SAMPLE_FRESH_MS / 3600000,
    threshold: configured ? toWarehouseThresholdView(threshold) : null,
    // 无合格样本明确标记待有效采样，前端据此提示，不能当作正常。
    latest_iot:latest?{...latest,iot_id:String(latest.iot_id),temperature:Number(latest.temperature),humidity:Number(latest.humidity)}:null,
    temperature_status:classify('temperature'),humidity_status:classify('humidity'),is_stale:!!latest&&!hasValidSample,
    sample_status: hasValidSample ? 'valid' : 'pending_sample',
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
