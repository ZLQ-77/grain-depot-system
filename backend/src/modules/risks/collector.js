import {withTransaction,toDbDateTime} from '../../data/writer.js';
import {fetchWeather,fetchTraffic} from '../external/service.js';
const cache=new WeakMap();
const param=(name,fallback)=>{const n=Number(process.env[name]);return Number.isFinite(n)&&n>0?n:fallback;};
export function evaluateObservation(kind,target,data){
 if(data.available!==true||data.stale)return null;
 if(kind==='weather'){
  const code=Number(data.raw?.weather_code??data.weather_type),rain=Number(data.rainfall),wind=Number(data.wind_speed);
  const violated=[95,96,99,65,67,75,82,86].includes(code)||rain>=param('WEATHER_RAIN_ALERT_MM_H',10)||wind>=param('WEATHER_WIND_ALERT_KMH',62);
  return {violated,depotId:String(target.depot_id),key:'weather:depot:'+target.depot_id,severity:'high',message:'地区恶劣天气风险',advice:'核查仓房防雨措施并评估运输安排',evidence:{weather_code:code,rainfall:rain,wind_speed:wind,rain_threshold:param('WEATHER_RAIN_ALERT_MM_H',10),wind_threshold:param('WEATHER_WIND_ALERT_KMH',62),rule_basis:'项目演示参数，非行业标准'}};
 }
 const manual=['临时封闭','废弃'].includes(target.route_status),status=manual?target.route_status:data.status;
 if(!manual&&!['畅通','缓行','拥堵','严重拥堵','人工解除封闭'].includes(status))return null;
 return {violated:manual||['拥堵','严重拥堵'].includes(status),depotId:String(target.start_depot_id),key:'traffic:route:'+target.route_id,severity:manual||status==='严重拥堵'?'high':'medium',message:target.route_name+'：'+status,advice:manual?'暂停使用该路线，核实解除后再安排发运':'核查路况，评估替代路线与到达时间',evidence:{route_id:String(target.route_id),affected_depot_ids:[String(target.start_depot_id),String(target.end_depot_id)],manual_status:target.route_status,supplier_status:data.supplier_status??data.status,distance_km:data.distance_km,navigation_note:data.navigation_note}};
}
export async function observeExternal(repository,kind,target,data){
 if(repository.mode!=='mysql'||!repository.pool)return;
 const event=evaluateObservation(kind,target,data);if(!event)return;
 const stamp=data.observed_at||data.collect_time||data.update_time;
 if(!stamp||!Number.isFinite(Date.parse(stamp)))return;
 // 过期和未来样本不触发/解除当前风险。
 if(Date.parse(stamp)>Date.now()+300000||Date.now()-Date.parse(stamp)>24*3600000)return;
 return withTransaction(repository,async connection=>{
  const [tables]=await connection.execute("SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('t_risk_event','t_external_snapshot')");if(tables.length!==2)return;
  await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=? FOR UPDATE',[event.depotId]);
  const routeId=kind==='traffic'?String(target.route_id):null;
  await connection.execute('DELETE FROM t_external_snapshot WHERE kind=? AND depot_id=? AND (route_id <=> ?)',[kind,event.depotId,routeId]);
  await connection.execute('INSERT INTO t_external_snapshot(kind,depot_id,route_id,payload,data_source,available,update_time) VALUES(?,?,?,?,?,1,?)',[kind,event.depotId,routeId,JSON.stringify(data),data.source||data.data_source||'external_api',toDbDateTime(stamp)]);
  const [rows]=await connection.execute('SELECT * FROM t_risk_event WHERE active_key=? FOR UPDATE',[event.key]);const active=rows[0];
  if(active&&Date.parse(String(active.updated_at).replace(' ','T')+'+08:00')>Date.parse(stamp))return;
  const evidence=JSON.stringify({...event.evidence,collect_time:stamp});
  if(event.violated){
   if(active)await connection.execute('UPDATE t_risk_event SET severity=?,message=?,advice=?,evidence=?,source=?,updated_at=? WHERE risk_id=?',[event.severity,event.message,event.advice,evidence,data.source||data.data_source||'external_api',toDbDateTime(stamp),active.risk_id]);
   else await connection.execute("INSERT INTO t_risk_event(kind,depot_id,severity,status,message,advice,evidence,source,active_key,triggered_at,updated_at) VALUES(?,?,?,'active',?,?,?,?,?,?,?)",[kind,event.depotId,event.severity,event.message,event.advice,evidence,data.source||data.data_source||'external_api',event.key,toDbDateTime(stamp),toDbDateTime(stamp)]);
  }else if(active)await connection.execute("UPDATE t_risk_event SET status='recovered',recovered_at=?,updated_at=?,active_key=? WHERE risk_id=?",[toDbDateTime(stamp),toDbDateTime(stamp),event.key+':closed:'+active.risk_id,active.risk_id]);
 });
}
export async function refreshRiskSources(repository,snapshot,{external=false}={}){
 if(repository.mode!=='mysql')return;
 const tasks=[];
 let entries=cache.get(repository);if(!entries){entries=new Map();cache.set(repository,entries);}
 const run=(key,load,kind,target)=>{
  const saved=entries.get(key);if(saved?.until>Date.now())return saved.pending||Promise.resolve();
  const metadata={kind,target_id:String(kind==='weather'?target.depot_id:target.route_id)};
  const pending=(async()=>{try{const data=await load();await observeExternal(repository,kind,target,data);entries.set(key,{...metadata,available:true,observed_at:data.observed_at||data.update_time,until:Date.now()+300000});}catch{entries.set(key,{...metadata,available:false,message:'数据源暂不可用，不能据此认定无风险',until:Date.now()+30000});}})();entries.set(key,{...metadata,available:false,pending,until:Date.now()+300000});return pending;
 };
 for(const route of snapshot.routes||[]){
  const manual=['临时封闭','废弃'].includes(route.route_status);
  const previousManual=(snapshot.risks||[]).some(r=>r.active_key==='traffic:route:'+route.route_id&&r.source==='人工维护'&&r.status==='active');
  if(!manual&&previousManual)tasks.push(observeExternal(repository,'traffic',route,{available:true,status:'人工解除封闭',source:'人工维护',observed_at:new Date().toISOString()}));
  if(!external&&!manual)continue;
  const startDepot=(snapshot.depots||[]).find(d=>String(d.depot_id)===String(route.start_depot_id));const endDepot=(snapshot.depots||[]).find(d=>String(d.depot_id)===String(route.end_depot_id));if(!startDepot&&!endDepot)continue;
  tasks.push(run('traffic:'+route.route_id+':'+route.route_status,()=>fetchTraffic(route,{startDepot,endDepot}),'traffic',route));
 }
 if(external)for(const depot of snapshot.depots||[])tasks.push(run('weather:'+depot.depot_id,()=>fetchWeather(depot),'weather',depot));
 await Promise.all(tasks);
}

