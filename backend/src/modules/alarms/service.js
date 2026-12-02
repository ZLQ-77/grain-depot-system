import { HttpError } from '../../shared/http.js';
import { parseTime } from '../gis/service.js';

// 仓房口径优先：区分仓房级告警与旧粮库级温湿度告警。
// 仓房级告警带 warehouse_id 或 active_key 形如 <kind>:warehouse:<id>；
// 旧粮库级温湿度告警 active_key 形如 <kind>:<depot_id>，切换后应归档、不再计入当前活跃展示。
export function isLegacyDepotTemperatureAlarm(alarm) {
  if (!alarm || (alarm.kind !== 'temperature' && alarm.kind !== 'humidity')) return false;
  if (alarm.warehouse_id !== undefined && alarm.warehouse_id !== null && alarm.warehouse_id !== '') return false;
  const key = String(alarm.active_key || '');
  return /^(temperature|humidity):\d+$/.test(key) || key === '';
}

function positiveId(value, name) {
  if(typeof value!=='string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value)>9223372036854775807n)
    throw new HttpError(400,name+'必须是有效编号字符串');
  return value;
}

// 活跃告警键统一生成：stock:<inventory_id>、temperature:<depot_id>、humidity:<depot_id>。
// 此文件由3号维护，2号只导入调用。勿在库存模块另建库存告警实现。
export function buildActiveKey({kind,depot_id,inventory_id,warehouse_id}) {
  if(kind==='stock') return 'stock:'+positiveId(inventory_id,'inventory_id');
  if(kind==='temperature' || kind==='humidity') return kind+':'+(warehouse_id?'warehouse:'+positiveId(warehouse_id,'warehouse_id'):positiveId(depot_id,'depot_id'));
  throw new HttpError(400,'不支持的告警类别');
}

const KINDS = new Set(['stock','temperature','humidity']);
function decimal(value, name, {nullable = false} = {}) {
  if(value === null || value === undefined || value === '') {
    if(nullable) return null;
    throw new HttpError(400,name+'不能为空');
  }
  const number = typeof value === 'number' ? value : Number(value);
  if(!Number.isFinite(number)) throw new HttpError(400,name+'必须是十进制数值');
  return String(number);
}

// mysql2 的 DATETIME 会转成 JS Date；统一格式化为北京时间字符串，便于字典序比较与入库。
function beijingStamp(value) {
  if(value == null) return null;
  if(typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : (typeof value === 'string' ? new Date(value) : null);
  if(!date || !Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('sv-SE',{
    timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false
  }).formatToParts(date);
  const part = type => parts.find(item => item.type === type)?.value ?? '00';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`;
}

// 判断是否越界。stock 只比下限；温湿度严格超出上下限才告警，等于阈值算正常。
function violated(kind, value, lower, upper) {
  const number = Number(value);
  if(kind === 'stock') return lower !== null && number < Number(lower);
  return (lower !== null && number < Number(lower)) || (upper !== null && number > Number(upper));
}

// ============================================================================
// 3号统一告警状态机：demo 的 applySample 与 mysql 的 syncAlarm 共用同一套判定规则，
// 消除过去"两套处理路径"导致的分歧，尤其是历史补录与未来时间两个已复现缺陷。
//
// 关键口径：
// 1) 未来时间：采集入口会拒绝超出容差的样本；这里二次防御，未来样本不改变状态。
// 2) 历史补录：比较范围是"该监测对象所有告警（含已恢复）的最新有效样本时间"，不能
//    只看活跃告警。告警恢复后 active_key 被清空，若只看活跃告警，补录更早的超限样本
//    会被误判为新事件，重新打开已恢复的告警。
// 3) 严格越界才告警，等于阈值算正常；持续超限只更新不新增；恢复保留历史。
// ============================================================================

// 允许的设备时钟误差：5 分钟。超出该范围的未来时间视为异常，不参与当前状态计算。
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export function isFutureSample(sampleTimeMs, nowMs, toleranceMs = FUTURE_TOLERANCE_MS) {
  return Number.isFinite(sampleTimeMs) && Number.isFinite(nowMs) && sampleTimeMs > nowMs + toleranceMs;
}

// 样本是否过期：超过有效期（默认24小时）即为不合格样本，不能参与当前状态判定。
export const SAMPLE_FRESH_MS = 24 * 3600 * 1000;
export function isStaleSample(sampleTimeMs, nowMs, maxAgeMs = SAMPLE_FRESH_MS) {
  return Number.isFinite(sampleTimeMs) && Number.isFinite(nowMs) && nowMs - sampleTimeMs > maxAgeMs;
}

/**
 * 从告警集合求某监测对象的最新有效样本时间（毫秒），包含已恢复告警。
 * scope: {kind, depot_id, warehouse_id?, inventory_id?}，字段为空表示不限定。
 */
export function latestEffectiveTime(alarms, scope) {
  let latest = NaN;
  for (const alarm of alarms || []) {
    if (scope.kind != null && alarm.kind !== scope.kind) continue;
    if (scope.depot_id != null && String(alarm.depot_id) !== String(scope.depot_id)) continue;
    if (scope.warehouse_id != null && String(alarm.warehouse_id ?? '') !== String(scope.warehouse_id)) continue;
    if (scope.inventory_id != null && String(alarm.inventory_id ?? '') !== String(scope.inventory_id)) continue;
    const time = parseTime(alarm.last_sample_time);
    if (Number.isFinite(time) && (!Number.isFinite(latest) || time > latest)) latest = time;
  }
  return latest;
}

/**
 * 统一状态机决策。返回：
 *   {action:'unchanged'}                  迟到/历史补录/未来时间/无需变化，只归档不改状态
 *   {action:'created',lower,upper}        新建活跃事件
 *   {action:'updated'}                    持续越界，更新最新值
 *   {action:'recovered'}                  恢复正常，解除活跃事件
 *
 * active        当前活跃告警对象或 null
 * lastSampleMs  该监测对象所有告警（含已恢复）中的最新有效样本时间，可能是 NaN
 * violated      本次样本是否越界
 */
export function decideAlarmTransition({ active, lastSampleMs, violated: isViolation, lower, upper, sampleTimeMs, nowMs }) {
  if (!Number.isFinite(sampleTimeMs)) return { action: 'unchanged' };
  if (isFutureSample(sampleTimeMs, nowMs)) return { action: 'unchanged' };
  // 迟到/历史补录：早于该对象最新有效样本时间，只归档，不反向改变当前状态。
  if (Number.isFinite(lastSampleMs) && sampleTimeMs < lastSampleMs) return { action: 'unchanged' };
  if (isViolation) return active ? { action: 'updated' } : { action: 'created', lower, upper };
  return active ? { action: 'recovered' } : { action: 'unchanged' };
}

/**
 * 统一告警生命周期入口（mysql 事务版）。必须使用调用方已有的事务连接，不自行获取连接、提交或回滚。
 * event: {kind,depot_id,inventory_id?,source_iot_id?,warehouse_id?,value,lower_limit,upper_limit,sample_time}
 * value/limits 使用十进制字符串，sample_time 是北京时间 YYYY-MM-DD HH:mm:ss。
 * 返回 {action:'created'|'updated'|'recovered'|'unchanged',alarm_id:string|null}。
 */
export async function syncAlarm(connection, event) {
  if(!connection || typeof connection.execute!=='function')
    throw new TypeError('syncAlarm需要调用方的MySQL事务连接');
  if(!event || typeof event!=='object') throw new HttpError(400,'告警事件必须是对象');
  const kind = event.kind;
  if(!KINDS.has(kind)) throw new HttpError(400,'不支持的告警类别');
  const activeKey = buildActiveKey(event);
  const depotId = positiveId(event.depot_id,'depot_id');
  const value = decimal(event.value,'value');
  const lower = decimal(event.lower_limit,'lower_limit',{nullable:true});
  const upper = decimal(event.upper_limit,'upper_limit',{nullable:true});
  if(kind === 'stock' && event.inventory_id === undefined) throw new HttpError(400,'库存告警缺少inventory_id');
  const sampleTime = beijingStamp(event.sample_time);
  if(!sampleTime) throw new HttpError(400,'sample_time必须是北京时间 YYYY-MM-DD HH:mm:ss');

  // 未配置阈值不触发新事件，也不清除既有告警。
  if(kind === 'stock' ? lower === null : (lower === null && upper === null))
    return {action:'unchanged',alarm_id:null};

  // 锁定顺序固定：先锁粮库行作为该对象的串行化点，再按 active_key 加行锁取活跃事件。
  // 两个并发事务在同一粮库上必须先争抢同一把锁，从而串行执行，不依赖唯一索引报错兜底。
  // 之后按 (depot_id,kind[,inventory_id]) 取该对象最新有效样本时间（含已恢复）。
  await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [depotId]);
  const [rows] = await connection.execute(
    'SELECT * FROM t_alarm_event WHERE active_key = ? LIMIT 1 FOR UPDATE',[activeKey]);
  const active = rows?.[0] || null;

  let latestSql = 'SELECT MAX(last_sample_time) AS latest FROM t_alarm_event WHERE depot_id=? AND kind=?';
  let latestParams = [depotId, kind];
  if(event.warehouse_id){latestSql+=' AND warehouse_id=?';latestParams.push(positiveId(event.warehouse_id,'warehouse_id'));}
  if (kind === 'stock') {
    latestSql += ' AND inventory_id=?';
    latestParams.push(positiveId(event.inventory_id,'inventory_id'));
  }
  const [latestRows] = await connection.execute(latestSql, latestParams);
  const lastSampleMs = parseTime(latestRows?.[0]?.latest);

  const decision = decideAlarmTransition({
    active, lastSampleMs, violated: violated(kind, value, lower, upper),
    lower, upper, sampleTimeMs: parseTime(sampleTime), nowMs: Date.now()
  });
  if (decision.action === 'unchanged') return {action:'unchanged',alarm_id:null};

  const seenAt = beijingStamp(new Date());
  if (decision.action === 'updated') {
    const alarmId = String(active.alarm_id);
    await connection.execute(
      'UPDATE t_alarm_event SET latest_value=?,last_seen_at=?,last_sample_time=? WHERE alarm_id=?',
      [value,seenAt,sampleTime,active.alarm_id]);
    return {action:'updated',alarm_id:alarmId};
  }

  if (decision.action === 'recovered') {
    // 恢复正常：记录恢复时间并清空 active_key，保留历史，允许下次越界生成新事件。
    const alarmId = String(active.alarm_id);
    await connection.execute(
      `UPDATE t_alarm_event
          SET status='recovered',recovered_at=?,active_key=NULL,
              latest_value=?,last_seen_at=?,last_sample_time=?
        WHERE alarm_id=?`,
      [sampleTime,value,seenAt,sampleTime,active.alarm_id]);
    return {action:'recovered',alarm_id:alarmId};
  }

  // created：新建活跃事件。
  const [result] = await connection.execute(
    `INSERT INTO t_alarm_event
      (kind,depot_id,${event.warehouse_id?'warehouse_id,':''}inventory_id,source_iot_id,trigger_value,latest_value,
       lower_limit_snapshot,upper_limit_snapshot,status,triggered_at,last_seen_at,
       last_sample_time,recovered_at,active_key)
     VALUES (?,?${event.warehouse_id?',?':''},?,?,?,?,?,?,'active',?,?,?,NULL,?)`,
    [kind,depotId,...(event.warehouse_id?[positiveId(event.warehouse_id,'warehouse_id')]:[]),
     event.inventory_id === undefined || event.inventory_id === null ? null : positiveId(event.inventory_id,'inventory_id'),
     event.source_iot_id === undefined || event.source_iot_id === null ? null : positiveId(event.source_iot_id,'source_iot_id'),
     value,value,lower,upper,sampleTime,seenAt,sampleTime,activeKey]);
  return {action:'created',alarm_id:String(result.insertId)};
}
