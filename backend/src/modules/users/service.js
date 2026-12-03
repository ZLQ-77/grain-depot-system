import {attachRegistrations,hasRegistration} from './registration.js';
import { HttpError } from '../../shared/http.js';
import { hashPassword } from '../../shared/password.js';
import { permissionsFor, permissionsForUser } from '../../shared/permissions.js';
import { demoUsers } from '../../data/demo.js';
import { parseTime } from '../gis/service.js';

// 显式列白名单：任何响应都不得包含密码或密码哈希。
const columns = 'user_id, username, real_name, role, phone, status, create_time';
export function publicUser(row) {
  return {user_id:String(row.user_id),username:row.username,real_name:row.real_name || '',
    role:row.role,phone:row.phone || '',status:row.status,
    create_time:row.create_time ? new Date(parseTime(row.create_time)).toISOString() : null,
    permissions:permissionsForUser(row),depot_id:row.depot_id||null,dispatch_enabled:row.dispatch_enabled??null};
}
export async function listUsers(repository,query={}) {
  const page=Number(query.page || 1), page_size=Number(query.page_size || 20);
  if(!repository.pool) {
    const keyword=(query.keyword || '').toLowerCase();
    const rows=demoUsers.filter(row=>(!query.role || row.role===query.role) && (!query.status || row.status===query.status) &&
      (!keyword || [row.username,row.real_name].some(v=>String(v || '').toLowerCase().includes(keyword))));
    return {items:rows.slice((page-1)*page_size,page*page_size).map(publicUser),total:rows.length,page,page_size,data_mode:repository.mode};
  }
  const where=[], values=[];
  for(const field of ['role','status']) if(query[field]) {where.push(field+' = ?');values.push(query[field]);}
  if(query.keyword) {where.push('(username LIKE ? OR real_name LIKE ?)');values.push('%'+query.keyword+'%','%'+query.keyword+'%');}
  const sql=where.length?' WHERE '+where.join(' AND '):'';
  const [[count]]=await repository.pool.execute('SELECT COUNT(*) AS total FROM t_user'+sql,values);
  const [rows]=await repository.pool.execute('SELECT '+columns+' FROM t_user'+sql+' ORDER BY user_id LIMIT ? OFFSET ?',[...values,page_size,(page-1)*page_size]);
  return {items:await attachRegistrations(repository,await Promise.all(rows.map(async row=>publicUser(await repository.findUserById(row.user_id))))),total:Number(count.total),page,page_size,data_mode:repository.mode};
}
export async function getUser(repository,id) {
  let row;
  if(!repository.pool) row=demoUsers.find(user=>String(user.user_id)===id);
  else {const [rows]=await repository.pool.execute('SELECT '+columns+' FROM t_user WHERE user_id = ?',[id]);row=rows[0];}
  if(!row) throw new HttpError(404,'用户不存在');
  return (await attachRegistrations(repository,[publicUser(await repository.findUserById(id))]))[0];
}
function writable(repository) {
  if(!repository.pool) throw new HttpError(503,'演示模式只读，请切换MySQL模式完成写入联调',{reason:'DEMO_READ_ONLY'});
}
export async function createUser(repository,body) {
  writable(repository);
  try {
    const [result]=await repository.pool.execute(
      'INSERT INTO t_user (username,password,real_name,role,phone,status,create_time) VALUES (?,?,?,?,?,?,NOW())',
      [body.username,hashPassword(body.password),body.real_name || '',body.role,body.phone || '',body.status || '正常']);
    return await getUser(repository,String(result.insertId));
  } catch(error) {
    if(error.code==='ER_DUP_ENTRY') throw new HttpError(409,'用户名已存在，请换一个用户名');
    throw error;
  }
}
export async function updateUser(repository,id,body,actor,{onBefore}={}) {
  writable(repository);
  const upgraded=await repository.hasFoundation?.();
  if(String(actor.user_id)===id && ((body.status&&body.status!=='正常') || (body.role && body.role!==actor.role)))
    throw new HttpError(409,'不能停用自己的账号或更改自己的角色');
  const connection=await repository.pool.getConnection();
  try {
    await connection.beginTransaction();
    // 统一锁定管理员，防止并发互相停用后系统失去所有管理员。
    const [admins]=await connection.query("SELECT user_id, role, status FROM t_user WHERE role IN ('系统管理员','企业管理员') ORDER BY user_id FOR UPDATE");
    if(!admins.some(user=>String(user.user_id)===String(actor.user_id) && user.status==='正常'))
      throw new HttpError(403,'当前账号已失去全局管理员权限，请重新登录');
    const [rows]=await connection.execute('SELECT '+columns+' FROM t_user WHERE user_id = ? FOR UPDATE',[id]);
    if(!rows.length) throw new HttpError(404,'用户不存在');
    if(rows[0].status==='待审核'&&body.status&&body.status!=='待审核'&&await hasRegistration(connection)){const [requests]=await connection.execute("SELECT user_id FROM t_user_registration WHERE user_id=? AND review_status='pending'",[id]);if(requests.length)throw new HttpError(409,'请使用岗位申请审核入口确认角色与范围');}
    const updates=[],values=[];
    for(const field of ['real_name','role','phone','status','password']) if(Object.hasOwn(body,field)) {
      updates.push(field+' = ?'); values.push(field==='password'?hashPassword(body[field]):body[field]);
    }
    if(!updates.length) throw new HttpError(400,'至少提供一个可修改字段');
    await connection.execute('UPDATE t_user SET '+updates.join(', ')+' WHERE user_id = ?',[...values,id]);
    const [updated]=await connection.execute('SELECT '+columns+' FROM t_user WHERE user_id = ?',[id]);
    let access={};
    if(upgraded){const [depots]=await connection.execute('SELECT depot_id FROM t_user_depot_access WHERE user_id=?',[id]);const [dispatch]=await connection.execute('SELECT enabled FROM t_user_dispatch_access WHERE user_id=?',[id]);access={depot_id:depots.length?String(depots[0].depot_id):null,dispatch_enabled:!!dispatch[0]?.enabled};}
    await connection.commit();
    onBefore?.(rows[0]);
    return publicUser({...updated[0],...access});
  } catch(error) {await connection.rollback();throw error;}
  finally {connection.release();}
}
