import { advanceSimulation,sweepStale } from './service.js';

export function createGpsWorker(){
 return {async tick({repository,settings,now_ms,signal}){
  const [rows]=await repository.pool.execute("SELECT simulation_id FROM t_gps_simulation WHERE status='running' ORDER BY simulation_id");
  const errors=[];
  for(const row of rows){
   if(signal.aborted)return;
   try{await advanceSimulation(repository,row.simulation_id,settings,now_ms,signal);}catch(error){errors.push(error);}
  }
  if(!signal.aborted)await sweepStale(repository,settings,now_ms,signal);
  if(errors.length)throw errors[0];
 }};
}
