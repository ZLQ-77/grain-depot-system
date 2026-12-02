import { HttpError } from '../../shared/http.js';
import { parseTime } from '../gis/service.js';
import { decideAlarmTransition, latestEffectiveTime, isFutureSample, isStaleSample, isLegacyDepotTemperatureAlarm } from '../alarms/service.js';
const STALE_MS = 24 * 3600 * 1000;
const KINDS = ['temperature','humidity'];

// 把一条内部告警记录补成契约中的 Alarm 视图（material_id 由 inventory_id 关联得出）。
export function toAlarmView(alarm, snapshot = { inventories: [] }) {
  const inventory = (snapshot.inventories || []).find(item => String(item.inventory_id) === String(alarm.inventory_id));
  return {
    alarm_id:String(alarm.alarm_id),warehouse_id:alarm.warehouse_id==null?null:String(alarm.warehouse_id), kind:alarm.kind, depot_id:String(alarm.depot_id),
    inventory_id: alarm.inventory_id == null ? null : String(alarm.inventory_id),
    material_id: inventory ? String(inventory.material_id) : null,
    status:alarm.status, trigger_value:Number(alarm.trigger_value), latest_value:Number(alarm.latest_value),
    lower_limit_snapshot: alarm.lower_limit_snapshot == null ? null : Number(alarm.lower_limit_snapshot),
    upper_limit_snapshot: alarm.upper_limit_snapshot == null ? null : Number(alarm.upper_limit_snapshot),
    triggered_at:alarm.triggered_at, last_seen_at:alarm.last_seen_at, last_sample_time:alarm.last_sample_time,
    recovered_at:alarm.recovered_at ?? null
  };
}
export function toThresholdView(threshold) {
  return {
    threshold_id:String(threshold.threshold_id), depot_id:String(threshold.depot_id),
    temperature_min:Number(threshold.temperature_min), temperature_max:Number(threshold.temperature_max),
    humidity_min:Number(threshold.humidity_min), humidity_max:Number(threshold.humidity_max),
    configured:true, updated_by:String(threshold.updated_by), update_time:threshold.update_time
  };
}

// 纯函数：用一条采集样本推进告警状态机。返回新告警全集以及需要持久化的增删改。
export function applySample(alarms, threshold, sample, now = Date.now(), nextId = () => '0') {
  const next = alarms.map(item => ({ ...item }));
  const inserts = [];
  const updates = [];
  if (!threshold || sample.data_status === '关联异常') return { alarms:next, inserts, updates };
  const sampleTime = parseTime(sample.collect_time);
  if (!Number.isFinite(sampleTime)) return { alarms:next, inserts, updates };
  const depotId = String(sample.depot_id);
  const stamp = new Date(now).toISOString();
  // 未来时间的异常样本不参与当前状态计算（采集入口也会拒绝）。
  if (isFutureSample(sampleTime, now)) return { alarms:next, inserts, updates };
  for (const kind of KINDS) {
    const value = Number(sample[kind]);
    if (!Number.isFinite(value)) continue;
    const key = `${kind}:${depotId}`;
    const active = next.find(item => item.active_key === key && item.status === 'active');
    // 历史补录防御：比较范围是该粮库该类别"所有告警（含已恢复）"的最新有效样本时间。
    // 只看活跃告警会让已恢复告警被更早的超限补录重新打开。
    const lastSampleMs = latestEffectiveTime(next, { kind, depot_id: depotId });
    const lower = Number(threshold[kind + '_min']);
    const upper = Number(threshold[kind + '_max']);
    const violated = value < lower || value > upper;
    const decision = decideAlarmTransition({
      active, lastSampleMs, violated, lower, upper, sampleTimeMs: sampleTime, nowMs: now
    });
    if (decision.action === 'created') {
      const alarm = {
        alarm_id:nextId(), kind, depot_id:depotId, inventory_id:null,
        source_iot_id: sample.iot_id == null ? null : String(sample.iot_id),
        trigger_value:value, latest_value:value, lower_limit_snapshot:lower, upper_limit_snapshot:upper,
        status:'active', triggered_at:sample.collect_time, last_seen_at:stamp,
        last_sample_time:sample.collect_time, recovered_at:null, active_key:key
      };
      next.push(alarm);
      inserts.push(alarm);
    } else if (decision.action === 'updated') {
      // 持续超限只更新最近值和时间，不新增事件，也不改触发快照。
      const patch = { latest_value:value, last_seen_at:stamp, last_sample_time:sample.collect_time };
      Object.assign(active, patch);
      updates.push({ id:active.alarm_id, patch });
    } else if (decision.action === 'recovered') {
      // 恢复正常：记录恢复时间、清空 active_key 以保留历史并允许下次生成新事件。
      const patch = { status:'recovered', recovered_at:sample.collect_time, active_key:null,
        latest_value:value, last_seen_at:stamp, last_sample_time:sample.collect_time };
      Object.assign(active, patch);
      updates.push({ id:active.alarm_id, patch });
    }
  }
  return { alarms:next, inserts, updates };
}

