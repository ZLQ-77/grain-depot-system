import {upgradeRegistration} from '../scripts/registration-upgrade.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {config} from '../src/config.js';
import {createApp} from '../src/app.js';
import {createRepository} from '../src/data/repository.js';
import {hashPassword,verifyPassword} from '../src/shared/password.js';

test('用户管理MySQL：查询、新增、密码重置、启停用、角色即时生效与管理员保护',async()=>{
 const {database,connectionLimit,...options}=config.db;
 const db=await mysql.createConnection({...options,multipleStatements:true});
 const name='grain_users_'+Date.now()+'_'+randomBytes(4).toString('hex');
 let repository,server;
 try {
  await db.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4');
  await db.changeUser({database:name});
  await db.query(await readFile(new URL('../../database/schema.sql',import.meta.url),'utf8'));
  await db.execute("INSERT INTO t_user (username,password,real_name,role,status,create_time) VALUES (?,?,?,'系统管理员','正常',NOW())",['admin',hashPassword('TestPass123!'),'测试管理员']);
  await upgradeRegistration(db,{log:()=>{}});
  config.db.database=name; repository=createRepository('mysql');
  server=createApp(repository).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port+'/api';
  const login=async(username,password='TestPass123!')=>{
   const res=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
   return {status:res.status,...await res.json()};
  };
  const admin=await login('admin');assert.equal(admin.status,200);
  const call=async(method,path,body,token=admin.data.token)=>{
   const res=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:res.status,...await res.json()};
  };
  const newUser={username:'test_keeper',password:'UserPass123!',real_name:'测试仓管',role:'粮库管理员',phone:'13800000000',status:'正常'};
  const created=await call('POST','/users',newUser);assert.equal(created.status,200);const id=created.data.user_id;
  assert.equal(created.data.password,undefined);assert.ok(created.data.permissions.includes('stock-flow:create'));
  assert.equal((await call('POST','/users',newUser)).status,409);
  assert.equal((await call('POST','/users',{...newUser,username:'shortpass',password:'123'})).status,400);
  const list=await call('GET','/users?keyword='+encodeURIComponent('测试仓管')+'&role='+encodeURIComponent('粮库管理员')+'&page_size=1');
  assert.equal(list.data.total,1);assert.equal(list.data.items[0].phone,'13800000000');assert.equal(list.data.items[0].status,'正常');
  assert.equal(JSON.stringify(list).includes('scrypt$'),false);
  const [[stored]]=await db.execute('SELECT password FROM t_user WHERE user_id=?',[id]);
  assert.ok(verifyPassword(newUser.password,stored.password));assert.notEqual(stored.password,newUser.password);
  const session=await login('test_keeper','UserPass123!');assert.equal(session.status,200);
  assert.equal((await call('GET','/users',undefined,session.data.token)).status,403);
  assert.equal((await call('PUT','/users/'+id,{status:'停用'})).status,200);
  assert.equal((await call('GET','/auth/me',undefined,session.data.token)).status,401);
  assert.equal((await login('test_keeper','UserPass123!')).status,401);
  assert.equal((await call('PUT','/users/'+id,{status:'正常',password:'ResetPass123!',role:'系统管理员'})).status,200);
  assert.equal((await login('test_keeper','UserPass123!')).status,401);
  const reset=await login('test_keeper','ResetPass123!');assert.equal(reset.status,200);
  assert.equal((await call('GET','/users',undefined,reset.data.token)).status,200);
  assert.equal((await call('PUT','/users/'+id,{role:'调度员'})).status,200);
  assert.equal((await call('GET','/users',undefined,reset.data.token)).status,403);
  assert.equal((await call('PUT','/users/1',{status:'停用'})).status,409);
  assert.equal((await call('PUT','/users/1',{role:'调度员'})).status,409);
  assert.equal((await call('PUT','/users/'+id,{})).status,400);
  assert.equal((await call('PUT','/users/'+id,{username:'rename'})).status,400);
  assert.equal((await call('GET','/users/999999')).status,404);
  assert.equal((await call('PUT','/users/999999',{status:'停用'})).status,404);
  assert.equal((await call('DELETE','/users/'+id)).status,404);

  const signup=async body=>{
    const response=await fetch(base+'/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:response.status,...await response.json()};
  };
  const registration={username:'new_member',real_name:'新成员',phone:'',password:'MemberPass123!',confirm_password:'MemberPass123!'};
  assert.equal((await signup({...registration,confirm_password:'DifferentPass123!'})).status,400);
  assert.equal((await signup({...registration,role:'系统管理员'})).status,400);
  assert.equal((await signup({...registration,password:'12345678',confirm_password:'12345678'})).status,400);
  assert.equal((await signup({...registration,username:'bad name'})).status,400);
  const registered=await signup(registration);assert.equal(registered.status,200);assert.equal(registered.data.role,'调度员');
  assert.equal((await signup(registration)).status,409);
  const pendingLogin=await login('new_member','MemberPass123!');assert.equal(pendingLogin.status,401);assert.match(pendingLogin.message,/审核/);
  const pending=(await call('GET','/users?keyword=new_member')).data.items[0];assert.equal(pending.status,'待审核');
  assert.equal((await call('POST','/users/'+pending.user_id+'/review',{action:'approve'})).status,200);
  const signedIn=await login('new_member','MemberPass123!');assert.equal(signedIn.status,200);
  assert.equal(signedIn.data.user.role,'调度员');assert.ok(!signedIn.data.user.permissions.includes('user:write'));
  assert.equal((await call('GET','/users',undefined,signedIn.data.token)).status,403);
  assert.equal((await call('GET','/auth/me',undefined,signedIn.data.token)).status,200);

 } finally {
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
  if(repository)await repository.close();
  config.db.database=database;
  if(/^grain_users_\d+_[a-f0-9]{8}$/.test(name)) await db.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));
  await db.end();
 }
});
