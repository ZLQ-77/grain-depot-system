import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createAuth} from '../src/modules/auth/routes.js';
import {hashPassword} from '../src/shared/password.js';
import {errorHandler} from '../src/shared/http.js';
import {listRisks} from '../src/modules/risks/service.js';
import {evaluateObservation,refreshRiskSources,riskSourceStatus} from '../src/modules/risks/collector.js';
import {fetchTraffic,clearTrafficCache} from '../src/modules/external/service.js';
test('密码重置使已登录令牌立即失效',async()=>{
 const user={user_id:'1',username:'qa',password:hashPassword('Before123!'),role:'系统管理员',status:'正常'};const auth=createAuth({findUser:async()=>user,findUserById:async()=>user});const app=express();app.use(express.json());app.use('/auth',auth.router);app.use(errorHandler);const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 try{const login=await(await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'qa',password:'Before123!'})})).json();user.password=hashPassword('After123!');assert.equal((await fetch(base+'/auth/me',{headers:{Authorization:'Bearer '+login.data.token}})).status,401);}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('当前活跃风险排除恢复事件及已切换仓房口径的旧告警',()=>{
 const stamp=new Date().toISOString();const snapshot={warehouses:[{warehouse_id:'1',depot_id:'1'}],alarms:[{alarm_id:'1',depot_id:'1',kind:'temperature',active_key:'temperature:1',status:'active',triggered_at:stamp},{alarm_id:'2',depot_id:'1',warehouse_id:'1',kind:'temperature',status:'recovered',triggered_at:stamp},{alarm_id:'3',depot_id:'1',warehouse_id:'1',kind:'humidity',status:'active',triggered_at:stamp,last_seen_at:stamp}]};const result=listRisks(snapshot,{status:'active'});assert.equal(result.total,1);assert.equal(result.items[0].risk_id,'3');assert.equal(result.items[0].updated_at,stamp);
});
test('全国报价风险保持空粮库，按库可见；同序列只展示最新报价',()=>{
 const now=Date.now(),key='wheat|一级';const base={material_id:'1',depot_id:null,audit_status:'approved',comparable_key:key,price:2800,baseline_price:2500,change_rate:.12,baseline_time:new Date(now-86400000).toISOString(),collect_time:new Date(now-1000).toISOString()};const snapshot={prices:[{...base,price_id:'1',quote_date:new Date(now-86400000).toISOString().slice(0,10)},{...base,price_id:'2',quote_date:new Date(now).toISOString().slice(0,10)}]};const result=listRisks(snapshot,{kind:'price',depot_id:'1'});assert.equal(result.total,1);assert.equal(result.items[0].depot_id,null);assert.equal(result.items[0].scope,'national');
});
test('失败及未知观测不能解除风险；人工封闭无需外部Key触发',()=>{
 const target={route_id:'1',route_name:'武汉—宜昌',start_depot_id:'1',end_depot_id:'2',route_status:'临时封闭'};assert.equal(evaluateObservation('traffic',target,{available:true}).violated,true);assert.equal(evaluateObservation('traffic',target,{available:false}),null);assert.equal(evaluateObservation('traffic',{...target,route_status:'正常'},{available:true,status:'未知'}),null);assert.equal(evaluateObservation('weather',{depot_id:'1'},{available:true,raw:{weather_code:95},rainfall:0,wind_speed:0}).violated,true);
});
test('高德空路径返回失败，不能标记为有效规划',async()=>{
 const saved=globalThis.fetch,key=process.env.TRAFFIC_API_KEY;process.env.TRAFFIC_API_KEY='test';clearTrafficCache();globalThis.fetch=async()=>({ok:true,json:async()=>({status:'1',infocode:'10000',route:{paths:[]}})});try{await assert.rejects(()=>fetchTraffic({route_id:'99',start_depot_id:'1',end_depot_id:'2',route_status:'正常'},{startDepot:{longitude:114,latitude:30},endDepot:{longitude:112,latitude:31}}),/有效规划/);}finally{globalThis.fetch=saved;if(key===undefined)delete process.env.TRAFFIC_API_KEY;else process.env.TRAFFIC_API_KEY=key;clearTrafficCache();}
});
test('天气字段缺失、非法或未知时不能作为风险解除的证据', () => {
 const depot={depot_id:'1'}, normal={available:true,raw:{weather_code:0},rainfall:0,wind_speed:0};
 assert.equal(evaluateObservation('weather',depot,normal).violated,false);
 for(const sample of [{available:true},{...normal,rainfall:null},{...normal,wind_speed:' '},{...normal,wind_speed:true},
  {...normal,rainfall:-1},{...normal,wind_speed:Infinity},{...normal,raw:{weather_code:42}},{...normal,raw:{weather_code:null}}]) {
  assert.equal(evaluateObservation('weather',depot,sample),null);
 }
});

test('路线正常、封闭、恢复后仅保留一份当前来源状态', async () => {
 const repository={mode:'mysql'};
 const depots=[{depot_id:'1',longitude:114,latitude:30},{depot_id:'2',longitude:112,latitude:31}];
 const route={route_id:'1',route_name:'武汉—宜昌',start_depot_id:'1',end_depot_id:'2'};
 const routeSources=snapshot=>riskSourceStatus(repository,snapshot).filter(entry=>entry.kind==='traffic');
 const previousFetch=globalThis.fetch, previousKey=process.env.TRAFFIC_API_KEY;
 process.env.TRAFFIC_API_KEY='test';
 clearTrafficCache();
 try {
  globalThis.fetch=async()=>({ok:false,status:503});
  const normal={depots,routes:[{...route,route_status:'正常'}]};
  await refreshRiskSources(repository,normal,{external:true});
  assert.deepEqual(routeSources(normal).map(entry=>entry.available),[false]);

  const closed={depots,routes:[{...route,route_status:'临时封闭'}]};
  await refreshRiskSources(repository,closed);
  assert.deepEqual(routeSources(closed).map(entry=>entry.available),[true]);
  assert.deepEqual(routeSources(normal),[]);

  globalThis.fetch=async()=>({ok:true,json:async()=>({status:'1',infocode:'10000',route:{paths:[{distance:'50000',cost:{duration:'3600'},steps:[{tmcs:[{status:'畅通'}]}]}]}})});
  await refreshRiskSources(repository,normal,{external:true});
  assert.deepEqual(routeSources(normal).map(entry=>[entry.available,entry.message]),[[true,null]]);
  const scoped={...normal,depots:depots.slice(0,1)};
  await refreshRiskSources(repository,scoped,{external:true});
  assert.deepEqual(routeSources(scoped),routeSources(normal));
 } finally {
  globalThis.fetch=previousFetch;
  if(previousKey===undefined)delete process.env.TRAFFIC_API_KEY;
  else process.env.TRAFFIC_API_KEY=previousKey;
  clearTrafficCache();
 }
});
