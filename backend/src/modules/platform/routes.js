import {Router} from 'express';
import { resetRiskSources } from '../risks/collector.js';
import {fileURLToPath} from 'node:url';
import {asyncRoute,HttpError,ok} from '../../shared/http.js';
import {verifyPassword} from '../../shared/password.js';
import {normalizeRows,normalizeRow} from '../../data/writer.js';
import {createBackupStore} from './backups.js';
import {saveWarehouse} from './warehouses.js';
import {buildWarehouseMonitoring} from '../warehouse-monitoring/service.js';
export const defaultBackupDirectory=fileURLToPath(new URL('../../../../.local-backups/system/',import.meta.url));
const monitoringView=(warehouse,snapshot)=>{
 const threshold=snapshot.warehouseThresholds.find(row=>String(row.warehouse_id)===String(warehouse.warehouse_id));
 const {stock_quantity,monitoring_state,monitoring_reasons}=buildWarehouseMonitoring({warehouse,threshold,snapshot});
 return {...warehouse,stock_quantity,monitoring_state,monitoring_reasons};
};
export function platformRoutes(repository,auth,gate,{backupDirectory=defaultBackupDirectory,store=createBackupStore(repository,backupDirectory),auditOperation=async()=>{},gpsRuntime}={}){
 const router=Router();
 const ready=handler=>asyncRoute(async(req,res)=>{
  if(!repository.pool)throw new HttpError(503,'演示模式只读，此功能需要MySQL',{reason:'DEMO_READ_ONLY'});
  if(!await repository.hasFoundation())throw new HttpError(503,'请先执行 npm.cmd run db:migrate 完成多库多仓升级',{reason:'UPGRADE_REQUIRED'});
  return handler(req,res);
 });
 router.get('/system/foundation',asyncRoute(async(req,res)=>{
  const upgraded=!!await repository.hasFoundation?.();
  if(!upgraded)return ok(res,{upgraded:false,version:null,data_mode:repository.mode});
  const snapshot=await repository.getSnapshot();
  ok(res,{upgraded:true,version:'002_multi_depot_warehouse',enterprise:snapshot.enterprises[0],depots:snapshot.depots,warehouse_count:snapshot.warehouses.length,scope_depot_id:req.user.depot_id||null});
 }));
 router.get('/warehouses',ready(async(req,res)=>{
  const {depot_id,keyword,status}=req.query,page=Number(req.query.page||1),size=Number(req.query.page_size||20);
  const snapshot=await repository.getSnapshot();
  const rows=snapshot.warehouses.filter(w=>(!depot_id||String(w.depot_id)===depot_id)&&(!keyword||w.warehouse_name.includes(keyword)||w.warehouse_code.includes(keyword))&&(!status||w.status===status));
  ok(res,{items:rows.slice((page-1)*size,page*size).map(row=>monitoringView(row,snapshot)),total:rows.length,page,page_size:size,data_mode:repository.mode});
 }));
 router.get('/warehouses/:id',ready(async(req,res)=>{
  const snapshot=await repository.getSnapshot(),warehouse=snapshot.warehouses.find(w=>String(w.warehouse_id)===req.params.id);
  if(!warehouse)throw new HttpError(404,'仓房不存在或不在访问范围');
  ok(res,{...monitoringView(warehouse,snapshot),inventory:snapshot.inventories.filter(i=>String(i.warehouse_id)===req.params.id)});
 }));
 router.post('/warehouses',ready(async(req,res)=>ok(res,await saveWarehouse(repository,null,req.body))));
 router.put('/warehouses/:id',ready(async(req,res)=>{
  let before;
  const after=await saveWarehouse(repository,req.params.id,req.body,{onBefore:row=>{before=row;}});
  if(before?.status!==after.status)await auditOperation('warehouse.status_changed',req.user,{warehouse_id:req.params.id,before:before?.status,after:after.status});
  ok(res,after);
 }));
 router.delete('/warehouses/:id',ready(async(req,res)=>{
  const [rows]=await repository.pool.execute('SELECT warehouse_id FROM t_warehouse WHERE warehouse_id=?',[req.params.id]);
  if(!rows.length)throw new HttpError(404,'仓房不存在');
  try{await repository.pool.execute('DELETE FROM t_warehouse WHERE warehouse_id=?',[req.params.id]);}
  catch(e){if(e.code==='ER_ROW_IS_REFERENCED_2')throw new HttpError(409,'仓房仍被库存、粮情或业务引用，不能删除');throw e;}
  ok(res,{deleted:true});
 }));
 router.get('/users/:id/depot-access',ready(async(req,res)=>{
  const [users]=await repository.pool.execute('SELECT user_id FROM t_user WHERE user_id=?',[req.params.id]);if(!users.length)throw new HttpError(404,'用户不存在');
  const [rows]=await repository.pool.execute('SELECT user_id,depot_id FROM t_user_depot_access WHERE user_id=?',[req.params.id]);
  ok(res,{user_id:req.params.id,depot_id:rows.length?String(rows[0].depot_id):null});
 }));
 router.put('/users/:id/depot-access',ready(async(req,res)=>{
  let previous;
  const c=await repository.pool.getConnection();try{await c.beginTransaction();
   const [users]=await c.execute('SELECT role FROM t_user WHERE user_id=? FOR UPDATE',[req.params.id]);if(!users.length)throw new HttpError(404,'用户不存在');if(users[0].role!=='粮库管理员')throw new HttpError(409,'仅粮库管理员需要分配所属粮库');
   const [depots]=await c.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id=?',[req.body.depot_id]);if(!depots.length)throw new HttpError(404,'粮库不存在');
  const [[access]]=await c.execute('SELECT depot_id FROM t_user_depot_access WHERE user_id=?',[req.params.id]);previous=access?.depot_id??null;
  await c.execute('INSERT INTO t_user_depot_access(user_id,depot_id) VALUES(?,?) ON DUPLICATE KEY UPDATE depot_id=VALUES(depot_id)',[req.params.id,req.body.depot_id]);await c.commit();
  }catch(e){await c.rollback();throw e;}finally{c.release();}
  await auditOperation('user.depot_access_changed',req.user,{user_id:req.params.id,before:previous,after:req.body.depot_id});
  ok(res,{user_id:req.params.id,depot_id:req.body.depot_id});
 }));
 router.put('/users/:id/dispatch-access',ready(async(req,res)=>{
  const [rows]=await repository.pool.execute('SELECT role FROM t_user WHERE user_id=?',[req.params.id]);if(!rows.length)throw new HttpError(404,'用户不存在');if(rows[0].role!=='调度员')throw new HttpError(409,'仅调度员需要开通调拨办理权限');
  const [[access]]=await repository.pool.execute('SELECT enabled FROM t_user_dispatch_access WHERE user_id=?',[req.params.id]);
  await repository.pool.execute('INSERT INTO t_user_dispatch_access(user_id,enabled) VALUES(?,?) ON DUPLICATE KEY UPDATE enabled=VALUES(enabled)',[req.params.id,req.body.enabled?1:0]);
  await auditOperation('user.dispatch_access_changed',req.user,{user_id:req.params.id,before:Boolean(access?.enabled),after:req.body.enabled});
  ok(res,{user_id:req.params.id,enabled:req.body.enabled});
 }));
 router.get('/system/backups',ready(async(req,res)=>ok(res,{items:await store.list()})));
 router.get('/system/operations',ready(async(req,res)=>ok(res,{items:await store.events()})));
 router.post('/system/backups',ready(async(req,res)=>ok(res,await store.create(req.user))));
 router.get('/system/backups/:backup_id/download',ready(async(req,res)=>{
  const bundle=await store.load(req.params.backup_id);
  res.attachment('grain-backup-'+req.params.backup_id+'.json').type('application/json').send(JSON.stringify(bundle));
 }));
 router.post('/system/backups/:backup_id/restore',ready(async(req,res)=>{
  const user=await repository.findUserById(req.user.user_id);
  if(!verifyPassword(req.body.password,user?.password))throw new HttpError(403,'管理员密码不正确');
  const [[db]]=await repository.pool.query('SELECT DATABASE() AS name');
  if(req.body.confirm_database!==db.name)throw new HttpError(400,'确认的数据库名称不一致');
  const result=await gate.exclusive(req,async()=>{
   const restored=await store.restore(req.params.backup_id,req.user);
   resetRiskSources(repository);
   auth.clearSessions();
   const gps=await gpsRuntime?.afterRestore();
   return {...restored,...gps};
  });
  ok(res,result);
 }));
 return router;
}
