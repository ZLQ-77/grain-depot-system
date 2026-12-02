import {HttpError} from '../../shared/http.js';
import {withTransaction} from '../../data/writer.js';
import {hashPassword} from '../../shared/password.js';
export async function hasRegistration(connection){const [rows]=await connection.execute("SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='t_user_registration'");return rows.length===1;}
async function ready(connection){if(!await hasRegistration(connection))throw new HttpError(503,'请先运行 db:migrate 升级注册申请功能',{reason:'UPGRADE_REQUIRED'});}
export async function createRegistration(repository,body){
 try{return await withTransaction(repository,async connection=>{
  await ready(connection);const role=body.requested_role||'调度员';if(!['粮库管理员','调度员'].includes(role))throw new HttpError(400,'只能申请粮库管理员或调度员');
  const depot=body.requested_depot_id||null;
  if(role==='粮库管理员'&&!depot)throw new HttpError(400,'请选择申请管理的粮库',{fields:{requested_depot_id:'必选'}});
  if(role==='调度员'&&depot)throw new HttpError(400,'调度员不按单个粮库申请');
  if(depot){const [rows]=await connection.execute("SELECT depot_id FROM t_grain_depot WHERE depot_id=? AND status='正常'",[depot]);if(!rows.length)throw new HttpError(400,'申请粮库不存在或不可用');}
  const [result]=await connection.execute("INSERT INTO t_user(username,password,real_name,phone,role,status,create_time) VALUES(?,?,?,?,'调度员','待审核',NOW())",[body.username,hashPassword(body.password),body.real_name.trim(),(body.phone||'').trim()]);
  await connection.execute("INSERT INTO t_user_registration(user_id,requested_role,requested_depot_id,request_note,created_at) VALUES(?,?,?,?,NOW())",[result.insertId,role,depot,(body.request_note||'').trim()]);
  return {username:body.username,role:'调度员',status:'待审核',requested_role:role,requested_depot_id:depot};
 });}catch(error){if(error.code==='ER_DUP_ENTRY')throw new HttpError(409,'用户名已存在，请换一个用户名');throw error;}
}
export async function attachRegistrations(repository,users){
 if(!repository.pool||!users.length||!await hasRegistration(repository.pool))return users;
 const ids=users.map(u=>u.user_id);const [rows]=await repository.pool.execute('SELECT r.*,d.depot_name AS requested_depot_name,u.real_name AS reviewer_name FROM t_user_registration r LEFT JOIN t_grain_depot d ON d.depot_id=r.requested_depot_id LEFT JOIN t_user u ON u.user_id=r.reviewed_by WHERE r.user_id IN ('+ids.map(()=>'?').join(',')+')',ids);
 return users.map(user=>{const row=rows.find(r=>String(r.user_id)===String(user.user_id));return {...user,registration:row?{requested_role:row.requested_role,requested_depot_id:row.requested_depot_id==null?null:String(row.requested_depot_id),requested_depot_name:row.requested_depot_name,request_note:row.request_note,review_status:row.review_status,reviewed_by:row.reviewed_by==null?null:String(row.reviewed_by),reviewer_name:row.reviewer_name,reviewed_at:row.reviewed_at,review_note:row.review_note,approved_role:row.approved_role,approved_depot_id:row.approved_depot_id==null?null:String(row.approved_depot_id)}:null};});
}
export async function reviewRegistration(repository,id,body,actor){
 const upgraded=await repository.hasFoundation?.();
 return withTransaction(repository,async connection=>{
  await ready(connection);
  const [admins]=await connection.query("SELECT user_id,status FROM t_user WHERE role='系统管理员' ORDER BY user_id FOR UPDATE");if(!admins.some(u=>String(u.user_id)===String(actor.user_id)&&u.status==='正常'))throw new HttpError(403,'管理员身份已失效');
  const [users]=await connection.execute('SELECT user_id,status FROM t_user WHERE user_id=? FOR UPDATE',[id]);if(!users.length)throw new HttpError(404,'用户不存在');
  const [rows]=await connection.execute('SELECT * FROM t_user_registration WHERE user_id=? FOR UPDATE',[id]);const request=rows[0];if(!request)throw new HttpError(404,'没有岗位注册申请');if(request.review_status!=='pending'||users[0].status!=='待审核')throw new HttpError(409,'该申请已处理或账号状态已变化，请刷新');
  if(!['approve','reject'].includes(body.action))throw new HttpError(400,'审核动作无效');
  const note=(body.review_note||'').trim();if(body.action==='reject'&&!note)throw new HttpError(400,'驳回时请填写原因');
  let role=null,depot=null;
  if(body.action==='approve'){
   role=body.role||request.requested_role;if(!['粮库管理员','调度员'].includes(role))throw new HttpError(400,'注册申请不能批准为系统管理员');
   depot=body.depot_id||(role==='粮库管理员'?request.requested_depot_id:null);
   if(role==='粮库管理员'){if(!upgraded)throw new HttpError(503,'请先升级多粮库权限功能');const [depots]=await connection.execute("SELECT depot_id FROM t_grain_depot WHERE depot_id=? AND status='正常'",[depot]);if(!depots.length)throw new HttpError(400,'请选择有效的所属粮库');if(body.dispatch_enabled)throw new HttpError(400,'粮库管理员不能开通调度员发运权限');}
   else if(body.depot_id)throw new HttpError(400,'调度员不分配单库范围');
   if(body.dispatch_enabled&&!upgraded)throw new HttpError(503,'请先升级调拨权限功能');
   await connection.execute("UPDATE t_user SET role=?,status='正常' WHERE user_id=?",[role,id]);
   if(upgraded){await connection.execute('DELETE FROM t_user_depot_access WHERE user_id=?',[id]);await connection.execute('DELETE FROM t_user_dispatch_access WHERE user_id=?',[id]);
    if(role==='粮库管理员')await connection.execute('INSERT INTO t_user_depot_access(user_id,depot_id) VALUES(?,?)',[id,depot]);
    else await connection.execute('INSERT INTO t_user_dispatch_access(user_id,enabled) VALUES(?,?)',[id,body.dispatch_enabled?1:0]);
   }
  }else await connection.execute("UPDATE t_user SET status='停用' WHERE user_id=?",[id]);
  await connection.execute('UPDATE t_user_registration SET review_status=?,reviewed_by=?,reviewed_at=NOW(),review_note=?,approved_role=?,approved_depot_id=? WHERE user_id=?',[body.action==='approve'?'approved':'rejected',actor.user_id,note,role,depot,id]);
  return {user_id:String(id),review_status:body.action==='approve'?'approved':'rejected',role,depot_id:depot==null?null:String(depot)};
 });
}
