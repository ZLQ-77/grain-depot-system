import { HttpError } from '../../shared/http.js';
function positiveId(value, name) {
  if(typeof value!=='string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value)>9223372036854775807n)
    throw new HttpError(400,name+'必须是有效编号字符串');
  return value;
}
// 此文件由3号维护，2号只导入调用。勿在库存模块另建库存告警实现。
export function buildActiveKey({kind,depot_id,inventory_id}) {
  if(kind==='stock') return 'stock:'+positiveId(inventory_id,'inventory_id');
  if(kind==='temperature' || kind==='humidity') return kind+':'+positiveId(depot_id,'depot_id');
  throw new HttpError(400,'不支持的告警类别');
}
// 统一入口约定：必须使用调用方已有的事务连接，不自行获取连接、提交或回滚。
// 3号实现后，2号在库存/流水事务内调用；禁止事务外重复写入告警。
// event: {kind,depot_id,inventory_id?,source_iot_id?,value,lower_limit,upper_limit,sample_time}
// value/limits使用十进制字符串，sample_time是北京时间YYYY-MM-DD HH:mm:ss。
// 返回 {action:'created'|'updated'|'recovered'|'unchanged',alarm_id:string|null}。
// 此处仅固定接口，尚未实现生命周期，不能把501当作业务完成。
export async function syncAlarm(connection,event) {
  if(!connection || typeof connection.execute!=='function') throw new TypeError('syncAlarm需要调用方的MySQL事务连接');
  buildActiveKey(event);
  throw new HttpError(501,'共用告警生命周期待3号实现',{owner:'3号',service:'modules/alarms/service.js#syncAlarm'});
}