// 把状态机的结果持久化，并返回最新的告警全集。
export async function evaluateSample(repository, sample, now = Date.now()) {
  const snapshot = await repository.getSnapshot();
  const threshold = (snapshot.envThresholds || []).find(item => String(item.depot_id) === String(sample.depot_id)) || null;
  const result = applySample(snapshot.alarms || [], threshold, sample, now,
    () => repository.nextId('alarms','alarm_id'));
  for (const row of result.inserts) await repository.insertRow('alarms', row);
  for (const change of result.updates) await repository.updateRow('alarms','alarm_id',change.id,change.patch);
  return result.alarms;
}

function classify(value, threshold, kind, isStale) {
  if (!threshold) return 'unconfigured';
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return 'no_data';
  if (isStale) return 'stale';
  const number = Number(value);
  if (number < Number(threshold[kind + '_min'])) return 'low';
  if (number > Number(threshold[kind + '_max'])) return 'high';
  return 'normal';
}

function latestIotFor(snapshot, depotId, now = Date.now()) {
  let latest = null;
  for (const row of snapshot.iot || []) {
    if (String(row.depot_id) !== String(depotId) || row.data_status === '关联异常') continue;
    const time = parseTime(row.collect_time);
    // 防御历史脏数据：无效时间与超出容差的未来时间都不参与"最新采样"判定。
    if (!Number.isFinite(time) || isFutureSample(time, now)) continue;
    if (!latest || time > parseTime(latest.collect_time) ||
      (time === parseTime(latest.collect_time) && Number(row.iot_id) > Number(latest.iot_id))) latest = row;
  }
  return latest;
}

// 仓房口径优先（组长第6条）：粮库状态由所属仓房汇总，不再用旧粮库级温湿度采样/告警判定当前异常。
// 汇总规则：任一仓房 high>low>stale>no_data，取最严重者；无仓房时退回旧粮库级视图（兼容历史数据）。
function summarizeWarehouses(snapshot, depotId, now) {
  const warehouses = (snapshot.warehouses || []).filter(w => String(w.depot_id) === String(depotId));
  if (!warehouses.length) return null;
  const rank = { normal:0, no_data:1, stale:2, low:3, high:4, unconfigured:0 };
  const summary = { temperature:'normal', humidity:'normal' };
  let anyValid = false;
  let anyStale = false;
  const activeAlarms = [];
  for (const warehouse of warehouses) {
    const wid = String(warehouse.warehouse_id);
    const threshold = (snapshot.warehouseThresholds || []).find(row => String(row.warehouse_id) === wid) || null;
    const rows = (snapshot.iot || [])
      .filter(row => String(row.warehouse_id || '') === wid && row.data_status !== '关联异常')
      .map(row => ({ row, ms: parseTime(row.collect_time) }))
      .filter(item => Number.isFinite(item.ms) && !isFutureSample(item.ms, now))
      .sort((a, b) => b.ms - a.ms || (Number(b.row.iot_id) - Number(a.row.iot_id)));
    const latest = rows[0]?.row || null;
    const stale = !!latest && isStaleSample(rows[0].ms, now);
    if (latest && !stale) anyValid = true;
    if (stale) anyStale = true;
    for (const kind of ['temperature', 'humidity']) {
      const status = latest && !stale
        ? classify(latest[kind], threshold, kind, false)
        : (threshold ? (stale ? 'stale' : 'no_data') : 'unconfigured');
      if ((rank[status] ?? 0) > (rank[summary[kind]] ?? 0)) summary[kind] = status;
    }
    for (const alarm of (snapshot.alarms || [])) {
      if (String(alarm.warehouse_id || '') === wid && alarm.status === 'active') activeAlarms.push(toAlarmView(alarm, snapshot));
    }
  }
  summary.anyValid = anyValid;
  summary.anyStale = anyStale;
  summary.active_alarms = activeAlarms;
  return summary;
}

