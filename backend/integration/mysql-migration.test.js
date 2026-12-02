import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import {readFile,unlink} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {config} from '../src/config.js';
import {migrateDatabase,fingerprint,verifyStructure} from '../scripts/migration-lib.js';
test('真实MySQL迁移：原九表不变、重复执行、唯一键、外键、结构冲突及备份恢复',async()=>{
 const {database,connectionLimit,...options}=config.db;
 const connection=await mysql.createConnection({...options,multipleStatements:true});
 const suffix=Date.now()+'_'+randomBytes(4).toString('hex');
 const databases=['grain_test_'+suffix,'grain_restore_'+suffix];
 let backup;
 try{
   for(const name of databases) await connection.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4');
   await connection.changeUser({database:databases[0]});
   await connection.query(await readFile(new URL('../../database/schema.sql',import.meta.url),'utf8'));
   await connection.query(await readFile(new URL('../../database/seed.sql',import.meta.url),'utf8'));
   await connection.query("INSERT INTO t_user(user_id,username,password,real_name,role,status,create_time) VALUES(1,'test_admin','test-only-hash','测试','系统管理员','正常',NOW())");
   const before=await fingerprint(connection);
   const first=await migrateDatabase(connection,{log:()=>{}});
   backup=first.backup;
   assert.equal(first.applied.length,2);
   assert.deepEqual(await fingerprint(connection),before);
   const [[tableCount]]=await connection.execute('SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema=?',[databases[0]]);
   assert.equal(Number(tableCount.total),17);
   const repeated=await migrateDatabase(connection,{log:()=>{}});
   assert.deepEqual(repeated.applied,[]);
   assert.equal(repeated.backup,null);
   const insertAlarm="INSERT INTO t_alarm_event(kind,depot_id,inventory_id,trigger_value,latest_value,lower_limit_snapshot,status,triggered_at,last_seen_at,last_sample_time,active_key) VALUES('stock',1,1,10,10,20,'active',NOW(),NOW(),NOW(),'stock:1')";
   await connection.query(insertAlarm);
   await assert.rejects(connection.query(insertAlarm),{code:'ER_DUP_ENTRY'});
   await connection.query("UPDATE t_alarm_event SET status='recovered',recovered_at=NOW(),active_key=NULL WHERE active_key='stock:1'");
   await connection.query(insertAlarm);
   await assert.rejects(connection.query("INSERT INTO t_inventory_threshold(inventory_id,min_quantity,updated_by,update_time) VALUES(99999,0,1,NOW())"),{code:'ER_NO_REFERENCED_ROW_2'});
   await connection.query("INSERT INTO t_inventory_threshold(inventory_id,min_quantity,updated_by,update_time) VALUES(1,100,1,NOW())");
   await assert.rejects(connection.query("INSERT INTO t_inventory_threshold(inventory_id,min_quantity,updated_by,update_time) VALUES(1,200,1,NOW())"),{code:'ER_DUP_ENTRY'});
   await connection.query("INSERT INTO t_stock_flow(inventory_id,flow_type,quantity,before_stock,after_stock,before_available,after_available,operation_time,operator_user_id,request_id,created_at) VALUES(1,'in',1,8000,8001,7600,7601,NOW(),1,'test-request-1',NOW())");
   await assert.rejects(connection.query("INSERT INTO t_stock_flow(inventory_id,flow_type,quantity,before_stock,after_stock,before_available,after_available,operation_time,operator_user_id,request_id,created_at) VALUES(1,'in',1,8000,8001,7600,7601,NOW(),1,'test-request-1',NOW())"),{code:'ER_DUP_ENTRY'});
   await connection.query('ALTER TABLE t_environment_threshold MODIFY humidity_max DECIMAL(6,2) NOT NULL');
   await assert.rejects(migrateDatabase(connection,{log:()=>{}}),/迁移结构冲突/);
   // 恢复到本测试新建的另一空库，验证备份可用；不覆盖任何已有库。
   await connection.changeUser({database:databases[1]});
   await connection.query(await readFile(backup,'utf8'));
   assert.deepEqual(await fingerprint(connection),before);
 }finally{
   for(const name of databases){
     if(!/^grain_(test|restore)_\d+_[a-f0-9]{8}$/.test(name)) throw new Error('拒绝清理非测试数据库');
     await connection.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));
   }
   await connection.end();
   if(backup) await unlink(backup);
 }
});
