import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/data/repository.js';
test('HTTP登录、地图、分页、角色、注销和静态入口',async()=>{
  const repository=createRepository('demo');
  const app=createApp(repository);
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const request=(path,options={})=>fetch(base+path,options);
  const login=async username=>{
    const response=await request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'GrainDemo123!'})});
    assert.equal(response.status,200);
    return (await response.json()).data.token;
  };
  try{
    assert.equal((await request('/')).status,200);
    assert.equal((await request('/api/health')).status,200);
    assert.equal((await request('/api/gis/overview')).status,401);
    assert.equal((await request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"username":"admin","password":"wrong"}'})).status,401);
    const token=await login('dispatcher'), headers={Authorization:'Bearer '+token};
    const overview=await request('/api/gis/overview',{headers}); assert.equal(overview.status,200);
    assert.equal((await overview.json()).data.summary.depot_count,3);
    assert.equal((await request('/api/depots',{method:'POST',headers})).status,403);
    assert.equal((await request('/api/users',{headers})).status,403);
    const list=await request('/api/depots?page_size=2',{headers});
    assert.equal((await list.json()).data.items.length,2);
    assert.equal((await request('/api/depots?page=-1',{headers})).status,400);
    assert.equal((await request('/api/depots/999',{headers})).status,404);
    assert.equal((await request('/api/not-found',{headers})).status,404);
    const keeper=await login('admin');
    assert.equal((await request('/api/depots',{method:'POST',headers:{Authorization:'Bearer '+keeper,'Content-Type':'application/json'},body:JSON.stringify({"depot_code":"TEST-01","depot_name":"测试库","area_code":"420100","longitude":114,"latitude":30,"total_capacity":"1000"})})).status,501);
    const admin=await login('admin');
    assert.equal((await request('/api/users',{headers:{Authorization:'Bearer '+admin}})).status,501);
    assert.equal((await request('/api/auth/logout',{method:'POST',headers})).status,200);
    assert.equal((await request('/api/auth/me',{headers})).status,401);
    assert.equal((await request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'})).status,400);
  }finally{
    server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); await repository.close();
  }
});