export function buildMonitoringLatest(snapshot, query = {}, now = Date.now()) {
  const page = Number(query.page || 1);
  const pageSize = Number(query.page_size || 20);
  let depots = snapshot.depots || [];
  if (query.depot_id) depots = depots.filter(row => String(row.depot_id) === String(query.depot_id));
  const items = depots.map(depot => {
    const depotId = String(depot.depot_id);
    const rollup = summarizeWarehouses(snapshot, depotId, now);
    if (rollup) {
      // 仓房口径：状态由仓房汇总；当前告警只取仓房级，旧粮库级温湿度告警归档不重复计入。
      return {
        depot_id: depotId,
        measurement_scope: 'warehouse',
        sample_status: rollup.anyValid ? 'valid' : 'pending_sample',
        temperature_status: rollup.temperature,
        humidity_status: rollup.humidity,
        is_stale: rollup.anyStale,
        active_alarms: rollup.active_alarms,
        warehouse_summary: { total: (snapshot.warehouses || []).filter(w => String(w.depot_id) === depotId).length }
      };
    }
    // 兼容：该粮库尚无仓房档案时，退回旧粮库级视图。
    const threshold = (snapshot.envThresholds || []).find(row => String(row.depot_id) === depotId) || null;
    const latest = latestIotFor(snapshot, depotId, now);
    const isStale = !!latest && now - parseTime(latest.collect_time) > STALE_MS;
    const hasValidSample = !!latest && !isStale;
    return {
      depot_id: depotId,
      measurement_scope: 'legacy_depot',
      latest_iot: latest,
      threshold: threshold ? toThresholdView(threshold) : null,
      sample_status: hasValidSample ? 'valid' : 'pending_sample',
      temperature_status: hasValidSample ? classify(latest.temperature, threshold, 'temperature', false)
        : (threshold ? 'no_data' : 'unconfigured'),
      humidity_status: hasValidSample ? classify(latest.humidity, threshold, 'humidity', false)
        : (threshold ? 'no_data' : 'unconfigured'),
      is_stale:isStale,
      active_alarms:(snapshot.alarms || [])
        .filter(alarm => String(alarm.depot_id) === depotId && alarm.status === 'active'
          && !isLegacyDepotTemperatureAlarm(alarm))
        .map(alarm => toAlarmView(alarm, snapshot)),
      // 旧粮库级温湿度告警保留历史、标注口径，供历史查询；不计入当前活跃。
      legacy_alarms:(snapshot.alarms || [])
        .filter(alarm => String(alarm.depot_id) === depotId && isLegacyDepotTemperatureAlarm(alarm))
        .map(alarm => ({ ...toAlarmView(alarm, snapshot), archive_status: 'legacy_archived',
          archive_reason: '仓房口径切换：旧粮库级温湿度告警归档，不等于环境恢复正常' }))
    };
  });
  return { items:items.slice((page-1)*pageSize, page*pageSize), total:items.length, page, page_size:pageSize };
}

export function listAlarms(snapshot, query = {}) {
  const page = Number(query.page || 1);
  const pageSize = Number(query.page_size || 20);
  let rows = snapshot.alarms || [];
  for (const field of ['depot_id','warehouse_id','material_id','kind','status'])
    if (query[field]) rows = rows.filter(row => String(toAlarmView(row, snapshot)[field]) === String(query[field]));
  if (query.start_time || query.end_time) rows = rows.filter(row => {
    const time = parseTime(row.triggered_at);
    return Number.isFinite(time) && (!query.start_time || time >= Date.parse(query.start_time)) &&
      (!query.end_time || time < Date.parse(query.end_time));
  });
  const views = rows.map(row => toAlarmView(row, snapshot));
  views.sort((a,b) => parseTime(b.triggered_at) - parseTime(a.triggered_at));
  return { items:views.slice((page-1)*pageSize, page*pageSize), total:views.length, page, page_size:pageSize };
}

export function findAlarm(snapshot, id) {
  const alarm = (snapshot.alarms || []).find(row => String(row.alarm_id) === String(id));
  if (!alarm) throw new HttpError(404,'告警不存在');
  return toAlarmView(alarm, snapshot);
}
