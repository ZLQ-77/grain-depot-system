import {reviewRegistration} from './registration.js';
import { Router } from 'express';
import { asyncRoute, ok } from '../../shared/http.js';
import { listUsers, getUser, createUser, updateUser } from './service.js';
export function userRoutes(repository,auth,auditOperation=async()=>{}) {
  const router=Router();
  router.use(auth.allowRoles('系统管理员','企业管理员'));
  router.get('/',asyncRoute(async(req,res)=>ok(res,await listUsers(repository,req.query))));
  router.get('/:id',asyncRoute(async(req,res)=>ok(res,await getUser(repository,req.params.id))));
  router.post('/:id/review',asyncRoute(async(req,res)=>{const result=await reviewRegistration(repository,req.params.id,req.body,req.user);auth.revokeUser(req.params.id);ok(res,result);}));
  router.post('/',asyncRoute(async(req,res)=>ok(res,await createUser(repository,req.body))));
  router.put('/:id',asyncRoute(async(req,res)=>{
    const {id}=req.params;
    let before;
    const result=await updateUser(repository,id,req.body,req.user,{onBefore:row=>{before=row;}});
    if(req.body.password||req.body.status==='停用')auth.revokeUser(id);
    if(req.body.password)await auditOperation('user.password_reset',req.user,{user_id:id});
    if(before.role!==result.role||before.status!==result.status)
      await auditOperation('user.role_or_status_changed',req.user,{user_id:id,before:{role:before.role,status:before.status},after:{role:result.role,status:result.status}});
    ok(res,result);
  }));
  return router;
}
