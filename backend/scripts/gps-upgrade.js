import {GPS_SCHEMA,GPS_SQL,GPS_CHECKSUM,metadata,verifyGpsStructure} from '../src/modules/gps/schema.js';
import {backupDatabase} from './migration-lib.js';
export async function upgradeGps(connection,{backup=true,log=console.log}={}){
 const [[db]]=await connection.query('SELECT DATABASE() AS db');
 if(!db.db)throw new Error('未选择数据库');
 const lockName='grain-gps:'+db.db.slice(0,50);
 const [[lock]]=await connection.execute('SELECT GET_LOCK(?,10) AS acquired',[lockName]);
 if(Number(lock.acquired)!==1)throw new Error('其他进程正在进行006定位升级');
 try{
  const prerequisites=['t_foundation_migration','t_transfer','t_vehicle','t_route','t_vehicle_location'];
  for(const name of prerequisites){const [rows]=await connection.execute('SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',[name]);if(!rows.length)throw new Error('请先完成基础迁移，缺少 '+name);}
  const [done]=await connection.execute('SELECT checksum FROM t_foundation_migration WHERE version=?',[GPS_SCHEMA.version]);
  if(done.length){if(done[0].checksum!==GPS_CHECKSUM)throw new Error('006已执行的迁移文件或结构清单发生改动');await verifyGpsStructure(connection);log('006车辆定位基础结构已是最新版本');return {applied:false};}
  const backupPath=backup?await backupDatabase(connection,db.db):null;
  const statements=GPS_SQL.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
  for(const statement of statements){
   const column=statement.match(/^ALTER TABLE t_vehicle_location ADD COLUMN \x60([^\x60]+)\x60/i);
   const index=statement.match(/^ALTER TABLE t_vehicle_location ADD (?:UNIQUE )?KEY \x60([^\x60]+)\x60/i);
   const fk=statement.match(/^ALTER TABLE t_vehicle_location ADD CONSTRAINT \x60([^\x60]+)\x60/i);
   if(column){const [rows]=await connection.execute('SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name=?',['t_vehicle_location',column[1]]);if(rows.length)continue;}
   if(index){const [rows]=await connection.query('SHOW INDEX FROM t_vehicle_location');if(rows.some(row=>metadata(row,'Key_name')===index[1]))continue;}
   if(fk){const [rows]=await connection.execute('SELECT 1 FROM information_schema.table_constraints WHERE table_schema=DATABASE() AND table_name=? AND constraint_name=?',['t_vehicle_location',fk[1]]);if(rows.length)continue;}
   await connection.query(statement);
  }
  await verifyGpsStructure(connection);
  await connection.execute('INSERT INTO t_foundation_migration(version,checksum,applied_at) VALUES(?,?,NOW())',[GPS_SCHEMA.version,GPS_CHECKSUM]);
  log('006车辆定位基础结构升级完成'+(backupPath?'；升级前备份：'+backupPath:''));
  return {applied:true,backup:backupPath};
 }finally{await connection.execute('SELECT RELEASE_LOCK(?)',[lockName]);}
}
