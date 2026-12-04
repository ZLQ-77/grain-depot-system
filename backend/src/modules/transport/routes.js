import {Router} from 'express';
import {asyncRoute,HttpError} from '../../shared/http.js';
import {apiDefinitions} from '../../contracts/definitions.js';
import {requireGpsSchema} from '../gps/schema.js';
export function transportRoutes(repository){
 const router=Router();
 for(const endpoint of apiDefinitions.filter(e=>e.path.startsWith('/transport-tasks'))){
  const route=endpoint.path.replace(/\{(\w+)\}/g,':$1');
  router[endpoint.method](route,asyncRoute(async()=>{
   await requireGpsSchema(repository);
   throw new HttpError(501,'车辆与调拨关联接口待2号实现',{owner:'2号',reason:'TRANSPORT_HANDLER_NOT_IMPLEMENTED'});
  }));
 }
 return router;
}
