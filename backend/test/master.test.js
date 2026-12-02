import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/data/repository.js';
import { createOpenApi } from '../src/contracts/index.js';

// demo模式只读：2号写接口统一503并提示切换MySQL，读接口返回空集合而不是伪造成501。
test('2号模块：demo模式写入503、只读查询返回空、状态与文档同步', async t => {
  const repository = createRepository('demo');
  const server = createApp(repository).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await repository.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const login = async username => {
    const response = await fetch(base + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'GrainDemo123!' })
    });
    assert.equal(response.status, 200);
    return (await response.json()).data.token;
  };
  const tokens = { admin: await login('admin'), keeper: await login('keeper'), dispatcher: await login('dispatcher') };
  const call = async (who, method, path, body) => {
    const response = await fetch(base + '/api' + path, {
      method, headers: { Authorization: 'Bearer ' + tokens[who], 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, data: await response.json() };
  };
  const depot = { depot_code: 'TEST-01', depot_name: '测试库', area_code: '420100', longitude: 114, latitude: 30, total_capacity: '1000' };
  const flow = { inventory_id: '1', flow_type: 'out', quantity: '1.25', operation_time: '2026-11-30T10:00:00+08:00', request_id: 'request-test-001' };

  const writes = [
    ['admin', 'POST', '/depots', depot],
    ['admin', 'PUT', '/depots/1', depot],
    ['admin', 'DELETE', '/depots/4'],
    ['admin', 'POST', '/materials', { material_code: 'TEST-M', material_name: '测试品种' }],
    ['admin', 'PUT', '/materials/1', { material_code: 'WHEAT-01', material_name: '一级小麦' }],
    ['admin', 'DELETE', '/materials/2'],
    ['admin', 'POST', '/inventories', { depot_id: '1', material_id: '1' }],
    ['keeper', 'POST', '/stock-flows', flow],
    ['admin', 'PUT', '/inventory-thresholds/1', { min_quantity: '100.00' }],
    ['keeper', 'POST', '/stocktakes', { inventory_id: '1', actual_quantity: '1.00', reason: '演示模式', request_id: 'stocktake-demo-001' }],
    ['keeper', 'POST', '/stocktakes/1/confirm', undefined],
    ['dispatcher', 'POST', '/transfers', { source_inventory_id: '1', target_warehouse_id: '2', quantity: '1.00', request_id: 'transfer-demo-001' }],
    ['dispatcher', 'POST', '/transfers/1/dispatch', undefined],
    ['keeper', 'POST', '/transfers/1/receive', undefined],
    ['dispatcher', 'POST', '/transfers/1/cancel', undefined]
  ];
  for (const [who, method, path, body] of writes) {
    const response = await call(who, method, path, body);
    assert.equal(response.status, 503, who + ' ' + method + ' ' + path);
    assert.match(response.data.message, /mysql/i);
  }
  assert.equal((await call('keeper', 'POST', '/depots', depot)).status, 403);
  assert.equal((await call('admin', 'POST', '/stock-flows', flow)).status, 403);
  assert.equal((await call('dispatcher', 'POST', '/stock-flows', flow)).status, 403);
  // 盘存只给仓管，调拨创建/发运只给已授权调度员，收货只给仓管。
  assert.equal((await call('admin', 'POST', '/stocktakes', { inventory_id: '1', actual_quantity: '1.00', reason: '越权', request_id: 'stocktake-denied-001' })).status, 403);
  assert.equal((await call('dispatcher', 'POST', '/stocktakes', { inventory_id: '1', actual_quantity: '1.00', reason: '越权', request_id: 'stocktake-denied-002' })).status, 403);
  assert.equal((await call('keeper', 'POST', '/transfers', { source_inventory_id: '1', target_warehouse_id: '2', quantity: '1.00', request_id: 'transfer-denied-001' })).status, 403);
  assert.equal((await call('admin', 'POST', '/transfers', { source_inventory_id: '1', target_warehouse_id: '2', quantity: '1.00', request_id: 'transfer-denied-002' })).status, 403);

  const flows = await call('dispatcher', 'GET', '/stock-flows?page=1&page_size=10');
  assert.equal(flows.status, 200);
  assert.deepEqual(flows.data.data.items, []);
  assert.equal(flows.data.data.total, 0);
  assert.equal(flows.data.data.data_mode, 'demo');
  assert.equal((await call('dispatcher', 'GET', '/stock-flows/1')).status, 404);
  const thresholds = await call('dispatcher', 'GET', '/inventory-thresholds');
  assert.equal(thresholds.status, 200);
  assert.deepEqual(thresholds.data.data.items, []);
  assert.equal((await call('dispatcher', 'GET', '/stock-flows?depot_id=1&depot_id=2')).status, 400);

  const stocktakes = await call('keeper', 'GET', '/stocktakes?page=1&page_size=10');
  assert.equal(stocktakes.status, 200);
  assert.deepEqual(stocktakes.data.data.items, []);
  assert.equal((await call('keeper', 'GET', '/stocktakes/1')).status, 404);
  const transfers = await call('dispatcher', 'GET', '/transfers?page=1&page_size=10');
  assert.equal(transfers.status, 200);
  assert.deepEqual(transfers.data.data.items, []);
  assert.equal(transfers.data.data.summary.in_transit_quantity, 0);
  assert.equal((await call('dispatcher', 'GET', '/transfers/1')).status, 404);

  const openapi = createOpenApi();
  for (const path of ['/api/stock-flows', '/api/inventory-thresholds'])
    assert.notEqual(openapi.paths[path].get['x-implementation'], 'scaffold');
  for (const [path, method] of [['/api/stocktakes', 'get'], ['/api/stocktakes', 'post'], ['/api/stocktakes/{id}/confirm', 'post'],
    ['/api/transfers', 'get'], ['/api/transfers', 'post'], ['/api/transfers/{id}/dispatch', 'post'],
    ['/api/transfers/{id}/receive', 'post'], ['/api/transfers/{id}/cancel', 'post'],
    ['/api/stocktakes/{id}', 'get'], ['/api/transfers/{id}', 'get']])
    assert.equal(openapi.paths[path][method]['x-implementation'], 'implemented', path + ' ' + method);
  assert.equal(openapi.paths['/api/depots'].post['x-implementation'], 'implemented');
  assert.equal(openapi.paths['/api/depots'].post['x-permission'], 'master:write');
});
