import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes,createHash} from 'node:crypto';
import {config} from '../src/config.js';
import {hashPassword} from '../src/shared/password.js';
import {createRepository} from '../src/data/repository.js';
import {createApp} from '../src/app.js';
import {migrateDatabase} from '../scripts/migration-lib.js';
import {upgradeFoundation} from '../scripts/foundation-lib.js';
import {upgradeOperations} from '../scripts/operations-lib.js';

test('1号：三点位多仓迁移、旧库存保留、权限隔离、仓房容量与备份还原',async()=>{
 const {database,connectionLimit,...options}=config.db;
 const db=await mysql.createConnection({...options,multipleStatements:true});
 const name='grain_foundation_'+Date.now()+'_'+randomBytes(4).toString('hex');
 const folder=await mkdtemp(join(tmpdir(),'grain-foundation-'));
 let repo,server;
 try{
  await db.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4');await db.changeUser({database:name});
  await db.query(await readFile(new URL('../../database/schema.sql',import.meta.url),'utf8'));
  await db.query(await readFile(new URL('../../database/seed.sql',import.meta.url),'utf8'));
  await migrateDatabase(db,{backup:false,log:()=>{}});
  for(const [username,role]of [['admin','系统管理员'],['keeper','粮库管理员'],['dispatcher','调度员']])
   await db.execute("INSERT INTO t_user(username,password,real_name,role,status,create_time) VALUES(?,?,?,?,'正常',NOW())",[username,hashPassword('TestPass123!'),username,role]);
  // 第四旧点同品种库存不能并入另一个库存记录而丢失ID。
  await db.query("INSERT INTO t_grain_inventory(depot_id,material_id,stock_quantity,available_quantity,storage_capacity,update_time) VALUES(4,1,35,30,35,NOW())");
  const [before]=await db.query('SELECT inventory_id,stock_quantity,available_quantity FROM t_grain_inventory ORDER BY inventory_id');
  const migration=await upgradeFoundation(db,{backup:false,log:()=>{}});assert.equal(migration.applied,true);
  assert.equal((await upgradeFoundation(db,{backup:false,log:()=>{}})).applied,false);
  await upgradeOperations(db,{log:()=>{}});
  const [after]=await db.query('SELECT inventory_id,stock_quantity,available_quantity FROM t_grain_inventory ORDER BY inventory_id');assert.deepEqual(after,before);
  const [depots]=await db.query('SELECT depot_name,area_code FROM t_grain_depot ORDER BY depot_id');
  assert.deepEqual(depots.map(d=>d.depot_name),['武汉粮库','宜昌粮库','襄阳粮库']);
  assert.deepEqual(depots.map(d=>d.area_code),['420100','420500','420600']);
  const [[whCount]]=await db.query('SELECT COUNT(*) AS total FROM t_warehouse');assert.ok(Number(whCount.total)>=6);
  config.db.database=name;repo=createRepository('mysql');server=createApp(repo,{backupDirectory:folder}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port+'/api';
  const login=async username=>{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'TestPass123!'})});assert.equal(r.status,200);return(await r.json()).data.token;};
  const tokens={admin:await login('admin'),keeper:await login('keeper'),dispatcher:await login('dispatcher')};
  const call=async(who,method,path,body)=>{const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+tokens[who],'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,...await r.json()};};
  assert.equal((await call('admin','GET','/system/foundation')).data.depots.length,3);
  const own=(await call('keeper','GET','/depots')).data.items;assert.equal(own.length,1);assert.equal(own[0].depot_id,'1');
  assert.equal((await call('keeper','GET','/inventories')).data.items.every(i=>i.depot_id==='1'),true);
  assert.equal((await call('keeper','GET','/stock-flows?depot_id=2')).status,403);
  assert.equal((await call('keeper','POST','/stock-flows',{inventory_id:'3',flow_type:'out',quantity:'1',operation_time:new Date().toISOString(),request_id:'scope-denied-001'})).status,403);
  for(const who of ['keeper','dispatcher'])assert.equal((await call(who,'GET','/system/backups')).status,403);
  const warehouses=(await call('admin','GET','/warehouses?depot_id=1')).data.items;
  const reserve=warehouses.find(w=>w.warehouse_code==='RESERVE-1');
  const inventory=await call('admin','POST','/inventories',{depot_id:'1',warehouse_id:reserve.warehouse_id,material_id:'1'});assert.equal(inventory.status,200);assert.equal(inventory.data.warehouse_id,reserve.warehouse_id);
  assert.equal((await call('admin','PUT','/warehouses/'+reserve.warehouse_id,{warehouse_code:reserve.warehouse_code,warehouse_name:'2号仓',total_capacity:'999999'})).status,409);
  assert.equal((await call('admin','POST','/depots',{depot_code:'EXTRA',depot_name:'额外点位',area_code:'420100',longitude:114,latitude:30,total_capacity:'1'})).status,409);
  assert.equal((await call('keeper','POST','/stock-flows',{inventory_id:'1',flow_type:'in',quantity:'3000',operation_time:new Date().toISOString(),request_id:'warehouse-over-001'})).status,409);
  const assignment=await call('admin','PUT','/users/2/depot-access',{depot_id:'2'});assert.equal(assignment.status,200);
  assert.equal((await call('keeper','GET','/depots')).data.items[0].depot_id,'2');
  assert.equal((await call('dispatcher','POST','/transfers',{source_inventory_id:'1',target_warehouse_id:reserve.warehouse_id,quantity:'1',request_id:'transfer-test-001'})).status,200);
  const registration=await fetch(base+'/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'new_dispatch',real_name:'新注册',password:'TestPass123!',confirm_password:'TestPass123!'})});assert.equal(registration.status,200);
  const pendingNew=await repo.findUser('new_dispatch');assert.equal(pendingNew.status,'待审核');assert.equal((await call('admin','PUT','/users/'+pendingNew.user_id,{status:'正常'})).status,200);
  tokens.new=await login('new_dispatch');const request={source_inventory_id:'1',target_warehouse_id:reserve.warehouse_id,quantity:'1',request_id:'new-transfer-001'};
  assert.equal((await call('new','POST','/transfers',request)).status,403);
  const newUser=await repo.findUser('new_dispatch');assert.equal((await call('admin','PUT','/users/'+newUser.user_id+'/dispatch-access',{enabled:true})).status,200);
  assert.equal((await call('new','POST','/transfers',request)).status,200);
  const saved=await call('admin','POST','/system/backups');assert.equal(saved.status,200);
  const id=saved.data.backup_id;assert.ok(saved.data.sha256);assert.equal((await call('admin','GET','/system/backups')).data.items.length,1);
  const download=await fetch(base+'/system/backups/'+id+'/download',{headers:{Authorization:'Bearer '+tokens.admin}});assert.equal(download.status,200);assert.match(download.headers.get('content-disposition'),/attachment/);assert.equal((await download.json()).format,'grain-shield-backup-v1');
  const beforeRestore=(await db.query('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=1'))[0][0].stock_quantity;
  await db.query('UPDATE t_grain_inventory SET stock_quantity=stock_quantity+1 WHERE inventory_id=1');
  assert.equal((await call('admin','POST','/system/backups/'+id+'/restore',{password:'wrong',confirm_database:name})).status,403);
  const restored=await call('admin','POST','/system/backups/'+id+'/restore',{password:'TestPass123!',confirm_database:name});assert.equal(restored.status,200);assert.ok(restored.data.before_restore_id);
  assert.equal((await db.query('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=1'))[0][0].stock_quantity,beforeRestore);
  assert.equal((await call('admin','GET','/auth/me')).status,401);
  tokens.admin=await login('admin');
  // 损坏文件必须在任何写操作前被拦截。
  const file=join(folder,'snapshot-'+id+'.json');const originalText=await readFile(file,'utf8');const bundle=JSON.parse(originalText);bundle.payload.reason='tampered';await writeFile(file,JSON.stringify(bundle));
  assert.equal((await call('admin','POST','/system/backups/'+id+'/restore',{password:'TestPass123!',confirm_database:name})).status,422);
  const invalid=JSON.parse(originalText);invalid.payload.tables.find(t=>t.name==='t_warehouse').rows[0].depot_id='999999';invalid.sha256=createHash('sha256').update(JSON.stringify(invalid.payload)).digest('hex');await writeFile(file,JSON.stringify(invalid));
  assert.equal((await call('admin','POST','/system/backups/'+id+'/restore',{password:'TestPass123!',confirm_database:name})).status,500);
  assert.equal((await db.query('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=1'))[0][0].stock_quantity,beforeRestore);
  assert.equal((await call('admin','GET','/system/operations')).status,200);
 }finally{
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}if(repo)await repo.close();config.db.database=database;
  if(/^grain_foundation_[0-9]+_[a-f0-9]{8}$/.test(name))await db.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await db.end();
  // 仅清理mkdtemp返回的专用测试目录。
  if(folder.startsWith(join(tmpdir(),'grain-foundation-')))await rm(folder,{recursive:true,force:true});
 }
});
