import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/app.js';
import {createRepository} from '../src/data/repository.js';
test('公共注册校验身份注入、密码确认与只读模式；首页和后台入口均可访问',async t=>{
 const repository=createRepository('demo'),server=createApp(repository).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await repository.close();});
 const base='http://127.0.0.1:'+server.address().port;
 const call=body=>fetch(base+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const data={username:'new_member',real_name:'成员',password:'MemberPass123!',confirm_password:'MemberPass123!'};
 assert.equal((await call({...data,role:'系统管理员'})).status,400);
 assert.equal((await call({...data,confirm_password:'Different123!'})).status,400);
 assert.equal((await call({...data,password:'12345678',confirm_password:'12345678'})).status,400);
 assert.equal((await call(data)).status,503);
 const home=await fetch(base+'/');assert.equal(home.status,200);assert.match(await home.text(),/粮库管理/);
 assert.equal((await fetch(base+'/console.html')).status,200);
});
test('公共注册对连续请求限流，未登录也无法绕过注册限制',async t=>{
 const repository=createRepository('demo'),server=createApp(repository).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await repository.close();});
 const url='http://127.0.0.1:'+server.address().port+'/api/auth/register';
 for(let i=0;i<10;i++)assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,400);
 assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,429);
});
