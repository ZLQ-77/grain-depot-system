import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {metadata,normalizeGpsType} from '../src/modules/gps/schema.js';
import {backupDatabase} from './migration-lib.js';
export const FLEET_VERSION='007_vehicle_depot';
const sql=readFileSync(new URL('../../database/migrations/007_vehicle_depot.sql',import.meta.url),'utf8');
const checksum=createHash('sha256').update(sql).digest('hex');
export async function verifyVehicleFleet(connection){
 const [rows]=await connection.execute("SELECT column_name,column_type,is_nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='t_vehicle_depot'");
 const expected={vehicle_id:['bigint','NO'],depot_id:['bigint','NO'],current_depot_id:['bigint','YES'],updated_by:['bigint','YES'],updated_at:['datetime','NO']};
 if(rows.length!==5)throw new Error('007车辆归属结构冲突');
 for(const [name,[type,nullable]]of Object.entries(expected)){const row=rows.find(r=>metadata(r,'column_name')===name);if(!row||normalizeGpsType(metadata(row,'column_type'))!==type||metadata(row,'is_nullable')!==nullable)throw new Error('007车辆归属字段冲突: '+name);}
 const [indexes]=await connection.query('SHOW INDEX FROM t_vehicle_depot');
 for(const [name,column,unique]of [['PRIMARY','vehicle_id',true],['idx_vehicle_home','depot_id',false],['idx_vehicle_current','current_depot_id',false]]){const rows=indexes.filter(r=>metadata(r,'Key_name')===name);if(rows.length!==1||metadata(rows[0],'Column_name')!==column||metadata(rows[0],'Sub_part')!=null||Number(metadata(rows[0],'Non_unique'))!==(unique?0:1))throw new Error('007车辆归属索引冲突: '+name);}
 const [keys]=await connection.execute("SELECT constraint_name,column_name,referenced_table_name,referenced_column_name FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name='t_vehicle_depot' AND referenced_table_name IS NOT NULL");
 for(const [name,column,table,target]of [['fk_vehicle_depot_vehicle','vehicle_id','t_vehicle','vehicle_id'],['fk_vehicle_depot_home','depot_id','t_grain_depot','depot_id'],['fk_vehicle_depot_current','current_depot_id','t_grain_depot','depot_id'],['fk_vehicle_depot_updater','updated_by','t_user','user_id']])if(!keys.some(r=>metadata(r,'constraint_name')===name&&metadata(r,'column_name')===column&&metadata(r,'referenced_table_name')===table&&metadata(r,'referenced_column_name')===target))throw new Error('007车辆归属外键冲突: '+name);
 const [[engine]]=await connection.query("SELECT engine FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='t_vehicle_depot'");if(String(metadata(engine,'engine')).toLowerCase()!=='innodb')throw new Error('007车辆归属表要求InnoDB');
}
export async function upgradeVehicleFleet(connection,{backup=true,log=console.log}={}){
 const [[db]]=await connection.query('SELECT DATABASE() AS db');if(!db.db)throw new Error('未选择数据库');
 const lock='grain-fleet:'+db.db.slice(0,50);const [[locked]]=await connection.execute('SELECT GET_LOCK(?,10) AS acquired',[lock]);if(Number(locked.acquired)!==1)throw new Error('车辆配置升级正在执行');
 try{
  const [done]=await connection.execute('SELECT checksum FROM t_foundation_migration WHERE version=?',[FLEET_VERSION]);
  if(done.length){if(done[0].checksum!==checksum)throw new Error('007已执行的迁移文件发生改动');await verifyVehicleFleet(connection);return {applied:false};}
  const saved=backup?await backupDatabase(connection,db.db):null;
  await connection.query(sql);await verifyVehicleFleet(connection);
  await connection.execute('INSERT INTO t_foundation_migration(version,checksum,applied_at) VALUES(?,?,NOW())',[FLEET_VERSION,checksum]);
  log('007车辆归属及驻库结构已就绪'+(saved?'；备份：'+saved:''));return {applied:true,backup:saved};
 }finally{await connection.execute('SELECT RELEASE_LOCK(?)',[lock]);}
}
// 显式配置课程演示车辆，保留原车辆、定位和业务单据，不伪造真实车牌/电话/GPS。
export async function seedDepotVehicles(connection,{log=console.log,perCapacity=15}={}){
 if(!Number.isInteger(perCapacity)||perCapacity<1||perCapacity>25)throw new Error("每档车型数量应为1至25辆");
 await verifyVehicleFleet(connection);let added=0;
 await connection.beginTransaction();
 try{
  for(const [depotId,prefix,city]of [[1,'鄂A','武汉'],[2,'鄂E','宜昌'],[3,'鄂F','襄阳']]){
   const [[depot]]=await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=? FOR UPDATE',[depotId]);if(!depot)throw new Error('缺少粮库：'+city);
   for(let slot=1;slot<=perCapacity*2;slot++){
    const capacity=slot%2?30:40;
    const plate=prefix+'·演示'+String(slot).padStart(2,'0');
    const [[existing]]=await connection.execute('SELECT vehicle_id FROM t_vehicle WHERE plate_no=?',[plate]);
    if(existing){const [[home]]=await connection.execute('SELECT depot_id FROM t_vehicle_depot WHERE vehicle_id=?',[existing.vehicle_id]);if(!home||String(home.depot_id)!==String(depotId))throw new Error('演示车牌已被其他资料占用，请负责人核对：'+plate);continue;}
    const [row]=await connection.execute("INSERT INTO t_vehicle(plate_no,vehicle_type,capacity,driver_name,driver_phone,status) VALUES(?,?,?,?,'','空闲')",[plate,'散粮运输车（演示）',capacity,city+'演示驾驶员'+slot]);
    await connection.execute('INSERT INTO t_vehicle_depot(vehicle_id,depot_id,current_depot_id,updated_at) VALUES(?,?,?,NOW())',[row.insertId,depotId,depotId]);added++;
   }
  }
  await connection.commit();log('三库演示车辆配置完成，新增'+added+'辆（每库30吨、40吨各'+perCapacity+'辆）');return {added};
 }catch(error){await connection.rollback();throw error;}
}
