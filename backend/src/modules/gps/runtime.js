import {requireGpsSchema} from './schema.js';
import {scopeContext} from '../platform/scope.js';
import {HttpError} from '../../shared/http.js';
export function createGpsRuntime({repository,maintenanceGate,settings,onError=()=>{},ensureReady=()=>requireGpsSchema(repository),clock=Date.now}){
 let worker=null,timer=null,pending=null,stopped=false,suspended=false,ready=false,lastError=null;
 const controller=new AbortController();
 function registerWorker(value){if(timer||pending)throw new Error('请在启动前注册GPS worker');if(!value||typeof value.tick!=='function')throw new Error('GPS worker需要tick方法');worker=value;}
 const status=()=>({enabled:settings.enabled,worker_registered:!!worker,scheduler_running:!!timer,suspended_after_restore:suspended,last_error:lastError});
 async function requireWritable(){
  if(!settings.enabled)throw new HttpError(503,'定位模拟开关尚未开启',{reason:'GPS_SIMULATION_DISABLED'});
  if(!worker)throw new HttpError(501,'定位模拟引擎待3号接入',{reason:'GPS_ENGINE_NOT_IMPLEMENTED',owner:'3号'});
  if(suspended)throw new HttpError(503,'数据库已还原，模拟已暂停；请负责人检查任务后重启后端',{reason:'GPS_RESTORE_PAUSED'});
  await ensureReady();
 }
 function tick(){
  if(stopped||suspended||!settings.enabled||repository.mode!=='mysql'||!worker||pending)return Promise.resolve(false);
  pending=maintenanceGate.runBackground(()=>scopeContext.run({},async()=>{
   if(stopped||suspended)return false;
   if(!ready){await ensureReady();ready=true;}
   await worker.tick({repository,settings,now_ms:clock(),signal:controller.signal});lastError=null;return true;
  })).catch(error=>{lastError=error.code||error.details?.reason||'GPS_TICK_FAILED';try{onError(error);}catch{}return false;}).finally(()=>{pending=null;});
  return pending;
 }
 function start(){if(!timer&&!stopped&&settings.enabled&&repository.mode==='mysql'&&worker){timer=setInterval(()=>{void tick();},settings.interval_ms);timer.unref?.();}return status();}
 async function stop(){stopped=true;if(timer)clearInterval(timer);timer=null;controller.abort();if(pending)await pending;}
 async function afterRestore(){
  suspended=true;ready=false;if(timer)clearInterval(timer);timer=null;
  try{
   await requireGpsSchema(repository,{force:true});
   // 暂停只影响模拟任务，不改运输单状态、库存或历史轨迹；任务仍占用 active_task_id。
   const [result]=await repository.pool.execute("UPDATE t_gps_simulation SET status='paused',last_tick_at=NULL,updated_at=NOW(),stop_reason=? WHERE status='running'",['数据库还原后暂停，等待人工确认']);
   await worker?.reset?.();return {gps_simulations_paused:result.affectedRows};
  }catch(error){if(error.details?.reason==='GPS_SCHEMA_NOT_READY'||error.details?.reason==='GPS_MYSQL_REQUIRED')return {gps_simulations_paused:0};return {gps_warning:'数据已还原，定位模拟已停止；暂停标记写入失败，请负责人检查任务'};}
 }
 return {registerWorker,start,stop,tick,status,requireWritable,afterRestore};
}
