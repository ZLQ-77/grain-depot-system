import {assignPlan} from './plan.js';
import {Router} from 'express';
import {asyncRoute,ok} from '../../shared/http.js';
import {requireGpsSchema} from '../gps/schema.js';
import {journey} from '../gps/service.js';
import {config} from '../../config.js';
import {assignTask,getTask,listTasks} from './service.js';
export function transportRoutes(repository){
 const router=Router();
 const ready=handler=>asyncRoute(async(req,res)=>{await requireGpsSchema(repository);return handler(req,res);});
 router.post('/transport-plans',ready(async(req,res)=>{
  const result=await assignPlan(repository,req.user,req.body);res.set('Idempotency-Replayed',String(result.replayed));ok(res,result);
 }));
 router.get('/transport-tasks',ready(async(req,res)=>ok(res,await listTasks(repository,req.user,req.query))));
 router.post('/transport-tasks',ready(async(req,res)=>{
  const {task,replayed}=await assignTask(repository,req.user,req.body);
  res.set('Idempotency-Replayed',String(replayed));ok(res,task);
 }));
 router.get('/transport-tasks/:id',ready(async(req,res)=>{
  const task=await getTask(repository,req.user,req.params.id);
  ok(res,{...task,...await journey(repository,task,config.gps,{includeGeometry:req.query.geometry==='1',roadEstimate:req.query.road_estimate==='1'})});
 }));
 return router;
}
