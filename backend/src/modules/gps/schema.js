import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {HttpError} from '../../shared/http.js';
export const GPS_SCHEMA=JSON.parse(readFileSync(new URL('../../../../database/migrations/006_vehicle_tracking.json',import.meta.url),'utf8'));
export const GPS_SQL=readFileSync(new URL('../../../../database/migrations/006_vehicle_tracking.sql',import.meta.url),'utf8');
export const GPS_CHECKSUM=createHash('sha256').update(GPS_SQL).update(JSON.stringify(GPS_SCHEMA)).digest('hex');
export const metadata=(row,name)=>row?.[Object.keys(row||{}).find(key=>key.toLowerCase()===name.toLowerCase())];
export const normalizeGpsType=value=>String(value??'').toLowerCase().replace(/\s+/g,'').replace(/\b(tinyint|smallint|mediumint|bigint|int)\(\d+\)/g,'$1');
const normalizeDefault=value=>String(value).replace(/^'(.*)'$/s,'$1').replace(/''/g,"'");
const verifiedUntil=new WeakMap();
export async function verifyGpsStructure(connection){
 for(const table of GPS_SCHEMA.tables){
  const [columns]=await connection.execute('SELECT column_name,column_type,is_nullable,column_default,extra FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?',[table.name]);
  if(!table.extension&&columns.length!==table.columns.length)throw new Error('006列数量冲突: '+table.name);
  for(const c of table.columns){
   const row=columns.find(r=>metadata(r,'column_name')===c.name);
   if(!row||normalizeGpsType(metadata(row,'column_type'))!==normalizeGpsType(c.type)||metadata(row,'is_nullable')!==(c.nullable?'YES':'NO')||(c.default!==undefined&&normalizeDefault(metadata(row,'column_default'))!==c.default)||(c.auto&&!String(metadata(row,'extra')).includes('auto_increment')))throw new Error('006列结构冲突: '+table.name+'.'+c.name);
  }
  const [indexes]=await connection.query('SHOW INDEX FROM '+table.name);
  for(const original of table.indexes){
   let expected=original;
   if(table.name==='t_transport_task'&&original.name==='uk_transport_transfer'&&!indexes.some(r=>metadata(r,'Key_name')===original.name)){
    const [upgraded]=await connection.execute("SELECT version FROM t_foundation_migration WHERE version='008_transport_fleet'");
    if(upgraded.length)expected={...original,name:'idx_transport_transfer',unique:false};
   }
   const rows=indexes.filter(row=>metadata(row,'Key_name')===expected.name).sort((a,b)=>Number(metadata(a,'Seq_in_index'))-Number(metadata(b,'Seq_in_index')));
   if(rows.length!==expected.columns.length||rows.some(row=>Number(metadata(row,'Non_unique'))!==(expected.unique?0:1)||metadata(row,'Sub_part')!=null)||rows.map(row=>metadata(row,'Column_name')).join(',')!==expected.columns.join(','))throw new Error('006索引结构冲突: '+table.name+'.'+expected.name);
  }
  const [keys]=await connection.execute('SELECT constraint_name,column_name,referenced_table_name,referenced_column_name,ordinal_position FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name=? AND referenced_table_name IS NOT NULL',[table.name]);
  for(const expected of table.fks){
   const rows=keys.filter(row=>metadata(row,'constraint_name')===expected.name).sort((a,b)=>Number(metadata(a,'ordinal_position'))-Number(metadata(b,'ordinal_position')));
   if(rows.length!==expected.columns.length||rows.some((row,i)=>metadata(row,'column_name')!==expected.columns[i]||metadata(row,'referenced_table_name')!==expected.table||metadata(row,'referenced_column_name')!==expected.referenced[i]))throw new Error('006外键结构冲突: '+table.name+'.'+expected.name);
  }
  const [[row]]=await connection.execute('SELECT engine FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',[table.name]);
  if(String(metadata(row,'engine')).toLowerCase()!=='innodb')throw new Error('006要求InnoDB: '+table.name);
 }
}
export async function requireGpsSchema(repository,{force=false}={}){
 if(repository.mode!=='mysql'||!repository.pool)throw new HttpError(503,'定位模拟需要连接MySQL',{reason:'GPS_MYSQL_REQUIRED'});
 if(!force&&verifiedUntil.get(repository)>Date.now())return;
 try{
  const [rows]=await repository.pool.execute('SELECT checksum FROM t_foundation_migration WHERE version=?',[GPS_SCHEMA.version]);
  if(rows[0]?.checksum!==GPS_CHECKSUM)throw new Error('006未升级或校验值不一致');
  await verifyGpsStructure(repository.pool);
  verifiedUntil.set(repository,Date.now()+30000);
 }catch(error){
  verifiedUntil.delete(repository);
  if(error.code&&!['ER_NO_SUCH_TABLE','ER_BAD_FIELD_ERROR'].includes(error.code))throw error;
  throw new HttpError(503,'车辆定位基础结构未就绪，请负责人运行 npm.cmd run db:gps:migrate',{reason:'GPS_SCHEMA_NOT_READY'});
 }
}
