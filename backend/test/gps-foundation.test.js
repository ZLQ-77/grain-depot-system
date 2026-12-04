import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {GPS_SCHEMA,verifyGpsStructure,normalizeGpsType} from '../src/modules/gps/schema.js';
import {readGpsConfig} from '../src/modules/gps/config.js';
import {createGpsRuntime} from '../src/modules/gps/runtime.js';
import {trackingScope,assertTrackingTaskAccess} from '../src/modules/gps/scope.js';
import {createMaintenanceGate} from '../src/modules/platform/maintenance.js';
import {scopeContext} from '../src/modules/platform/scope.js';
import {permissionsForUser} from '../src/shared/permissions.js';
import {validateContract} from '../src/contracts/guard.js';
import {apiDefinitions} from '../src/contracts/definitions.js';
import {createApp} from '../src/app.js';
import {createRepository} from '../src/data/repository.js';

function metadataFixture(uppercase=false,mutate=()=>{}){
 const data=GPS_SCHEMA.tables.map(table=>({name:table.name,
 columns:table.columns.map(c=>({column_name:c.name,column_type:c.type.replace(/\b(bigint|int|smallint)\b/g,'$1(20)'),is_nullable:c.nullable?'YES':'NO',column_default:c.default??null,extra:c.auto?'auto_increment':''})),
 indexes:table.indexes.flatMap(i=>i.columns.map((c,n)=>({Key_name:i.name,Column_name:c,Seq_in_index:n+1,Non_unique:i.unique?0:1,Sub_part:null}))),
 keys:table.fks.flatMap(f=>f.columns.map((c,n)=>({constraint_name:f.name,column_name:c,referenced_table_name:f.table,referenced_column_name:f.referenced[n],ordinal_position:n+1}))),engine:[{engine:'InnoDB'}]}));
 mutate(data);
 const convert=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[uppercase?k.toUpperCase():k,v])));
 return {async execute(sql,params){const t=data.find(t=>t.name===params[0]);assert.ok(t,sql);return [convert(sql.includes('columns')?t.columns:sql.includes('key_column_usage')?t.keys:t.engine)];},async query(sql){return [convert(data.find(t=>sql.endsWith(t.name)).indexes)];}};
}
for(const uppercase of [false,true])test('GPS结构校验兼容'+(uppercase?'MySQL8大写':'MySQL5.5显示宽度'),async()=>{await verifyGpsStructure(metadataFixture(uppercase));});
for(const [name,mutate]of [
 ['unsigned差异',d=>{d[1].columns.find(c=>c.column_name==='time_scale').column_type='smallint';}],
 ['唯一约束',d=>{d[0].indexes.find(i=>i.Key_name==='uk_transport_vehicle').Non_unique=1;}],
 ['复合外键顺序',d=>{d[3].keys.find(k=>k.constraint_name==='fk_location_transport').referenced_column_name='transfer_id';}],
 ['来源默认值',d=>{d[3].columns.find(c=>c.column_name==='source_type').column_default='GPS_DEVICE';}],
 ['索引前缀',d=>{d[0].indexes.find(i=>i.Key_name==='uk_transport_request').Sub_part=8;}],
 ['存储引擎',d=>{d[1].engine[0].engine='MyISAM';}]
])test('GPS结构不能忽略真实差异：'+name,async()=>{await assert.rejects(verifyGpsStructure(metadataFixture(true,mutate)),/006/);});

test('GPS配置默认关闭且拒绝无效倍速、频率与布尔值',()=>{
 const c=readGpsConfig({});assert.equal(c.enabled,false);assert.equal(c.interval_ms,3000);
 for(const env of [{GPS_SIMULATION_ENABLED:'yes'},{GPS_DEFAULT_TIME_SCALE:'121'},{GPS_TICK_INTERVAL_MS:'0'},{GPS_MAX_ACTIVE_TASKS:'1.5'}])assert.throws(()=>readGpsConfig(env));
 assert.notEqual(normalizeGpsType('tinyint(4) unsigned'),normalizeGpsType('tinyint'));
});
test('GPS权限随调度授权关闭；仓管及系统管理员不能启动模拟',()=>{
 for(const role of ['系统管理员','粮库管理员']){const p=permissionsForUser({role});assert.ok(p.includes('gps:read'));assert.ok(!p.includes('gps:simulate'));assert.ok(!p.includes('transport:assign'));}
 for(const role of ['调度员','企业管理员'])assert.ok(permissionsForUser({role,dispatch_enabled:true}).includes('gps:simulate'));
 const p=permissionsForUser({role:'调度员',dispatch_enabled:false});assert.ok(p.includes('gps:read'));assert.ok(!p.includes('gps:simulate'));assert.ok(!p.includes('transport:assign'));
});
test('GPS接口拒绝伪造来源、非法倍速和缺少停止原因',()=>{
 const endpoint=(path,method='post')=>apiDefinitions.find(e=>e.path===path&&e.method===method);
 const start=endpoint('/gps/simulations');const body={task_id:'1',request_id:'gps-start-001',time_scale:60,speed_kmh:65};
 assert.doesNotThrow(()=>validateContract(start,{body}));
 for(const invalid of [{...body,time_scale:0},{...body,time_scale:121},{...body,speed_kmh:301},{...body,source_type:'GPS_DEVICE'},{...body,vehicle_id:'2'}])assert.throws(()=>validateContract(start,{body:invalid}),{status:400});
 assert.throws(()=>validateContract(endpoint('/gps/simulations/{id}/stop'),{body:{}},{id:'1'}),{status:400});
 assert.throws(()=>validateContract(endpoint('/gps/locations','get'),{query:{after_location_id:'9223372036854775808'}}),{status:400});
});
test('GPS任务范围同时关联调出与调入库，关联轨迹不能绕过任务校验',async()=>{
 const keeper={role:'粮库管理员',depot_id:'2'};const scope=trackingScope(keeper);assert.deepEqual(scope.params,['2','2']);assert.match(scope.sql,/source_depot_id.*OR.*target_depot_id/);
 assert.throws(()=>trackingScope({role:'粮库管理员'}),{status:403});assert.throws(()=>trackingScope(keeper,'t;DELETE'),/非法/);
 const repo={pool:{async execute(sql,params){assert.match(sql,/t\.task_id=\?/);assert.deepEqual(params,['99','2','2']);return [[]];}}};
 await assert.rejects(assertTrackingTaskAccess(repo,keeper,'99'),{status:404});
});

