import {upgradeRegistration} from '../scripts/registration-upgrade.js';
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
import {createMaintenanceGate} from '../src/modules/platform/maintenance.js';
import {observeExternal,refreshRiskSources,riskSourceStatus} from '../src/modules/risks/collector.js';
import {migrateDatabase} from '../scripts/migration-lib.js';
import {upgradeFoundation} from '../scripts/foundation-lib.js';
import {upgradeOperations} from '../scripts/operations-lib.js';
import {upgradeMarket} from '../scripts/market-upgrade.js';

test('基础迁移：三点位多仓、旧库存保留、权限隔离、仓房容量与备份还原',async()=>{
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
  await upgradeMarket(db,{log:()=>{}});
  const [after]=await db.query('SELECT inventory_id,stock_quantity,available_quantity FROM t_grain_inventory ORDER BY inventory_id');assert.deepEqual(after,before);
  const [depots]=await db.query('SELECT depot_name,area_code FROM t_grain_depot ORDER BY depot_id');
  assert.deepEqual(depots.map(d=>d.depot_name),['武汉粮库','宜昌粮库','襄阳粮库']);
  assert.deepEqual(depots.map(d=>d.area_code),['420100','420500','420600']);
  const [[whCount]]=await db.query('SELECT COUNT(*) AS total FROM t_warehouse');assert.ok(Number(whCount.total)>=6);
  await upgradeRegistration(db,{log:()=>{}});
  const maintenanceGate=createMaintenanceGate();
  config.db.database=name;repo=createRepository('mysql');server=createApp(repo,{backupDirectory:folder,maintenanceGate}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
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
  const occupied=warehouses.find(w=>w.stock_quantity>0);
  const warehouseUpdate=row=>({warehouse_code:row.warehouse_code,warehouse_name:row.warehouse_name,total_capacity:String(row.total_capacity)});
  const warehouseThreshold={temperature_min:5,temperature_max:30,humidity_min:30,humidity_max:70,reason:'验收夹具，非储粮标准'};
  assert.equal((await call('admin','PUT','/warehouses/'+occupied.warehouse_id,{...warehouseUpdate(occupied),status:'停用'})).status,409);
  assert.equal((await call('admin','PUT','/warehouses/'+reserve.warehouse_id+'/thresholds',warehouseThreshold)).status,403);
  assert.equal((await call('keeper','PUT','/warehouses/'+reserve.warehouse_id+'/thresholds',warehouseThreshold)).status,200);
  assert.equal((await call('keeper','GET','/warehouses/'+reserve.warehouse_id)).data.monitoring_state,'not_ready');
  const previousShared=config.allDepotsVisible;
  try {
   config.allDepotsVisible=true;
   const other=(await call('keeper','GET','/warehouses?depot_id=2')).data.items[0];
   assert.equal(other.depot_id,'2');
   assert.equal((await call('keeper','PUT','/warehouses/'+other.warehouse_id+'/thresholds',warehouseThreshold)).status,403);
   assert.equal((await call('keeper','POST','/stock-flows',{inventory_id:'3',flow_type:'out',quantity:'1',operation_time:new Date().toISOString(),request_id:'shared-write-denied'})).status,403);
  } finally {config.allDepotsVisible=previousShared;}
  const inventory=await call('admin','POST','/inventories',{depot_id:'1',warehouse_id:reserve.warehouse_id,material_id:'1'});assert.equal(inventory.status,200);assert.equal(inventory.data.warehouse_id,reserve.warehouse_id);
  assert.equal((await call('admin','PUT','/warehouses/'+reserve.warehouse_id,{warehouse_code:reserve.warehouse_code,warehouse_name:'2号仓',total_capacity:'999999'})).status,409);
  assert.equal((await call('admin','POST','/depots',{depot_code:'EXTRA',depot_name:'额外点位',area_code:'420100',longitude:114,latitude:30,total_capacity:'1'})).status,409);
  assert.equal((await call('keeper','POST','/stock-flows',{inventory_id:'1',flow_type:'in',quantity:'3000',operation_time:new Date().toISOString(),request_id:'warehouse-over-001'})).status,409);
  const occupiedId=(await call('admin','GET','/warehouses/'+occupied.warehouse_id)).data.inventory[0].inventory_id;
  assert.equal((await call('admin','PUT','/warehouses/'+occupied.warehouse_id,{...warehouseUpdate(occupied),status:'停止入库'})).status,200);
  assert.ok((await call('keeper','GET','/warehouses?status=停止入库')).data.items.some(row=>row.warehouse_id===occupied.warehouse_id));
  assert.equal((await call('keeper','POST','/stock-flows',{inventory_id:occupiedId,flow_type:'in',quantity:'1',operation_time:new Date().toISOString(),request_id:'warehouse-no-in-001'})).status,409);
  assert.equal((await call('keeper','POST','/warehouses/'+occupied.warehouse_id+'/iot',{device_code:'QA-STATUS',temperature:24,humidity:50})).status,200);
  assert.equal((await call('keeper','POST','/stock-flows',{inventory_id:occupiedId,flow_type:'out',quantity:'1',operation_time:new Date().toISOString(),request_id:'warehouse-allow-out-001'})).status,200);
  assert.equal((await call('admin','PUT','/warehouses/'+occupied.warehouse_id,{...warehouseUpdate(occupied),status:'正常'})).status,200);
  const assignment=await call('admin','PUT','/users/2/depot-access',{depot_id:'2'});assert.equal(assignment.status,200);
  assert.equal((await call('keeper','GET','/depots')).data.items[0].depot_id,'2');
  assert.equal((await call('dispatcher','POST','/transfers',{source_inventory_id:'1',source_depot_id:'1',target_warehouse_id:reserve.warehouse_id,target_depot_id:'2',quantity:'1',request_id:'transfer-wrong-depot'})).status,400);
  assert.equal((await call('dispatcher','POST','/transfers',{source_inventory_id:'1',target_warehouse_id:reserve.warehouse_id,quantity:'1',request_id:'transfer-test-001'})).status,200);
  assert.equal((await call('admin','PUT','/warehouses/'+reserve.warehouse_id,{...warehouseUpdate(reserve),status:'停用'})).status,409);
  const audit=(await call('admin','GET','/system/operations')).data.items;
  assert.ok(audit.some(item=>item.event==='warehouse.threshold_changed'&&item.actor==='keeper'&&item.reason===warehouseThreshold.reason));
  assert.ok(audit.some(item=>item.event==='user.depot_access_changed'&&item.after==='2'));
  assert.ok(audit.some(item=>item.event==='warehouse.status_changed'&&item.before==='正常'&&item.after==='停止入库'));
  const registration=await fetch(base+'/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'new_dispatch',real_name:'新注册',password:'TestPass123!',confirm_password:'TestPass123!'})});assert.equal(registration.status,200);
  const pendingNew=await repo.findUser('new_dispatch');assert.equal(pendingNew.status,'待审核');assert.equal((await call('admin','POST','/users/'+pendingNew.user_id+'/review',{action:'approve'})).status,200);
  tokens.new=await login('new_dispatch');const request={source_inventory_id:'1',target_warehouse_id:reserve.warehouse_id,quantity:'1',request_id:'new-transfer-001'};
  assert.equal((await call('new','POST','/transfers',request)).status,403);
  const newUser=await repo.findUser('new_dispatch');assert.equal((await call('admin','PUT','/users/'+newUser.user_id+'/dispatch-access',{enabled:true})).status,200);
  assert.equal((await call('new','POST','/transfers',request)).status,200);
  // 注册岗位申请：意向与实际权限分离，审核一次完成所属粮库分配。
  const signup=async body=>{const r=await fetch(base+'/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()};};
  const applicant={username:'new_warehouse_keeper',real_name:'申请仓管',password:'TestPass123!',confirm_password:'TestPass123!',requested_role:'粮库管理员',request_note:'仓储部门'};
  assert.equal((await signup(applicant)).status,400);
  assert.equal((await signup({...applicant,requested_depot_id:'999'})).status,400);
  assert.equal((await signup({...applicant,requested_role:'系统管理员'})).status,400);
  assert.equal((await signup({...applicant,requested_role:'调度员',requested_depot_id:'2'})).status,400);
  assert.equal((await signup({...applicant,requested_depot_id:'2'})).status,200);
  const candidate=await repo.findUser(applicant.username);assert.equal(candidate.status,'待审核');assert.equal(candidate.role,'调度员');
  const requestRow=(await call('admin','GET','/users?keyword='+applicant.username)).data.items[0];assert.equal(requestRow.registration.requested_role,'粮库管理员');assert.equal(requestRow.registration.requested_depot_id,'2');
  assert.equal((await call('admin','PUT','/users/'+candidate.user_id,{status:'正常'})).status,409);
  assert.equal((await call('dispatcher','POST','/users/'+candidate.user_id+'/review',{action:'approve'})).status,403);
  assert.equal((await call('admin','POST','/users/'+candidate.user_id+'/review',{action:'approve',role:'系统管理员'})).status,400);
  assert.equal((await call('admin','POST','/users/'+candidate.user_id+'/review',{action:'approve',depot_id:'999'})).status,400);
  assert.equal((await repo.findUser(applicant.username)).status,'待审核');
  assert.equal((await call('admin','POST','/users/'+candidate.user_id+'/review',{action:'approve',review_note:'岗位已核实'})).status,200);
  tokens.candidate=await login(applicant.username);const ownDepots=(await call('candidate','GET','/depots')).data.items;assert.deepEqual(ownDepots.map(d=>d.depot_id),['2']);
  assert.equal((await call('admin','POST','/users/'+candidate.user_id+'/review',{action:'approve'})).status,409);
  assert.equal((await signup({...applicant,username:'rejected_candidate',requested_role:'调度员'})).status,200);
  const rejected=await repo.findUser('rejected_candidate');assert.equal((await call('admin','POST','/users/'+rejected.user_id+'/review',{action:'reject'})).status,400);
  assert.equal((await call('admin','POST','/users/'+rejected.user_id+'/review',{action:'reject',review_note:'岗位信息需核实'})).status,200);
  assert.equal((await repo.findUser('rejected_candidate')).status,'停用');
  const reviewed=(await call('admin','GET','/users/'+candidate.user_id)).data.registration;assert.equal(reviewed.review_status,'approved');assert.equal(reviewed.reviewed_by,'1');assert.equal(reviewed.approved_depot_id,'2');
  const route=(await call('admin','GET','/routes/2')).data;
  await refreshRiskSources(repo,await repo.getSnapshot());
  const sources=riskSourceStatus(repo,await repo.getSnapshot());
  assert.equal(sources.filter(entry=>entry.kind==='traffic'&&entry.target_id==='2').length,1);
  assert.equal((await call('admin','DELETE','/routes/2')).status,409);
  const routeUpdate={route_name:route.route_name,start_depot_id:route.start_depot_id,end_depot_id:route.end_depot_id};
  assert.equal((await call('admin','PUT','/routes/2',{...routeUpdate,route_status:'废弃'})).status,200);
  assert.equal((await call('admin','DELETE','/routes/2')).status,409);
  await observeExternal(repo,'traffic',route,{available:true,observed_at:new Date().toISOString(),source:'人工维护'});
  const [[archivedRoute]]=await db.query("SELECT status,evidence,recovered_at FROM t_risk_event WHERE active_key LIKE 'traffic:route:2:closed:%'");
  assert.equal(archivedRoute.status,'recovered');assert.equal(archivedRoute.recovered_at,null);assert.match(JSON.parse(archivedRoute.evidence).archive_reason,/停用/);
  const [[activeRoute]]=await db.query("SELECT COUNT(*) AS total FROM t_external_snapshot WHERE route_id=2 AND available=1");assert.equal(Number(activeRoute.total),0);
  assert.equal(riskSourceStatus(repo,await repo.getSnapshot()).some(entry=>entry.target_id==='2'&&entry.kind==='traffic'),false);
  const saved=await call('admin','POST','/system/backups');assert.equal(saved.status,200);
  const id=saved.data.backup_id;assert.ok(saved.data.sha256);assert.equal((await call('admin','GET','/system/backups')).data.items.length,1);
  const download=await fetch(base+'/system/backups/'+id+'/download',{headers:{Authorization:'Bearer '+tokens.admin}});assert.equal(download.status,200);assert.match(download.headers.get('content-disposition'),/attachment/);assert.equal((await download.json()).format,'grain-shield-backup-v1');
  const beforeRestore=(await db.query('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=1'))[0][0].stock_quantity;
  await db.query('UPDATE t_grain_inventory SET stock_quantity=stock_quantity+1 WHERE inventory_id=1');
  assert.equal((await call('admin','POST','/system/backups/'+id+'/restore',{password:'wrong',confirm_database:name})).status,403);
  let finishCollection;
  const background=maintenanceGate.runBackground(async()=>{
   await new Promise(resolve=>{finishCollection=resolve;});
   await observeExternal(repo,'weather',{depot_id:'1'},{available:true,observed_at:new Date().toISOString(),raw:{weather_code:95},rainfall:20,wind_speed:20});
   const [[savedRisk]]=await db.query("SELECT COUNT(*) AS total FROM t_risk_event WHERE active_key='weather:depot:1'");assert.equal(Number(savedRisk.total),1);
  });
  const pendingRestore=call('admin','POST','/system/backups/'+id+'/restore',{password:'TestPass123!',confirm_database:name});
  try {
   let paused=false;
   for(let attempt=0;attempt<100;attempt++){
    if((await fetch(base+'/health')).status===503){paused=true;break;}
    await new Promise(resolve=>setTimeout(resolve,20));
   }
   assert.equal(paused,true,'有在途采集时，还原必须先暂停新请求');
   assert.equal(Number((await db.query('SELECT stock_quantity FROM t_grain_inventory WHERE inventory_id=1'))[0][0].stock_quantity),Number(beforeRestore)+1);
  } finally {finishCollection();}
  await background;
  const restored=await pendingRestore;assert.equal(restored.status,200);assert.ok(restored.data.before_restore_id);
  const [[survivingRisk]]=await db.query("SELECT COUNT(*) AS total FROM t_risk_event WHERE active_key='weather:depot:1'");assert.equal(Number(survivingRisk.total),0);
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
