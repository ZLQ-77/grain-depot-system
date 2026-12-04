import {Router} from 'express';
import {asyncRoute,HttpError,ok} from '../../shared/http.js';
import {apiDefinitions} from '../../contracts/definitions.js';
import {GPS_SCHEMA,requireGpsSchema} from './schema.js';
import {config} from '../../config.js';
import {startSimulation,controlSimulation,listTracking,getSimulation,processAlarm} from './service.js';
export function gpsRoutes(repository,runtime){
 const router=Router();
 router.get('/capabilities',asyncRoute(async(req,res)=>{
  let schemaReady=false,message='车辆定位基础结构已就绪';
  try{await requireGpsSchema(repository);schemaReady=true;}catch(error){if(error.status!==503)throw error;message=error.message;}
  const state=runtime.status();
  if(schemaReady&&!state.enabled)message='模拟开关未开启；仍可查看已有运输任务';
  else if(schemaReady&&!state.worker_registered)message='模拟引擎未注册；仍可查看已有运输任务';
  ok(res,{schema_version:GPS_SCHEMA.version,schema_ready:schemaReady,...state,data_mode:repository.mode,coordinate_system:'WGS84',default_time_scale:config.gps.default_time_scale,default_speed_kmh:config.gps.default_speed_kmh,stale_after_seconds:config.gps.stale_after_seconds,tick_interval_ms:config.gps.interval_ms,message,endpoints:apiDefinitions.filter(e=>e.path.startsWith('/gps/')||e.path.startsWith('/transport-tasks')).map(({method,path,owner,state})=>({method,path,owner,state}))});
 }));
 const ready=handler=>asyncRoute(async(req,res)=>{await requireGpsSchema(repository);return handler(req,res);});
 for(const kind of ['simulations','locations','alarms'])router.get('/'+kind,ready(async(req,res)=>ok(res,await listTracking(repository,req.user,req.query,kind))));
 router.get('/simulations/:id',ready(async(req,res)=>ok(res,await getSimulation(repository,req.user,req.params.id))));
 router.post('/simulations',asyncRoute(async(req,res)=>{
  await runtime.requireWritable();
  const {simulation,replayed}=await startSimulation(repository,req.user,req.body,config.gps);
  res.set('Idempotency-Replayed',String(replayed));ok(res,simulation);
 }));
 for(const action of ['pause','resume','stop'])router.post(`/simulations/:id/${action}`,ready(async(req,res)=>{
  if(action==='resume')await runtime.requireWritable();
  ok(res,await controlSimulation(repository,req.user,req.params.id,action,req.body,config.gps));
 }));
 router.post('/alarms/:id/process',ready(async(req,res)=>ok(res,await processAlarm(repository,req.user,req.params.id,req.body))));
 return router;
}
