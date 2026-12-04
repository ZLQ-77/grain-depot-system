import {Router} from 'express';
import {asyncRoute,HttpError,ok} from '../../shared/http.js';
import {apiDefinitions} from '../../contracts/definitions.js';
import {GPS_SCHEMA,requireGpsSchema} from './schema.js';
import {config} from '../../config.js';
export function gpsRoutes(repository,runtime){
 const router=Router();
 router.get('/capabilities',asyncRoute(async(req,res)=>{
  let schemaReady=false,message='基础结构就绪，业务接口按负责人继续实现';
  try{await requireGpsSchema(repository);schemaReady=true;}catch(error){if(error.status!==503)throw error;message=error.message;}
  const state=runtime.status();
  if(schemaReady&&!state.worker_registered)message='基础结构已就绪，模拟引擎待3号接入';
  ok(res,{schema_version:GPS_SCHEMA.version,schema_ready:schemaReady,...state,data_mode:repository.mode,coordinate_system:'WGS84',default_time_scale:config.gps.default_time_scale,tick_interval_ms:config.gps.interval_ms,message,endpoints:apiDefinitions.filter(e=>e.path.startsWith('/gps/')||e.path.startsWith('/transport-tasks')).map(({method,path,owner,state})=>({method,path,owner,state}))});
 }));
 for(const endpoint of apiDefinitions.filter(e=>e.path.startsWith('/gps/')&&e.state==='scaffold')){
  const route=endpoint.path.slice(4).replace(/\{(\w+)\}/g,':$1');
  router[endpoint.method](route,asyncRoute(async()=>{
   await requireGpsSchema(repository);
   if(endpoint.method!=='get')await runtime.requireWritable();
   throw new HttpError(501,'定位业务接口待3号实现',{owner:'3号',reason:'GPS_HANDLER_NOT_IMPLEMENTED'});
  }));
 }
 return router;
}
