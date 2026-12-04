import {startSimulation} from '../src/modules/gps/service.js';
import {readGpsConfig} from '../src/modules/gps/config.js';
import {upgradeTransportFleet,verifyTransportFleet} from '../scripts/transport-fleet-upgrade.js';
import {verifyGpsStructure} from '../src/modules/gps/schema.js';
import {lockTask} from '../src/modules/transport/service.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import {readFile} from 'node:fs/promises';import {randomBytes} from 'node:crypto';
import {config} from '../src/config.js';import {createRepository} from '../src/data/repository.js';import {createApp} from '../src/app.js';import {hashPassword} from '../src/shared/password.js';
import {migrateDatabase} from '../scripts/migration-lib.js';import {upgradeFoundation} from '../scripts/foundation-lib.js';import {upgradeOperations} from '../scripts/operations-lib.js';import {upgradeGps} from '../scripts/gps-upgrade.js';import {upgradeVehicleFleet,seedDepotVehicles} from '../scripts/vehicle-fleet-upgrade.js';

test('多车配载：500吨13车、并发幂等、回滚、GPS载量、整单发运收货与取消',async()=>{
 const {database,connectionLimit,...options}=config.db;const db=await mysql.createConnection({...options,multipleStatements:true});const name='grain_multi_'+Date.now()+'_'+randomBytes(3).toString('hex');let repository,server;
 try{
  await db.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4');await db.changeUser({database:name});
  for(const file of ['schema','seed'])await db.query(await readFile(new URL('../../database/'+file+'.sql',import.meta.url),'utf8'));
  const migration={backup:false,log:()=>{}};await migrateDatabase(db,migration);await upgradeFoundation(db,migration);await upgradeOperations(db,migration);await upgradeGps(db,migration);
  const [legacy]=await db.query('SELECT * FROM t_vehicle ORDER BY vehicle_id');
  assert.equal((await upgradeVehicleFleet(db,migration)).applied,true);assert.equal((await upgradeVehicleFleet(db,migration)).applied,false);
  assert.equal((await seedDepotVehicles(db,{log:()=>{}})).added,90);assert.equal((await seedDepotVehicles(db,{log:()=>{},perCapacity:1})).added,0);
  assert.deepEqual((await db.query('SELECT * FROM t_vehicle WHERE vehicle_id IN (1,2) ORDER BY vehicle_id'))[0],legacy);
  for(const [id,user,role]of [[11,'admin','企业管理员'],[12,'keeper','粮库管理员'],[13,'target','粮库管理员'],[14,'dispatcher','调度员']])await db.execute("INSERT INTO t_user(user_id,username,password,real_name,role,status,create_time) VALUES(?,?,?,?,?,'正常',NOW())",[id,user,hashPassword('TestPass123!'),user,role]);
  await db.query('INSERT INTO t_user_depot_access(user_id,depot_id) VALUES(12,1),(13,2)');await db.query('INSERT INTO t_user_dispatch_access(user_id,enabled) VALUES(14,1)');
  config.db.database=name;repository=createRepository('mysql');server=createApp(repository).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';const tokens={};
  for(const user of ['admin','keeper','target','dispatcher']){const r=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:user,password:'TestPass123!'})});assert.equal(r.status,200);tokens[user]=(await r.json()).data.token;}
  const call=async(method,url,body,user='admin',expected=200)=>{const r=await fetch(base+url,{method,headers:{Authorization:'Bearer '+tokens[user],'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await r.json();assert.equal(r.status,expected,method+' '+url+' '+JSON.stringify(data));return data.data;};

  const stock=async()=>Number((await db.query('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=1'))[0][0].stock_quantity);
  const initial=await stock();
  const [[wh]]=await db.query("SELECT warehouse_id FROM t_warehouse WHERE warehouse_code='RESERVE-2'");
  const transfer=async(id,amount='500')=>call('POST','/transfers',{source_inventory_id:'1',target_warehouse_id:String(wh.warehouse_id),quantity:amount,request_id:id},'dispatcher');
  // Historical single-car tasks and IDs survive 008.
  const legacyTransfer=await transfer('multi-legacy-001','10');
  const [[v]]=await db.query("SELECT v.vehicle_id FROM t_vehicle v JOIN t_vehicle_depot d ON d.vehicle_id=v.vehicle_id WHERE d.current_depot_id=1 AND v.capacity=40 LIMIT 1");
  const oldTask=await call('POST','/transport-tasks',{transfer_id:legacyTransfer.transfer_id,vehicle_id:String(v.vehicle_id),route_id:'1',request_id:'multi-legacy-task'},'dispatcher');
  assert.equal((await upgradeTransportFleet(db,migration)).applied,true);assert.equal((await upgradeTransportFleet(db,migration)).applied,false);await verifyGpsStructure(db);await verifyTransportFleet(db);
  const oldView=await call('GET','/transport-tasks/'+oldTask.task_id);assert.equal(Number(oldView.quantity),10);assert.ok(oldView.plan_id);
  await call('POST','/transfers/'+legacyTransfer.transfer_id+'/cancel',{reason:'释放历史验证车辆'},'dispatcher');
  const main=await transfer('multi-500-order');
  const body={transfer_id:main.transfer_id,route_id:'1',request_id:'multi-500-plan',groups:[{vehicle_type:'散粮运输车（演示）',capacity:'40',count:13}]};
  await call('POST','/transport-plans',body,'keeper',403);
  await call('POST','/transport-plans',{...body,groups:[{...body.groups[0],count:'13'}]},'dispatcher',400);
  await call('POST','/transport-plans',{...body,groups:[{...body.groups[0],bogus:1}]},'dispatcher',400);
  await call('POST','/transport-plans',{...body,groups:[{...body.groups[0],count:12}]},'dispatcher',409);
  await call('POST','/transport-plans',{...body,groups:[{...body.groups[0],count:16}]},'dispatcher',409);
  assert.equal((await call('GET','/transport-tasks?transfer_id='+main.transfer_id)).total,0);assert.equal(await stock(),initial);
  if(process.env.FLEET_PLAYWRIGHT_MODULE){const {verifyFleetBrowser}=await import('./fleet-browser.mjs');await verifyFleetBrowser(base.slice(0,-4),tokens.dispatcher,{transferId:main.transfer_id});}
  const results=await Promise.all([call('POST','/transport-plans',body,'dispatcher'),call('POST','/transport-plans',body,'dispatcher')]);
  assert.equal(results[0].plan_id,results[1].plan_id);assert.equal(results.filter(p=>p.replayed).length,1);
  if(process.env.FLEET_PLAYWRIGHT_MODULE){const {verifyFleetBrowser}=await import('./fleet-browser.mjs');await verifyFleetBrowser(base.slice(0,-4),tokens.dispatcher,{stage:'assigned',transferId:main.transfer_id});}
  const plan=results[0];assert.equal(plan.vehicle_count,13);assert.equal(plan.total_capacity,520);assert.equal(Number(plan.quantity),500);
  assert.equal(new Set(plan.tasks.map(t=>t.vehicle_id)).size,13);assert.equal(Math.round(plan.tasks.reduce((n,t)=>n+Number(t.quantity),0)*100),50000);
  assert.ok(plan.tasks.every(t=>Number(t.quantity)>0&&Number(t.quantity)<=Number(t.capacity)&&Number(t.transfer_quantity)===500));
  assert.equal((await call('GET','/vehicles?available_only=1&current_depot_id=1&page_size=100')).items.filter(v=>v.capacity===40).length,2);
  await call('POST','/transport-plans',{...body,groups:[{...body.groups[0],count:14}]},'dispatcher',409);
  const second=await transfer('multi-conflict-order');
  await call('POST','/transport-plans',{...body,transfer_id:second.transfer_id,request_id:'multi-conflict-plan'},'dispatcher',409);
  await db.query("UPDATE t_route SET route_status='临时封闭' WHERE route_id=1");
  await call('POST','/transfers/'+main.transfer_id+'/dispatch',undefined,'dispatcher',409);assert.equal(await stock(),initial);
  await db.query("UPDATE t_route SET route_status='正常' WHERE route_id=1");
  // A failed stock-flow write rolls back all 13 vehicle/task changes.
  await db.query("CREATE TRIGGER fail_multi_flow BEFORE INSERT ON t_stock_flow FOR EACH ROW INSERT INTO deliberately_missing_fleet_test_table(id) VALUES(1)");
  await call('POST','/transfers/'+main.transfer_id+'/dispatch',undefined,'dispatcher',500);assert.equal(await stock(),initial);
  assert.ok((await call('GET','/transport-tasks?transfer_id='+main.transfer_id)).items.every(t=>t.status==='assigned'));
  await db.query('DROP TRIGGER fail_multi_flow');
  const dispatched=await Promise.all([fetch(base+'/transfers/'+main.transfer_id+'/dispatch',{method:'POST',headers:{Authorization:'Bearer '+tokens.dispatcher}}),fetch(base+'/transfers/'+main.transfer_id+'/dispatch',{method:'POST',headers:{Authorization:'Bearer '+tokens.dispatcher}})]);
  assert.deepEqual(dispatched.map(r=>r.status).sort(),[200,409]);for(const r of dispatched)await r.text();
  assert.equal(await stock(),initial-500);assert.ok((await call('GET','/transport-tasks?transfer_id='+main.transfer_id)).items.every(t=>t.status==='in_transit'));
  assert.equal(Number((await call('GET','/transfers?status=in_transit')).summary.in_transit_quantity),500);
  const locked=await lockTask(db,plan.tasks[0].task_id);assert.equal(Number(locked.transfer.quantity),Number(plan.tasks[0].quantity));assert.equal(Number(locked.transfer.transfer_quantity),500);
  const simulated=await startSimulation(repository,{user_id:'14',role:'调度员'},{task_id:plan.tasks[0].task_id,request_id:'multi-gps-child-001'},readGpsConfig({GPS_SIMULATION_ENABLED:'true'}),async(from,to)=>({coordinates:[from,to],distance_m:300000,duration_sec:18000,source:'ISOLATED_TEST',planned_at:new Date().toISOString()}));
  assert.ok(simulated.simulation.simulation_id);assert.equal((await call('GET','/gps/locations?task_id='+plan.tasks[0].task_id)).total,1);
  await call('POST','/transfers/'+main.transfer_id+'/receive',undefined,'keeper',403);
  const received=await call('POST','/transfers/'+main.transfer_id+'/receive',undefined,'target');
  assert.equal(Number(received.transfer.quantity),500);assert.equal(Number((await db.execute('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=?',[received.target_inventory_id]))[0][0].stock_quantity),500);
  const tasks=(await call('GET','/transport-tasks?transfer_id='+main.transfer_id)).items;assert.equal(tasks.length,13);assert.ok(tasks.every(t=>t.status==='closed'));
  const arrived=(await call('GET','/vehicles?current_depot_id=2&available_only=1&page_size=100')).items;assert.ok(plan.tasks.every(t=>arrived.some(v=>v.vehicle_id===t.vehicle_id)));
  await call('POST','/transfers/'+main.transfer_id+'/receive',undefined,'target',409);
  // Mixed 30/40-ton fleet and cancellation release all trucks without stock changes.
  const mixed=await transfer('multi-mixed-order','100');
  const mixedPlan=await call('POST','/transport-plans',{transfer_id:mixed.transfer_id,route_id:'1',request_id:'multi-mixed-plan',groups:[{vehicle_type:'散粮运输车（演示）',capacity:'40',count:1},{vehicle_type:'散粮运输车（演示）',capacity:'30',count:2}]},'dispatcher');
  assert.equal(mixedPlan.vehicle_count,3);assert.equal(Number(mixedPlan.quantity),100);
  await call('POST','/transfers/'+mixed.transfer_id+'/cancel',{reason:'多车型取消验证'},'dispatcher');assert.equal(await stock(),initial-500);
  assert.ok((await call('GET','/transport-tasks?transfer_id='+mixed.transfer_id)).items.every(t=>t.status==='cancelled'));
  if(process.env.FLEET_PLAYWRIGHT_MODULE){const ui=await transfer('multi-browser-submit','80');const {verifyFleetBrowser}=await import('./fleet-browser.mjs');await verifyFleetBrowser(base.slice(0,-4),tokens.dispatcher,{stage:'create',transferId:ui.transfer_id});assert.equal((await call('GET','/transport-tasks?transfer_id='+ui.transfer_id)).total,2);await call('POST','/transfers/'+ui.transfer_id+'/cancel',{reason:'浏览器配载验证完成'},'dispatcher');assert.equal(await stock(),initial-500);}
 }finally{config.db.database=database;if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await repository?.close();if(/^grain_multi_[0-9]+_[a-f0-9]{6}$/.test(name))await db.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await db.end();}
});
