import { HttpError } from '../../shared/http.js';

function positiveId(value, name) {
  if(typeof value!=='string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value)>9223372036854775807n)
    throw new HttpError(400,name+'必须是有效编号字符串');
  return value;
}

// 活跃告警键统一生成：stock:<inventory_id>、temperature:<depot_id>、humidity:<depot_id>。
// 此文件由3号维护，2号只导入调用。勿在库存模块另建库存告警实现。
export function buildActiveKey({kind,depot_id,inventory_id}) {
  if(kind==='stock') return 'stock:'+positiveId(inventory_id,'inventory_id');
  if(kind==='temperature' || kind==='humidity') return kind+':'+positiveId(depot_id,'depot_id');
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

/**
 * 统一告警生命周期入口。必须使用调用方已有的事务连接，不自行获取连接、提交或回滚。
 * event: {kind,depot_id,inventory_id?,source_iot_id?,value,lower_limit,upper_limit,sample_time}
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

  const [rows] = await connection.execute(
    'SELECT * FROM t_alarm_event WHERE active_key = ? LIMIT 1',[activeKey]);
  const active = rows?.[0] || null;
  const isViolation = violated(kind, value, lower, upper);

  // 迟到的历史数据不能清除较新告警。
  if(active) {
    const last = beijingStamp(active.last_sample_time);
    if(last && sampleTime < last) return {action:'unchanged',alarm_id:null};
  }

  const seenAt = beijingStamp(new Date());
  if(isViolation) {
    if(active) {
      const alarmId = String(active.alarm_id);
      await connection.execute(
        'UPDATE t_alarm_event SET latest_value=?,last_seen_at=?,last_sample_time=? WHERE alarm_id=?',
        [value,seenAt,sampleTime,active.alarm_id]);
      return {action:'updated',alarm_id:alarmId};
    }
    const [result] = await connection.execute(
      `INSERT INTO t_alarm_event
        (kind,depot_id,inventory_id,source_iot_id,trigger_value,latest_value,
         lower_limit_snapshot,upper_limit_snapshot,status,triggered_at,last_seen_at,
         last_sample_time,recovered_at,active_key)
       VALUES (?,?,?,?,?,?,?,?,'active',?,?,?,NULL,?)`,
      [kind,depotId,
       event.inventory_id === undefined || event.inventory_id === null ? null : positiveId(event.inventory_id,'inventory_id'),
       event.source_iot_id === undefined || event.source_iot_id === null ? null : positiveId(event.source_iot_id,'source_iot_id'),
       value,value,lower,upper,sampleTime,seenAt,sampleTime,activeKey]);
    return {action:'created',alarm_id:String(result.insertId)};
  }

  if(active) {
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
  return {action:'unchanged',alarm_id:null};
}
