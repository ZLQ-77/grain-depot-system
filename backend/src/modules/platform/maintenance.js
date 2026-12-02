import {HttpError} from '../../shared/http.js';
export function createMaintenanceGate(){
 const active=new Set();let restoring=false;
 return {
  middleware(req,res,next){if(restoring)return next(new HttpError(503,'系统正在还原，请稍后重新登录',{reason:'MAINTENANCE'}));active.add(req);let done=false;const release=()=>{if(!done){done=true;active.delete(req);}};res.once('finish',release);res.once('close',release);next();},
  async runBackground(task,{rejectDuringRestore=false}={}){
   if(restoring){if(rejectDuringRestore)throw new HttpError(503,'系统正在还原，请稍后重新查询',{reason:'MAINTENANCE'});return;}
   const token=Symbol('background');active.add(token);
   try{return await task();}finally{active.delete(token);}
  },
  async exclusive(req,task){if(restoring)throw new HttpError(409,'已有还原任务');restoring=true;
   try{const deadline=Date.now()+10000;while([...active].some(r=>r!==req)){if(Date.now()>deadline)throw new HttpError(409,'仍有业务请求正在处理，请稍后重试');await new Promise(r=>setTimeout(r,25));}return await task();}
   finally{restoring=false;}
  }
 };
}
