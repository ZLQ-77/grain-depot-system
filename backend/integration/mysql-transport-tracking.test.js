import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { createRepository } from '../src/data/repository.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/shared/password.js';
import { toDbDateTime } from '../src/data/writer.js';
import { createMaintenanceGate } from '../src/modules/platform/maintenance.js';
import { createGpsRuntime } from '../src/modules/gps/runtime.js';
import { createGpsWorker } from '../src/modules/gps/worker.js';
import { readGpsConfig } from '../src/modules/gps/config.js';
import { migrateDatabase } from '../scripts/migration-lib.js';
import { upgradeFoundation } from '../scripts/foundation-lib.js';
import { upgradeOperations } from '../scripts/operations-lib.js';
import { upgradeGps } from '../scripts/gps-upgrade.js';

test('运输闭环：关联、道路快照、暂停补点、里程、到达与人工收货',async()=>{
 const {database,connectionLimit,...options}=config.db;
 const db=await mysql.createConnection({...options,multipleStatements:true});
 const name='grain_tracking_'+Date.now()+'_'+randomBytes(3).toString('hex');
 const backupEnv={TRAFFIC_API_BASE:process.env.TRAFFIC_API_BASE,TRAFFIC_API_KEY:process.env.TRAFFIC_API_KEY};
 let repository,app,planner,runtime,restarted;
 let plannerCalls=0,rejectPlan=true;
 const directions=[];
 try{
  await db.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4');
  await db.changeUser({database:name});
  for(const file of ['schema','seed'])await db.query(await readFile(new URL(`../../database/${file}.sql`,import.meta.url),'utf8'));
  const migration={backup:false,log:()=>{}};
  await migrateDatabase(db,migration);await upgradeFoundation(db,migration);await upgradeOperations(db,migration);await upgradeGps(db,migration);
  const password='TestPass123!';
  for(const [id,username,role] of [[11,'operator','调度员'],[12,'origin_keeper','粮库管理员'],[13,'target_keeper','粮库管理员'],[14,'other_keeper','粮库管理员']]){
   await db.execute("INSERT INTO t_user(user_id,username,password,real_name,role,status,create_time) VALUES(?,?,?,?,?,'正常',NOW())",[id,username,hashPassword(password),username,role]);
  }
  await db.query('INSERT INTO t_user_depot_access(user_id,depot_id) VALUES(12,1),(13,2),(14,3)');
  await db.query('INSERT INTO t_user_dispatch_access(user_id,enabled) VALUES(11,1)');
  planner=createServer((req,res)=>{
   const url=new URL(req.url,'http://localhost');plannerCalls++;
   const from=url.searchParams.get('origin'),to=url.searchParams.get('destination');
   directions.push({from,to});
   const [fromX,fromY]=from.split(',').map(Number),[toX,toY]=to.split(',').map(Number);
   const mid=[(fromX+toX)/2,(fromY+toY)/2+.01].join(',');
   res.setHeader('Content-Type','application/json');
   res.end(JSON.stringify(rejectPlan?{status:'0'}:{status:'1',infocode:'10000',route:{paths:[{distance:'4000',cost:{duration:'240'},steps:[{polyline:`${from};${mid};${to}`}]}]}}));
  }).listen(0,'127.0.0.1');await once(planner,'listening');
  process.env.TRAFFIC_API_BASE=`http://127.0.0.1:${planner.address().port}/route`;
  process.env.TRAFFIC_API_KEY='isolated-test-key';
  config.db.database=name;repository=createRepository('mysql');
  const gate=createMaintenanceGate(),settings=readGpsConfig({GPS_SIMULATION_ENABLED:'true'});
  let now=Date.now();
  runtime=createGpsRuntime({repository,maintenanceGate:gate,settings,clock:()=>now});runtime.registerWorker(createGpsWorker());
  app=createApp(repository,{maintenanceGate:gate,gpsRuntime:runtime}).listen(0,'127.0.0.1');await once(app,'listening');
  const base=`http://127.0.0.1:${app.address().port}/api`;
  const tokens={};
  for(const username of ['operator','origin_keeper','target_keeper','other_keeper']){
   const response=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
   assert.equal(response.status,200);tokens[username]=(await response.json()).data.token;
  }
  async function call(method,path,body,user='operator',expected=200){
   const response=await fetch(base+path,{method,headers:{Authorization:'Bearer '+tokens[user],'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
   const output=await response.json();assert.equal(response.status,expected,`${method} ${path}: ${JSON.stringify(output)}`);return output.data;
  }
  const [[target]]=await db.query("SELECT warehouse_id FROM t_warehouse WHERE warehouse_code='RESERVE-2'");
  const sourceStock=async()=>Number((await db.query('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=1'))[0][0].stock_quantity);
  const targetStock=async()=>Number((await db.execute('SELECT COALESCE(SUM(stock_quantity),0) AS stock FROM t_grain_inventory WHERE warehouse_id=?',[target.warehouse_id]))[0][0].stock);
  const initial=await sourceStock();
  const transfer=await call('POST','/transfers',{source_inventory_id:'1',target_warehouse_id:String(target.warehouse_id),quantity:'10',request_id:'track-transfer-001'});
  const conflicting=await call('POST','/transfers',{source_inventory_id:'1',target_warehouse_id:String(target.warehouse_id),quantity:'10',request_id:'track-transfer-002'});
  const input={transfer_id:transfer.transfer_id,vehicle_id:'1',route_id:'1',request_id:'track-assign-001'};
  await call('POST',`/transfers/${transfer.transfer_id}/dispatch`,undefined,'operator',409);
  const task=await call('POST','/transport-tasks',input);
  assert.equal((await call('POST','/transport-tasks',input)).task_id,task.task_id);
  await call('POST','/transport-tasks',{...input,transfer_id:conflicting.transfer_id,request_id:'track-assign-002'},'operator',409);
  const start={task_id:task.task_id,request_id:'track-simulation-001',time_scale:60,speed_kmh:60};
  await call('POST','/gps/simulations',start,'operator',409);
  assert.equal(await sourceStock(),initial);
  await db.query("UPDATE t_route SET route_status='临时封闭' WHERE route_id=1");
  await call('POST',`/transfers/${transfer.transfer_id}/dispatch`,undefined,'operator',409);
  assert.equal(await sourceStock(),initial);
  await db.query("UPDATE t_route SET route_status='正常' WHERE route_id=1");
  await call('POST',`/transfers/${transfer.transfer_id}/dispatch`);
  assert.equal(await sourceStock(),initial-10);
  assert.equal(await targetStock(),0);
  await call('POST','/gps/simulations',start,'operator',503);
  rejectPlan=false;
  process.env.TRAFFIC_API_BASE+='/retry';
  const simulation=await call('POST','/gps/simulations',start);
  assert.equal(simulation.coordinates.length,3);
  assert.equal((await call('POST','/gps/simulations',start)).simulation_id,simulation.simulation_id);
  const taskUrl=`/transport-tasks/${task.task_id}`,simUrl=`/gps/simulations/${simulation.simulation_id}`;
  await call('GET',taskUrl,undefined,'other_keeper',404);
  assert.equal((await call('GET',`/gps/locations?vehicle_id=1`,undefined,'other_keeper')).total,0);
  await call('GET',simUrl,undefined,'other_keeper',404);
  now=Date.now();
  await db.execute('UPDATE t_gps_simulation SET last_tick_at=? WHERE simulation_id=?',[toDbDateTime(new Date(now-3000).toISOString()),simulation.simulation_id]);
  assert.equal(await runtime.tick(),true);
  const moving=await call('GET',taskUrl);
  assert.ok(moving.remaining_m>0&&moving.remaining_m<4000);
  assert.equal(moving.current_location.source_type,'GPS_SIMULATOR');
  assert.equal(await targetStock(),0);
  if(process.env.GPS_PLAYWRIGHT_MODULE){
   const {verifyTransportBrowser}=await import('./transport-browser.mjs');
   await verifyTransportBrowser(base.slice(0,-4),'operator',password);
  }
  const manual={vehicle_id:'1',longitude:114.45,latitude:30.88,speed:110,transport_status:'运输中'};
  await call('POST','/collections/locations',manual,'origin_keeper',409);
  await call('POST',simUrl+'/pause');
  await call('POST','/collections/locations',manual,'other_keeper',404);
  await call('POST','/collections/locations',manual,'origin_keeper');
  const manualView=await call('GET',taskUrl,undefined,'target_keeper');
  assert.equal(manualView.current_location.source_type,'MANUAL');
  assert.equal(manualView.distance_source,'straight_line');assert.equal(manualView.remaining_seconds,null);
  const estimate=await call('GET',taskUrl+'?road_estimate=1');assert.equal(estimate.distance_source,'road_plan');assert.ok(estimate.estimated_arrival_at);
  const alarms=(await call('GET',`/gps/alarms?task_id=${task.task_id}`)).items;
  assert.deepEqual(alarms.map(row=>row.kind).sort(),['deviation','overspeed']);
  const confirmed=await call('POST',`/gps/alarms/${alarms[0].alarm_id}/process`,{action:'confirm',note:'隔离验收确认'});
  assert.equal(confirmed.status,'active');assert.equal(confirmed.process_status,'confirmed');
  await call('POST',simUrl+'/resume',undefined,'operator',409);
  await call('POST',simUrl+'/resume',{switch_to_simulation:true});
  const afterResume=await call('GET',taskUrl);
  assert.equal(afterResume.current_location.source_type,'GPS_SIMULATOR');
  assert.equal(afterResume.simulation.progress_m,moving.simulation.progress_m);
  now=Date.now()+360000;
  await runtime.stop();
  restarted=createGpsRuntime({repository,maintenanceGate:gate,settings,clock:()=>now});restarted.registerWorker(createGpsWorker());
  assert.equal(await restarted.tick(),true);
  assert.equal((await call('GET',taskUrl)).simulation.progress_m,moving.simulation.progress_m,'重启不补推进停机期间位移');
  for(let index=0;index<3;index++){now+=3000;assert.equal(await restarted.tick(),true);}
  assert.equal((await call('GET',taskUrl)).status,'arrived');
  assert.equal(await targetStock(),0);
  const updates=(await call('GET',`/gps/locations?task_id=${task.task_id}&simulation_id=${simulation.simulation_id}&after_location_id=${moving.current_location.location_id}`)).items;
  assert.ok(updates.length>=2,JSON.stringify(updates));
  assert.equal(updates.at(-1).transport_status,'模拟到达，待收货');
  let lastId=BigInt(moving.current_location.location_id);
  for(const row of updates){assert.ok(BigInt(row.location_id)>lastId);lastId=BigInt(row.location_id);}
  await call('POST',`/transfers/${transfer.transfer_id}/receive`,undefined,'origin_keeper',403);
  await call('POST',`/transfers/${transfer.transfer_id}/receive`,undefined,'target_keeper');
  assert.equal(await targetStock(),10);assert.equal(await sourceStock(),initial-10);
  assert.equal((await call('GET',taskUrl)).status,'closed');
  assert.equal(plannerCalls,3,'后台定位轮次不能调用道路规划');
  const [[reverseTarget]]=await db.query('SELECT warehouse_id FROM t_grain_inventory WHERE inventory_id=1');
  const [[reverseSource]]=await db.execute('SELECT inventory_id FROM t_grain_inventory WHERE warehouse_id=?',[target.warehouse_id]);
  const reverse=await call('POST','/transfers',{source_inventory_id:String(reverseSource.inventory_id),target_warehouse_id:String(reverseTarget.warehouse_id),quantity:'1',request_id:'track-transfer-reverse'});
  const reverseTask=await call('POST','/transport-tasks',{transfer_id:reverse.transfer_id,vehicle_id:'1',route_id:'1',request_id:'track-assign-reverse'});
  await call('POST',`/transfers/${reverse.transfer_id}/dispatch`);
  const reverseSim=await call('POST','/gps/simulations',{task_id:reverseTask.task_id,request_id:'track-sim-reverse'});
  assert.deepEqual(directions.at(-1),{from:directions[1].to,to:directions[1].from});
  const advanceNow=Date.now()+3000;
  const [,receipt]=await Promise.all([restarted.tick(),call('POST',`/transfers/${reverse.transfer_id}/receive`,undefined,'origin_keeper')]);
  assert.ok(receipt.flow_id);
  assert.equal((await call('GET',`/gps/simulations/${reverseSim.simulation_id}`)).status,'stopped');
  assert.equal((await call('GET',`/transport-tasks/${reverseTask.task_id}`)).status,'closed');
  const beforeTick=(await call('GET',`/gps/locations?task_id=${reverseTask.task_id}`)).total;
  now=advanceNow;await restarted.tick();
  assert.equal((await call('GET',`/gps/locations?task_id=${reverseTask.task_id}`)).total,beforeTick);
  assert.equal(await targetStock(),9);assert.equal(await sourceStock(),initial-9);
 }finally{
  for(const [key,value] of Object.entries(backupEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  await runtime?.stop();await restarted?.stop();
  for(const server of [app,planner])if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  await repository?.close();config.db.database=database;
  if(/^grain_tracking_[0-9]+_[a-f0-9]{6}$/.test(name))await db.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));
  await db.end();
 }
});
