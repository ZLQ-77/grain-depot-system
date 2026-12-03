import {HttpError} from '../../shared/http.js';
import {withTransaction,toDbDateTime,normalizeRow} from '../../data/writer.js';
import {syncAlarm,isStaleSample} from '../alarms/service.js';
import {validateCollectTime} from '../collection/service.js';
import {parseTime} from '../gis/service.js';
async function lockTarget(connection,id) {
 const [preview]=await connection.execute('SELECT depot_id FROM t_warehouse WHERE warehouse_id=?',[id]);if(!preview.length)throw new HttpError(404,'仓房不存在');
 await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=? FOR UPDATE',[preview[0].depot_id]);
 const [rows]=await connection.execute('SELECT * FROM t_warehouse WHERE warehouse_id=? FOR UPDATE',[id]);if(!rows.length)throw new HttpError(404,'仓房不存在');
 const [columns]=await connection.execute("SELECT column_name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='t_alarm_event' AND column_name='warehouse_id'");if(!columns.length)throw new HttpError(503,'请先运行数据库升级',{reason:'UPGRADE_REQUIRED'});return rows[0];
}
async function thresholdFor(connection,id){const [rows]=await connection.execute('SELECT * FROM t_warehouse_environment_threshold WHERE warehouse_id=?',[id]);return rows[0]||null;}
const completeSamples="warehouse_id=? AND data_status<>'关联异常' AND temperature IS NOT NULL AND humidity IS NOT NULL";
async function apply(connection,warehouse,sample,threshold) {
 if(!threshold||!sample||sample.data_status==='关联异常'||isStaleSample(parseTime(sample.collect_time),Date.now()))return [];
 const events=[];
 for(const kind of ['temperature','humidity'])events.push(await syncAlarm(connection,{kind,depot_id:String(warehouse.depot_id),warehouse_id:String(warehouse.warehouse_id),source_iot_id:String(sample.iot_id),value:String(sample[kind]),lower_limit:String(threshold[kind+'_min']),upper_limit:String(threshold[kind+'_max']),sample_time:sample.collect_time}));
 return events;
}
export async function saveWarehouseSample(repository,id,body) {
 const stamp=body.collect_time||new Date().toISOString();validateCollectTime(stamp);
 return withTransaction(repository,async connection=>{
  const warehouse=await lockTarget(connection,id);
  if(warehouse.status==='停用'){
   const [[stock]]=await connection.execute('SELECT COALESCE(SUM(stock_quantity),0) total FROM t_grain_inventory WHERE warehouse_id=?',[id]);
   if(Number(stock.total)<=0)throw new HttpError(409,'已退出使用且无库存的仓房无需采集');
  }
  const threshold=await thresholdFor(connection,id);
  const [latest]=await connection.execute(`SELECT * FROM t_iot_data WHERE ${completeSamples} ORDER BY collect_time DESC,iot_id DESC LIMIT 1`,[id]);
  const [created]=await connection.execute("INSERT INTO t_iot_data(depot_id,warehouse_id,device_code,temperature,humidity,collect_time,data_status) VALUES(?,?,?,?,?,?,'正常')",[warehouse.depot_id,id,body.device_code,body.temperature,body.humidity,toDbDateTime(stamp)]);
  const [rows]=await connection.execute('SELECT * FROM t_iot_data WHERE iot_id=?',[created.insertId]);const sample=normalizeRow(rows[0]);
  const alarms=!latest.length||parseTime(stamp)>=parseTime(latest[0].collect_time)?await apply(connection,warehouse,sample,threshold):[];return {...sample,alarms};
 });
}
export async function saveWarehouseThreshold(repository,id,body,user,{onChange}={}) {
 return withTransaction(repository,async connection=>{
  const warehouse=await lockTarget(connection,id);
  const before=onChange ? await thresholdFor(connection,id) : null;
  await connection.execute('INSERT INTO t_warehouse_environment_threshold(warehouse_id,temperature_min,temperature_max,humidity_min,humidity_max,updated_by,update_time) VALUES(?,?,?,?,?,?,NOW()) ON DUPLICATE KEY UPDATE temperature_min=VALUES(temperature_min),temperature_max=VALUES(temperature_max),humidity_min=VALUES(humidity_min),humidity_max=VALUES(humidity_max),updated_by=VALUES(updated_by),update_time=NOW()',[id,body.temperature_min,body.temperature_max,body.humidity_min,body.humidity_max,user.user_id]);
  const threshold=await thresholdFor(connection,id);const [latest]=await connection.execute(`SELECT * FROM t_iot_data WHERE ${completeSamples} AND collect_time<=NOW() ORDER BY collect_time DESC,iot_id DESC LIMIT 1`,[id]);
  if(latest.length)await apply(connection,warehouse,normalizeRow(latest[0]),threshold);
  if(onChange)await onChange(normalizeRow(before),normalizeRow(threshold));
  return normalizeRow(threshold);
 });
}
