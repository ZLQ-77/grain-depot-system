import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {backupDatabase} from './migration-lib.js';
export const FOUNDATION_VERSION='002_multi_depot_warehouse';
export const CANONICAL_DEPOTS=[
 {id:1,code:'HB-WH-001',name:'武汉粮库',area:'420100',lng:114.305393,lat:30.593099},
 {id:2,code:'HB-YC-001',name:'宜昌粮库',area:'420500',lng:111.286471,lat:30.691967},
 {id:3,code:'HB-XY-001',name:'襄阳粮库',area:'420600',lng:112.122426,lat:32.009016}
];
export async function upgradeFoundation(connection,{backup=true,log=console.log}={}){
 const [[current]]=await connection.query('SELECT DATABASE() AS db');const db=current.db;
 const [[locked]]=await connection.execute('SELECT GET_LOCK(?,10) AS acquired',['grain-foundation:'+db]);
 if(Number(locked.acquired)!==1)throw Error('其他进程正在升级');
 let backupPath=null;
 try{
  const sql=await readFile(new URL('../../database/migrations/002_multi_depot_warehouse.sql',import.meta.url),'utf8');
  const checksum=createHash('sha256').update(sql).digest('hex');
  const exists=async(table,column)=>{const [r]=await connection.execute('SELECT 1 FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?',[db,table,column]);return r.length>0;};
  const finalize=async()=>{
    await connection.query('ALTER TABLE t_grain_inventory MODIFY warehouse_id BIGINT NOT NULL');
    await connection.query('ALTER TABLE t_grain_depot MODIFY enterprise_id BIGINT NOT NULL DEFAULT 1');
    for(const [table,name,clause]of [
      ['t_grain_inventory','fk_inventory_warehouse','FOREIGN KEY(warehouse_id,depot_id) REFERENCES t_warehouse(warehouse_id,depot_id)'],
      ['t_iot_data','fk_iot_warehouse','FOREIGN KEY(warehouse_id,depot_id) REFERENCES t_warehouse(warehouse_id,depot_id)'],
      ['t_grain_depot','fk_depot_enterprise','FOREIGN KEY(enterprise_id) REFERENCES t_enterprise(enterprise_id)']
    ]){const [keys]=await connection.execute('SELECT constraint_name AS name FROM information_schema.table_constraints WHERE table_schema=? AND table_name=?',[db,table]);if(!keys.some(k=>k.name===name))await connection.query('ALTER TABLE '+table+' ADD CONSTRAINT '+name+' '+clause);}
  };
  if(await exists('t_foundation_migration','version')){
   const [records]=await connection.execute('SELECT version,checksum FROM t_foundation_migration WHERE version IN (?,?)',[FOUNDATION_VERSION,FOUNDATION_VERSION+'_data']);
   if(records.length){if(records.some(r=>r.checksum!==checksum))throw Error('已执行的002结构文件发生改动');const completed=records.some(r=>r.version===FOUNDATION_VERSION);if(!completed){await finalize();await connection.execute('INSERT INTO t_foundation_migration VALUES(?,?,NOW())',[FOUNDATION_VERSION,checksum]);}return {applied:!completed,version:FOUNDATION_VERSION,backup:null};}
  }
  const [original]=await connection.query('SELECT * FROM t_grain_depot ORDER BY depot_id');
  const allowed=new Set(['1','2','3','4']);
  if(original.some(d=>!allowed.has(String(d.depot_id))))throw Error('存在额外粮库，请先制定明确映射后再升级，未擅自删除');
  for(const d of original){const [[sum]]=await connection.execute('SELECT COALESCE(SUM(stock_quantity),0) AS stock FROM t_grain_inventory WHERE depot_id=?',[d.depot_id]);if(Number(sum.stock)>Number(d.total_capacity))throw Error('粮库库存超过库容，请先核实：'+d.depot_id);}
  if(backup)backupPath=await backupDatabase(connection,db);
  for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean))await connection.query(statement);
  for(const [table,column,definition]of [
   ['t_grain_depot','enterprise_id','BIGINT NULL'],['t_grain_inventory','warehouse_id','BIGINT NULL'],['t_iot_data','warehouse_id','BIGINT NULL']
  ])if(!await exists(table,column))await connection.query('ALTER TABLE '+table+' ADD COLUMN '+column+' '+definition);
  const [indexes]=await connection.query('SHOW INDEX FROM t_grain_inventory');
  if(!indexes.some(i=>i.Key_name==='idx_inventory_depot'))await connection.query('ALTER TABLE t_grain_inventory ADD INDEX idx_inventory_depot(depot_id)');
  if(indexes.some(i=>i.Key_name==='uk_inventory_depot_material'))await connection.query('ALTER TABLE t_grain_inventory DROP INDEX uk_inventory_depot_material');
  if(!indexes.some(i=>i.Key_name==='uk_inventory_warehouse_material'))await connection.query('ALTER TABLE t_grain_inventory ADD UNIQUE KEY uk_inventory_warehouse_material(warehouse_id,material_id)');
  const retained=async()=>{
    const [inventory]=await connection.query('SELECT inventory_id,stock_quantity,available_quantity,storage_capacity,update_time FROM t_grain_inventory ORDER BY inventory_id');
    const [flows]=await connection.query('SELECT * FROM t_stock_flow ORDER BY flow_id');
    const [iot]=await connection.query('SELECT iot_id,temperature,humidity,collect_time FROM t_iot_data ORDER BY iot_id');
    return JSON.stringify({inventory,flows,iot});
  };
  const retainedBefore=await retained();
  await connection.beginTransaction();
  try{
   await connection.query("INSERT IGNORE INTO t_enterprise VALUES(1,'某民营粮油企业','民营粮油企业')");
   for(const old of original)await connection.execute("INSERT IGNORE INTO t_foundation_archive(entity_type,legacy_id,payload,reason,created_at) VALUES('depot',?,?,?,NOW())",[String(old.depot_id),JSON.stringify(old),'三点位升级前原始粮库资料']);
   // 每个原库一个保留仓，维持库存编号与业务关联；第四点迁入宜昌的独立历史仓，避免同品种合并。
   const warehouses=new Map();
   for(const old of original){
    const target=Number(old.depot_id)===4?2:Number(old.depot_id);
    const code='LEGACY-'+old.depot_id;
    const [[sum]]=await connection.execute('SELECT COALESCE(SUM(stock_quantity),0) AS stock FROM t_grain_inventory WHERE depot_id=?',[old.depot_id]);
    const capacity=Number(old.depot_id)===4?Number(old.total_capacity):Math.max(Number(sum.stock),Math.round(Number(old.total_capacity)*70)/100);
    const [insert]=await connection.execute("INSERT INTO t_warehouse(depot_id,warehouse_code,warehouse_name,total_capacity,status,remark,update_time) VALUES(?,?,?,?,?,?,NOW())",[old.depot_id,code,Number(old.depot_id)===4?'历史迁入仓':'1号仓',capacity,old.status,'保留原粮库'+old.depot_id+'的库存与采集关联']);
    warehouses.set(String(old.depot_id),String(insert.insertId));
    await connection.execute('UPDATE t_grain_inventory SET warehouse_id=? WHERE depot_id=? AND warehouse_id IS NULL',[insert.insertId,old.depot_id]);
    await connection.execute('UPDATE t_iot_data SET warehouse_id=? WHERE depot_id=? AND warehouse_id IS NULL',[insert.insertId,old.depot_id]);
    await connection.execute('INSERT INTO t_warehouse_environment_threshold(warehouse_id,temperature_min,temperature_max,humidity_min,humidity_max,updated_by,update_time) SELECT ?,temperature_min,temperature_max,humidity_min,humidity_max,updated_by,update_time FROM t_environment_threshold WHERE depot_id=?',[insert.insertId,old.depot_id]);
    if(Number(old.depot_id)!==4)await connection.execute("INSERT INTO t_warehouse(depot_id,warehouse_code,warehouse_name,total_capacity,status,remark,update_time) VALUES(?,?,?,?,'正常','预留仓房',NOW())",[old.depot_id,'RESERVE-'+old.depot_id,'2号仓',Number(old.total_capacity)-capacity]);
   }
   const fourth=original.find(d=>String(d.depot_id)==='4');
   // 不改变温湿度或天气数值；历史天气仍保留原地区编码，避免伪装成新城市实况。
   if(fourth){
    for(const table of ['t_grain_inventory','t_iot_data','t_alarm_event','t_warehouse'])await connection.query('UPDATE '+table+' SET depot_id=2 WHERE depot_id=4');
    await connection.query('DELETE FROM t_environment_threshold WHERE depot_id=4');
    await connection.query('UPDATE t_route SET start_depot_id=2 WHERE start_depot_id=4');
    await connection.query('UPDATE t_route SET end_depot_id=2 WHERE end_depot_id=4');
    await connection.query('DELETE FROM t_grain_depot WHERE depot_id=4');
    await connection.execute('UPDATE t_grain_depot SET total_capacity=total_capacity+? WHERE depot_id=2',[fourth.total_capacity]);
   }
   for(const site of CANONICAL_DEPOTS){
    const [found]=await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=?',[site.id]);
    if(!found.length){
     await connection.execute("INSERT INTO t_grain_depot(depot_id,depot_code,depot_name,depot_type,area_code,address,longitude,latitude,total_capacity,status,update_time,enterprise_id) VALUES(?,?,?,'企业自营',?,?,?,?,0,'正常',NOW(),1)",[site.id,site.code,site.name,site.area,site.name+'（课程示例点位）',site.lng,site.lat]);
     for(const n of [1,2])await connection.execute("INSERT INTO t_warehouse(depot_id,warehouse_code,warehouse_name,total_capacity,status,update_time) VALUES(?,?,?,0,'正常',NOW())",[site.id,'SITE-'+site.id+'-'+n,n+'号仓']);
    }
    await connection.execute("UPDATE t_grain_depot SET depot_code=?,depot_name=?,depot_type='企业自营',area_code=?,address=?,longitude=?,latitude=?,status='正常',enterprise_id=1,update_time=NOW() WHERE depot_id=?",[site.code,site.name,site.area,site.name+'（课程示例点位）',site.lng,site.lat,site.id]);
   }
   const [routes]=await connection.query('SELECT * FROM t_route');
   for(const route of routes){
    if(String(route.start_depot_id)===String(route.end_depot_id)){
     await connection.execute("INSERT IGNORE INTO t_foundation_archive(entity_type,legacy_id,payload,reason,created_at) VALUES('route',?,?,?,NOW())",[String(route.route_id),JSON.stringify(route),'迁移后两端同库，归档保留']);
     await connection.execute('DELETE FROM t_route WHERE route_id=?',[route.route_id]);continue;
    }
    const a=CANONICAL_DEPOTS.find(d=>String(d.id)===String(route.start_depot_id)),b=CANONICAL_DEPOTS.find(d=>String(d.id)===String(route.end_depot_id));
    await connection.execute('UPDATE t_route SET route_name=?,distance_km=NULL,remark=? WHERE route_id=?',[a.name+'—'+b.name,'示意联系；迁移后的实际道路距离待核实',route.route_id]);
   }
   await connection.query("INSERT IGNORE INTO t_user_dispatch_access(user_id,enabled) SELECT user_id,1 FROM t_user WHERE username='dispatcher' AND role='调度员'");
   await connection.query("INSERT IGNORE INTO t_user_depot_access(user_id,depot_id) SELECT user_id,1 FROM t_user WHERE role='粮库管理员'");
   if(await retained()!==retainedBefore)throw Error('迁移期间原库存数量、流水或粮情数值发生变化，数据事务已停止');
   await connection.execute('INSERT INTO t_foundation_migration VALUES(?,?,NOW())',[FOUNDATION_VERSION+'_data',checksum]);
   await connection.commit();
  }catch(e){await connection.rollback();throw e;}
  // DDL隐式提交：中断时结构可能部分保留，重跑会继续；不宣称DDL整体回滚。
  await finalize();
  await connection.execute('INSERT INTO t_foundation_migration VALUES(?,?,NOW())',[FOUNDATION_VERSION,checksum]);
  log('已完成多库多仓升级，原库存及流水编号保持不变。');
  return {applied:true,version:FOUNDATION_VERSION,backup:backupPath};
 }finally{await connection.execute('SELECT RELEASE_LOCK(?)',['grain-foundation:'+db]);}
}
