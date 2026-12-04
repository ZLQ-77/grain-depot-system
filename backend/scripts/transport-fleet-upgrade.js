import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {backupDatabase} from './migration-lib.js';
import {metadata,normalizeGpsType} from '../src/modules/gps/schema.js';
export const TRANSPORT_FLEET_VERSION='008_transport_fleet';
const sql=readFileSync(new URL('../../database/migrations/008_transport_fleet.sql',import.meta.url),'utf8');
const checksum=createHash('sha256').update(sql).digest('hex');
export async function verifyTransportFleet(db){
 const structures={t_transport_plan:{plan_id:'bigint',transfer_id:'bigint',request_id:'varchar(64)',request_hash:'char(64)',route_id:'bigint',quantity:'decimal(12,2)',total_capacity:'decimal(12,2)',vehicle_count:'int',requested_groups:'text',created_by:'bigint',created_at:'datetime'},t_transport_task_load:{task_id:'bigint',plan_id:'bigint',assigned_quantity:'decimal(12,2)'}};
 for(const [table,columns]of Object.entries(structures)){
  const [rows]=await db.execute('SELECT column_name,column_type,is_nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?',[table]);
  if(rows.length!==Object.keys(columns).length||Object.entries(columns).some(([name,type])=>!rows.some(r=>metadata(r,'column_name')===name&&normalizeGpsType(metadata(r,'column_type'))===type&&metadata(r,'is_nullable')==='NO')))throw new Error('008配载字段结构冲突：'+table);
  const [[engine]]=await db.execute('SELECT engine FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',[table]);if(String(metadata(engine,'engine')).toLowerCase()!=='innodb')throw new Error('008要求InnoDB');
 }
 for(const [table,name,cols,unique]of [['t_transport_plan','PRIMARY','plan_id',true],['t_transport_plan','uk_plan_transfer','transfer_id',true],['t_transport_plan','uk_plan_request','request_id',true],['t_transport_task_load','PRIMARY','task_id',true],['t_transport_task_load','idx_load_plan','plan_id',false],['t_transport_task','idx_transport_transfer','transfer_id',false]]){
  const [indexes]=await db.query('SHOW INDEX FROM '+table),rows=indexes.filter(r=>metadata(r,'Key_name')===name);
  if(rows.length!==1||metadata(rows[0],'Column_name')!==cols||Number(metadata(rows[0],'Non_unique'))!==(unique?0:1)||metadata(rows[0],'Sub_part')!=null)throw new Error('008配载索引冲突：'+name);
  if(table==='t_transport_task'&&indexes.some(r=>metadata(r,'Key_name')==='uk_transport_transfer'))throw new Error('008旧单车唯一约束尚未移除');
 }
 for(const [table,name,col,target,ref]of [['t_transport_plan','fk_plan_transfer','transfer_id','t_transfer','transfer_id'],['t_transport_plan','fk_plan_route','route_id','t_route','route_id'],['t_transport_plan','fk_plan_user','created_by','t_user','user_id'],['t_transport_task_load','fk_load_task','task_id','t_transport_task','task_id'],['t_transport_task_load','fk_load_plan','plan_id','t_transport_plan','plan_id']]){
  const [keys]=await db.execute('SELECT constraint_name,column_name,referenced_table_name,referenced_column_name FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name=?',[table]);
  if(!keys.some(r=>metadata(r,'constraint_name')===name&&metadata(r,'column_name')===col&&metadata(r,'referenced_table_name')===target&&metadata(r,'referenced_column_name')===ref))throw new Error('008外键冲突：'+name);
 }
}
export async function upgradeTransportFleet(db,{backup=true,log=console.log}={}){
 const [[database]]=await db.query('SELECT DATABASE() AS db');const lock='grain-multicar:'+database.db.slice(0,45);
 const [[acquired]]=await db.execute('SELECT GET_LOCK(?,10) AS acquired',[lock]);if(Number(acquired.acquired)!==1)throw new Error('008配载升级正在执行');
 try{
  const [done]=await db.execute('SELECT checksum FROM t_foundation_migration WHERE version=?',[TRANSPORT_FLEET_VERSION]);
  if(done.length){if(done[0].checksum!==checksum)throw new Error('008已执行文件发生改动');await verifyTransportFleet(db);return {applied:false};}
  const saved=backup?await backupDatabase(db,database.db):null;
  for(const statement of sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.query(statement);
  const [indexes]=await db.query('SHOW INDEX FROM t_transport_task');
  if(!indexes.some(r=>metadata(r,'Key_name')==='idx_transport_transfer'))await db.query('ALTER TABLE t_transport_task ADD KEY idx_transport_transfer(transfer_id)');
  if(indexes.some(r=>metadata(r,'Key_name')==='uk_transport_transfer'))await db.query('ALTER TABLE t_transport_task DROP INDEX uk_transport_transfer');
  await verifyTransportFleet(db);
  await db.beginTransaction();
  try{
   const [old]=await db.query('SELECT t.*,x.quantity,v.capacity FROM t_transport_task t JOIN t_transfer x ON x.transfer_id=t.transfer_id JOIN t_vehicle v ON v.vehicle_id=t.vehicle_id LEFT JOIN t_transport_task_load l ON l.task_id=t.task_id WHERE l.task_id IS NULL ORDER BY t.task_id');
   for(const t of old){
    await db.execute('INSERT INTO t_transport_plan(transfer_id,request_id,request_hash,route_id,quantity,total_capacity,vehicle_count,requested_groups,created_by,created_at) VALUES(?,?,?,?,?,?,1,?,?,?)',[t.transfer_id,'legacy_'+t.task_id,t.request_hash,t.route_id,t.quantity,t.capacity,'[]',t.created_by,t.created_at]);
    const [[p]]=await db.execute('SELECT plan_id FROM t_transport_plan WHERE transfer_id=?',[t.transfer_id]);
    await db.execute('INSERT INTO t_transport_task_load(task_id,plan_id,assigned_quantity) VALUES(?,?,?)',[t.task_id,p.plan_id,t.quantity]);
   }
   await db.execute('INSERT INTO t_foundation_migration(version,checksum,applied_at) VALUES(?,?,NOW())',[TRANSPORT_FLEET_VERSION,checksum]);await db.commit();
  }catch(error){await db.rollback();throw error;}
  log('008多车配载升级完成，保留原运输任务及历史定位');return {applied:true,backup:saved};
 }finally{await db.execute('SELECT RELEASE_LOCK(?)',[lock]);}
}

