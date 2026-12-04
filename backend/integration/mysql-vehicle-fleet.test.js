import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import {readFile} from 'node:fs/promises';import {randomBytes} from 'node:crypto';
import {config} from '../src/config.js';import {createRepository} from '../src/data/repository.js';import {createApp} from '../src/app.js';import {hashPassword} from '../src/shared/password.js';
import {migrateDatabase} from '../scripts/migration-lib.js';import {upgradeFoundation} from '../scripts/foundation-lib.js';import {upgradeOperations} from '../scripts/operations-lib.js';import {upgradeGps} from '../scripts/gps-upgrade.js';import {upgradeVehicleFleet,seedDepotVehicles} from '../scripts/vehicle-fleet-upgrade.js';

test('三库车队：幂等配置、按库权限、超载占用拦截、发运驻库与收货返程',async()=>{
 const {database,connectionLimit,...options}=config.db;const db=await mysql.createConnection({...options,multipleStatements:true});const name='grain_fleet_'+Date.now()+'_'+randomBytes(3).toString('hex');let repository,server;
 try{
  await db.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4');await db.changeUser({database:name});
  for(const file of ['schema','seed'])await db.query(await readFile(new URL('../../database/'+file+'.sql',import.meta.url),'utf8'));
  const migration={backup:false,log:()=>{}};await migrateDatabase(db,migration);await upgradeFoundation(db,migration);await upgradeOperations(db,migration);await upgradeGps(db,migration);
  const [legacy]=await db.query('SELECT * FROM t_vehicle ORDER BY vehicle_id');
  assert.equal((await upgradeVehicleFleet(db,migration)).applied,true);assert.equal((await upgradeVehicleFleet(db,migration)).applied,false);
  assert.equal((await seedDepotVehicles(db,{log:()=>{},perCapacity:1})).added,6);assert.equal((await seedDepotVehicles(db,{log:()=>{},perCapacity:1})).added,0);
  assert.deepEqual((await db.query('SELECT * FROM t_vehicle WHERE vehicle_id IN (1,2) ORDER BY vehicle_id'))[0],legacy);
  for(const [id,user,role]of [[11,'admin','企业管理员'],[12,'keeper','粮库管理员'],[13,'target','粮库管理员'],[14,'dispatcher','调度员']])await db.execute("INSERT INTO t_user(user_id,username,password,real_name,role,status,create_time) VALUES(?,?,?,?,?,'正常',NOW())",[id,user,hashPassword('TestPass123!'),user,role]);
  await db.query('INSERT INTO t_user_depot_access(user_id,depot_id) VALUES(12,1),(13,2)');await db.query('INSERT INTO t_user_dispatch_access(user_id,enabled) VALUES(14,1)');
  config.db.database=name;repository=createRepository('mysql');server=createApp(repository).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';const tokens={};
  for(const user of ['admin','keeper','target','dispatcher']){const r=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:user,password:'TestPass123!'})});assert.equal(r.status,200);tokens[user]=(await r.json()).data.token;}
  const call=async(method,url,body,user='admin',expected=200)=>{const r=await fetch(base+url,{method,headers:{Authorization:'Bearer '+tokens[user],'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await r.json();assert.equal(r.status,expected,method+' '+url+' '+JSON.stringify(data));return data.data;};
  const fleet=(await call('GET','/vehicles?available_only=1&page_size=100')).items;assert.equal(fleet.length,6);
  for(const id of ['1','2','3'])assert.deepEqual(fleet.filter(v=>v.depot_id===id).map(v=>Number(v.capacity)).sort((a,b)=>a-b),[30,40]);
  assert.equal((await call('GET','/vehicles?current_depot_id=1&min_capacity=500')).total,0);
  const wuhan=fleet.find(v=>v.current_depot_id==='1'&&v.capacity===30),yichang=fleet.find(v=>v.current_depot_id==='2');
  assert.equal((await call('GET','/vehicles',undefined,'keeper')).items.every(v=>v.depot_id==='1'),true);
  await call('GET','/vehicles/'+yichang.vehicle_id,undefined,'keeper',404);
  const body={plate_no:'测试新增',capacity:'20',depot_id:'1',current_depot_id:'1',status:'空闲'};
  const created=await call('POST','/vehicles',body);assert.equal(created.depot_id,'1');
  await call('POST','/vehicles',{...body,plate_no:'越权新增',depot_id:'2',current_depot_id:'2'},'keeper',403);
  await call('PUT','/vehicles/'+yichang.vehicle_id,{...body,plate_no:yichang.plate_no},'keeper',403);
  await call('DELETE','/vehicles/'+created.vehicle_id);
  const [[targetWarehouse]]=await db.query('SELECT warehouse_id FROM t_warehouse WHERE depot_id=2 LIMIT 1');
  const transfer=await call('POST','/transfers',{source_inventory_id:'1',target_warehouse_id:String(targetWarehouse.warehouse_id),quantity:'10',request_id:'fleet-tr-001'},'dispatcher');
  const oversized=await call('POST','/transfers',{source_inventory_id:'1',target_warehouse_id:String(targetWarehouse.warehouse_id),quantity:'500',request_id:'fleet-tr-500'},'dispatcher');
  await call('POST','/transport-tasks',{transfer_id:oversized.transfer_id,vehicle_id:wuhan.vehicle_id,route_id:'1',request_id:'fleet-task-500'},'dispatcher',409);
  await call('POST','/transport-tasks',{transfer_id:transfer.transfer_id,vehicle_id:yichang.vehicle_id,route_id:'1',request_id:'fleet-task-wrong'},'dispatcher',409);
  const task=await call('POST','/transport-tasks',{transfer_id:transfer.transfer_id,vehicle_id:wuhan.vehicle_id,route_id:'1',request_id:'fleet-task-good'},'dispatcher');assert.ok(task.task_id);
  assert.equal((await call('GET','/vehicles?available_only=1&current_depot_id=1')).items.some(v=>v.vehicle_id===wuhan.vehicle_id),false);
  await call('PUT','/vehicles/'+wuhan.vehicle_id,{...body,plate_no:wuhan.plate_no,capacity:'30'},'admin',409);
  await call('POST','/transport-tasks',{transfer_id:oversized.transfer_id,vehicle_id:wuhan.vehicle_id,route_id:'1',request_id:'fleet-task-busy'},'dispatcher',409);
  await call('POST','/transfers/'+transfer.transfer_id+'/dispatch',undefined,'dispatcher');
  const moving=await call('GET','/vehicles/'+wuhan.vehicle_id);assert.equal(moving.current_depot_id,null);assert.equal(moving.status,'运输中');assert.equal(moving.depot_id,'1');
  const receipt=await call('POST','/transfers/'+transfer.transfer_id+'/receive',undefined,'target');
  const arrived=await call('GET','/vehicles/'+wuhan.vehicle_id);assert.equal(arrived.current_depot_id,'2');assert.equal(arrived.depot_id,'1');assert.equal(arrived.available_for_assignment,true);
  assert.equal((await call('GET','/vehicles?current_depot_id=2&available_only=1')).items.some(v=>v.vehicle_id===wuhan.vehicle_id),true);
  const [[source]]=await db.query('SELECT warehouse_id FROM t_grain_inventory WHERE inventory_id=1');
  const back=await call('POST','/transfers',{source_inventory_id:receipt.target_inventory_id,target_warehouse_id:String(source.warehouse_id),quantity:'1',request_id:'fleet-return-001'},'dispatcher');
  await call('POST','/transport-tasks',{transfer_id:back.transfer_id,vehicle_id:wuhan.vehicle_id,route_id:'1',request_id:'fleet-return-task'},'dispatcher');
  await call('POST','/transfers/'+back.transfer_id+'/cancel',{reason:'独立验收取消返程草稿'},'dispatcher');
  const cancelled=await call('GET','/vehicles/'+wuhan.vehicle_id);assert.equal(cancelled.current_depot_id,'2');assert.equal(cancelled.available_for_assignment,true);
  await call('DELETE','/vehicles/'+wuhan.vehicle_id,undefined,'admin',409);assert.equal((await call('GET','/vehicles/'+wuhan.vehicle_id)).depot_id,'1');
 }finally{config.db.database=database;if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await repository?.close();if(/^grain_fleet_[0-9]+_[a-f0-9]{6}$/.test(name))await db.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await db.end();}
});
