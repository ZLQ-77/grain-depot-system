import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/data/repository.js';
import { createOpenApi,apiDefinitions } from '../src/contracts/index.js';
import { validateContract,validTimestamp } from '../src/contracts/guard.js';
import { allowPermissions } from '../src/shared/permissions.js';
test('最终权限矩阵：管理员维护、仓管员作业、调度员只读，参数在权限之后校验',async t=>{
 const repository=createRepository('demo');
 const server=createApp(repository).listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await repository.close();});
 const base='http://127.0.0.1:'+server.address().port;
 const login=async username=>{
   const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'GrainDemo123!'})});
   assert.equal(response.status,200);return (await response.json()).data;
 };
 const sessions={admin:await login('admin'),keeper:await login('keeper'),dispatcher:await login('dispatcher')};
 const call=async(username,method,path,body)=>{
   const response=await fetch(base+'/api'+path,{method,headers:{Authorization:'Bearer '+sessions[username].token,'Content-Type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
   return {status:response.status,data:await response.json()};
 };
 assert.ok(sessions.admin.user.permissions.includes('master:write'));
 assert.ok(sessions.keeper.user.permissions.includes('stock-flow:create'));
 assert.ok(!sessions.dispatcher.user.permissions.includes('collection:create'));
 const depot={depot_code:'TEST-01',depot_name:'测试库',area_code:'420100',longitude:114,latitude:30,total_capacity:'1000'};
 const flow={inventory_id:'1',flow_type:'out',quantity:'1.25',operation_time:'2026-01-01T10:00:00+08:00',request_id:'request-test-001'};
 const threshold={temperature_min:5,temperature_max:30,humidity_min:30,humidity_max:70};
 for(const [who,expected] of [['admin',503],['keeper',403],['dispatcher',403]])
   assert.equal((await call(who,'POST','/depots',depot)).status,expected);
 for(const [who,expected] of [['admin',403],['keeper',503],['dispatcher',403]])
   assert.equal((await call(who,'POST','/stock-flows',flow)).status,expected);
 for(const [who,expected] of [['admin',503],['keeper',403],['dispatcher',403]])
   assert.equal((await call(who,'PUT','/inventory-thresholds/1',{min_quantity:'100'})).status,expected);
 for(const [who,expected] of [['admin',403],['keeper',503],['dispatcher',403]]) {
   assert.equal((await call(who,'PUT','/monitoring/thresholds/1',threshold)).status,expected);
   assert.equal((await call(who,'PUT','/warehouses/1/thresholds',{...threshold,reason:'库内业务核定'})).status,expected);
 }
 for(const who of ['admin','keeper','dispatcher']){
   assert.equal((await call(who,'GET','/alarms')).status,200);
   const csv=await fetch(base+'/api/reports/inventory/export',{headers:{Authorization:'Bearer '+sessions[who].token}});
   assert.equal(csv.status,200);
   assert.match(csv.headers.get('Content-Type'),/text\/csv/);
   const bytes=Buffer.from(await csv.arrayBuffer());
   assert.deepEqual([...bytes.subarray(0,3)],[0xef,0xbb,0xbf]);
   assert.match(bytes.toString('utf8'),/粮库编码/);
   assert.equal((await call(who,'GET','/meta/permissions')).data.data.role,sessions[who].user.role);
 }
 assert.equal((await call('keeper','POST','/stock-flows',{...flow,operator_user_id:'1'})).status,400);
 assert.equal((await call('keeper','POST','/stock-flows',flow)).data.data.reason,'DEMO_READ_ONLY');
 assert.equal((await call('keeper','POST','/stock-flows',{...flow,quantity:'0'})).status,400);
 assert.equal((await call('keeper','POST','/stock-flows',{...flow,quantity:-1})).status,400);
 assert.equal((await call('keeper','POST','/stock-flows',{...flow,quantity:'1.001'})).status,400);
 assert.equal((await call('keeper','PUT','/monitoring/thresholds/1',{...threshold,temperature_min:31})).status,400);
 assert.equal((await call('keeper','PUT','/warehouses/1/thresholds',threshold)).status,400);
 assert.equal((await call('keeper','PUT','/warehouses/1/thresholds',{...threshold,temperature_min:31,reason:'库内业务核定'})).status,400);
 assert.equal((await call('dispatcher','PUT','/monitoring/thresholds/1',{})).status,403);
 assert.equal((await call('dispatcher','GET','/alarms?depot_id=1&depot_id=2')).status,400);
 assert.equal((await call('dispatcher','GET','/alarms?start_time=2026-02-30T00%3A00%3A00Z')).status,400);
 assert.equal((await call('dispatcher','GET','/reports/inventory?start_time=2026-01-01T00%3A00%3A00Z')).status,400);
 assert.equal((await call('dispatcher','GET','/alarms/9223372036854775808')).status,400);
 assert.equal((await call('admin','PUT','/inventories/1',{stock_quantity:100})).status,404);
 const response=await call('admin','GET','/openapi.json');
 assert.equal(response.status,200);
 assert.equal(response.data.openapi,'3.0.3');
 assert.equal(response.data.paths['/api/stock-flows'].post['x-permission'],'stock-flow:create');
 assert.equal(response.data.paths['/api/monitoring/latest'].get['x-implementation'],'implemented');
});
test('会话沿用当前数据库角色；角色变更、停用即时生效',async t=>{
 const baseRepository=createRepository('demo');let role='系统管理员',status='正常';
 const repository={...baseRepository,async findUserById(id){const user=await baseRepository.findUserById(id);return {...user,role,status};}};
 const server=createApp(repository).listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await repository.close();});
 const base='http://127.0.0.1:'+server.address().port;
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'GrainDemo123!'})});
 const headers={Authorization:'Bearer '+(await login.json()).data.token,'Content-Type':'application/json'};
 assert.equal((await fetch(base+'/api/users',{headers})).status,200);
 role='调度员';assert.equal((await fetch(base+'/api/users',{headers})).status,403);
 status='停用';assert.equal((await fetch(base+'/api/auth/me',{headers})).status,401);
});
test('接口定义、生成文档和输入校验保持同步',async()=>{
 assert.deepEqual(JSON.parse(await readFile(new URL('../../docs/openapi.json',import.meta.url),'utf8')),createOpenApi());
 const operation=apiDefinitions.find(item=>item.path==='/stock-flows' && item.method==='post');
 assert.throws(()=>validateContract(operation,{body:{inventory_id:'1',flow_type:'out',quantity:'0',operation_time:'2026-01-01T00:00:00Z',request_id:'request123'}}),{status:400});
 assert.equal(validTimestamp('2026-02-30T00:00:00Z'),false);
 assert.equal(validTimestamp('2024-02-29T23:59:59+08:00'),true);
 assert.equal(validTimestamp('2026-01-01 00:00:00'),false);
 let error;allowPermissions('master:write')({},null,e=>{error=e;});assert.equal(error.status,401);
});