test('未注册worker或demo/关闭开关时不启动后台，也不伪造定位',async()=>{
 for(const [mode,enabled,register]of [['mysql',false,true],['demo',true,true],['mysql',true,false]]){
  let calls=0;const r=createGpsRuntime({repository:{mode},maintenanceGate:createMaintenanceGate(),settings:readGpsConfig({GPS_SIMULATION_ENABLED:String(enabled)}),ensureReady:async()=>{}});
  if(register)r.registerWorker({tick:async()=>calls++});assert.equal(r.start().scheduler_running,false);assert.equal(await r.tick(),false);assert.equal(calls,0);await r.stop();
 }
});
test('GPS后台不重入，维护还原等待事务，下一轮不继承仓管范围',async()=>{
 const gate=createMaintenanceGate(),events=[];let release;
 const r=createGpsRuntime({repository:{mode:'mysql'},maintenanceGate:gate,settings:readGpsConfig({GPS_SIMULATION_ENABLED:'true'}),ensureReady:async()=>{}});
 r.registerWorker({async tick(){assert.deepEqual(scopeContext.getStore(),{});events.push('tick');await new Promise(resolve=>{release=resolve;});events.push('commit');}});
 const first=scopeContext.run({depotId:'1'},()=>r.tick());while(!release)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(await r.tick(),false);
 const restoring=gate.exclusive({},async()=>events.push('restore'));assert.deepEqual(events,['tick']);
 release();await Promise.all([first,restoring]);assert.deepEqual(events,['tick','commit','restore']);await r.stop();
});
test('GPS停止等待正在执行的worker并传递取消信号',async()=>{
 let release,signal;const r=createGpsRuntime({repository:{mode:'mysql'},maintenanceGate:createMaintenanceGate(),settings:readGpsConfig({GPS_SIMULATION_ENABLED:'true'}),ensureReady:async()=>{}});
 r.registerWorker({async tick(ctx){signal=ctx.signal;await new Promise(resolve=>{release=resolve;});}});
 const task=r.tick();while(!release)await new Promise(resolve=>setImmediate(resolve));let done=false;const closing=r.stop().then(()=>{done=true;});
 assert.equal(signal.aborted,true);assert.equal(done,false);release();await Promise.all([task,closing]);assert.equal(done,true);assert.equal(await r.tick(),false);
});
test('GPS worker本轮失败不产生未处理拒绝，之后仍可继续',async()=>{
 let attempts=0;const r=createGpsRuntime({repository:{mode:'mysql'},maintenanceGate:createMaintenanceGate(),settings:readGpsConfig({GPS_SIMULATION_ENABLED:'true'}),ensureReady:async()=>{}});
 r.registerWorker({async tick(){if(++attempts===1)throw new Error('test');}});assert.equal(await r.tick(),false);assert.equal(r.status().last_error,'GPS_TICK_FAILED');assert.equal(await r.tick(),true);await r.stop();
});
test('GPS能力接口真实反映尚未接入；demo写503、无权限403',async t=>{
 const repository=createRepository('demo');const server=createApp(repository).listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await repository.close();});
 const base='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch(base+'/api/gps/capabilities')).status,401);
 const tokens={};for(const username of ['admin','keeper','dispatcher']){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'GrainDemo123!'})});assert.equal(r.status,200);tokens[username]=(await r.json()).data.token;}
 for(const username of Object.keys(tokens)){
  const headers={Authorization:'Bearer '+tokens[username],'Content-Type':'application/json'};
  const caps=await (await fetch(base+'/api/gps/capabilities',{headers})).json();assert.equal(caps.data.schema_ready,false);assert.equal(caps.data.worker_registered,false);assert.ok(caps.data.endpoints.some(e=>e.path==='/gps/simulations'&&e.state==='implemented'));
  assert.equal((await fetch(base+'/api/gps/simulations',{method:'POST',headers,body:JSON.stringify({task_id:'1',request_id:'gps-test-001'})})).status,username==='dispatcher'?503:403);
 }
});