// 服务后台按间隔采集；与页面刷新共用缓存，避免重复消耗外部配额。
export function riskSourceStatus(repository,snapshot){
 const entries=cache.get(repository);if(!entries)return [];
 const depotIds=new Set((snapshot.depots||[]).map(d=>String(d.depot_id))),routeIds=new Set((snapshot.routes||[]).map(r=>String(r.route_id)));
 return [...entries.values()].filter(row=>row.kind==='weather'?depotIds.has(row.target_id):routeIds.has(row.target_id)).map(({kind,target_id,available,observed_at,message,until})=>({kind,target_id,available:available===true&&until>Date.now(),observed_at:observed_at||null,message:message||null}));
}
export function startRiskPolling(repository,{intervalMs=300000,onError=()=>{}}={}){
 if(repository.mode!=='mysql'||process.env.EXTERNAL_POLL_ENABLED==='false')return ()=>{};
 let busy=false,stopped=false;
 const run=async()=>{if(busy||stopped)return;busy=true;try{await refreshRiskSources(repository,await repository.getSnapshot(),{external:true});}catch(error){onError(error);}finally{busy=false;}};
 const timer=setInterval(run,Math.max(60000,intervalMs));timer.unref();void run();return ()=>{stopped=true;clearInterval(timer);};
}
