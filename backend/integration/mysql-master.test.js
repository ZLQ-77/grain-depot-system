// 2号业务集成测试：真实MySQL临时库，验证主数据、出入库事务、幂等、阈值与库存告警。
// 运行：npm run test:mysql（需本地MySQL凭据，仅创建并清理本次临时库）
import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/data/repository.js';
import { hashPassword } from '../src/shared/password.js';
import { migrateDatabase } from '../scripts/migration-lib.js';
import { queryStockFlows, queryInventoryRows, queryInventoryThresholds } from '../src/modules/master/service.js';

test('2号：出入库同事务、幂等、库存不足、库容、最低阈值与告警恢复', async () => {
  const { database, connectionLimit, ...options } = config.db;
  const admin = await mysql.createConnection({ ...options, multipleStatements: true });
  const name = 'grain_master_' + Date.now() + '_' + randomBytes(4).toString('hex');
  let repository, server;
  try {
    await admin.query('CREATE DATABASE ' + mysql.escapeId(name) + ' CHARACTER SET utf8mb4');
    await admin.changeUser({ database: name });
    await admin.query(await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8'));
    await admin.query(await readFile(new URL('../../database/seed.sql', import.meta.url), 'utf8'));
    await migrateDatabase(admin, { backup: false, log: () => {} });
    for (const [id, username, realName, role] of [[1, 'admin', '系统管理员', '系统管理员'], [2, 'keeper', '粮库管理员', '粮库管理员']])
      await admin.execute('INSERT INTO t_user (user_id,username,password,real_name,role,status,create_time) VALUES (?,?,?,?,?,?,NOW())',
        [id, username, hashPassword('TestPass123!'), realName, role, '正常']);

    // repository内部按config.db建池，先把库名指向本次临时库，结束后还原。
    config.db.database = name;
    repository = createRepository('mysql');
    server = createApp(repository).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const baseUrl = 'http://127.0.0.1:' + server.address().port;

    const login = async username => {
      const response = await fetch(baseUrl + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'TestPass123!' })
      });
      assert.equal(response.status, 200);
      return (await response.json()).data.token;
    };
    const tokens = { admin: await login('admin'), keeper: await login('keeper') };
    const call = async (who, method, path, body) => {
      const response = await fetch(baseUrl + '/api' + path, {
        method, headers: { Authorization: 'Bearer ' + tokens[who], 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      return { status: response.status, replayed: response.headers.get('idempotency-replayed'), data: await response.json() };
    };
    const stock = async id => (await admin.execute('SELECT stock_quantity,available_quantity,storage_capacity FROM t_grain_inventory WHERE inventory_id=?', [id]))[0][0];
    const flowCount = async () => Number((await admin.execute('SELECT COUNT(*) AS total FROM t_stock_flow'))[0][0].total);

    // 主数据：创建、重复编码、容量不得小于已占用、删除保护
    const depot = { depot_code: 'TEST-01', depot_name: '测试粮库', area_code: '420100', longitude: 114.3, latitude: 30.5, total_capacity: '30000' };
    const created = await call('admin', 'POST', '/depots', depot);
    assert.equal(created.status, 200);
    assert.equal(typeof created.data.data.depot_id, 'string');
    const depotId = created.data.data.depot_id;
    assert.equal((await call('admin', 'POST', '/depots', depot)).status, 409);
    assert.equal((await call('admin', 'PUT', '/depots/1', { ...depot, depot_code: 'HB-WH-001', depot_name: '武汉示范粮库', total_capacity: '100' })).status, 409);
    assert.equal((await call('admin', 'DELETE', '/depots/1')).status, 409);
    assert.equal((await call('admin', 'DELETE', '/depots/4')).status, 200);
    assert.equal((await call('keeper', 'POST', '/depots', depot)).status, 403);

    // 零余额库存组合：不允许注入数量，组合唯一
    const inventory = await call('admin', 'POST', '/inventories', { depot_id: depotId, material_id: '1' });
    assert.equal(inventory.status, 200);
    assert.equal(Number(inventory.data.data.stock_quantity), 0);
    assert.equal((await call('admin', 'POST', '/inventories', { depot_id: depotId, material_id: '1' })).status, 409);
    assert.equal((await call('admin', 'POST', '/inventories', { depot_id: '999', material_id: '1' })).status, 404);
    assert.equal((await call('admin', 'DELETE', '/materials/1')).status, 409);

    // 出库：可用不足不改任何数据；正常出库库存与流水同事务
    const before = await stock(1);
    const flowBody = { inventory_id: '1', flow_type: 'out', quantity: '12.50', operation_time: '2026-11-30T10:00:00+08:00', request_id: 'flow-keeper-20261130-001' };
    const tooMuch = await call('keeper', 'POST', '/stock-flows', { ...flowBody, quantity: '99999.00', request_id: 'flow-keeper-20261130-999' });
    assert.equal(tooMuch.status, 409);
    assert.deepEqual(await stock(1), before);
    assert.equal(await flowCount(), 0);

    const out = await call('keeper', 'POST', '/stock-flows', flowBody);
    assert.equal(out.status, 200);
    assert.equal(out.replayed, 'false');
    assert.equal(Number(out.data.data.before_stock), 8000);
    assert.equal(Number(out.data.data.after_stock), 7987.5);
    assert.equal(out.data.data.operator_name, '粮库管理员');
    assert.equal(Number((await stock(1)).stock_quantity), 7987.5);
    // storage_capacity是已占用库容，出入库后等于新库存数
    assert.equal(Number((await stock(1)).storage_capacity), 7987.5);
    assert.equal(await flowCount(), 1);

    // 幂等：同请求重放不重复扣库；内容不同409
    const replay = await call('keeper', 'POST', '/stock-flows', flowBody);
    assert.equal(replay.status, 200);
    assert.equal(replay.replayed, 'true');
    assert.equal(replay.data.data.flow_id, out.data.data.flow_id);
    assert.equal(await flowCount(), 1);
    assert.equal(Number((await stock(1)).stock_quantity), 7987.5);
    assert.equal((await call('keeper', 'POST', '/stock-flows', { ...flowBody, quantity: '13.00' })).status, 409);
    // 备注不同也属于不同内容，不能当作重放
    assert.equal((await call('keeper', 'POST', '/stock-flows', { ...flowBody, remark: '换了内容' })).status, 409);

    // 入库：超出粮库总容量拒绝；正常入库恢复库存
    assert.equal((await call('keeper', 'POST', '/stock-flows', { ...flowBody, flow_type: 'in', quantity: '9000.00', request_id: 'flow-in-001' })).status, 409);
    const inbound = await call('keeper', 'POST', '/stock-flows', { ...flowBody, flow_type: 'in', quantity: '12.50', request_id: 'flow-in-002' });
    assert.equal(inbound.status, 200);
    assert.equal(Number((await stock(1)).stock_quantity), 8000);

    // 最低库存阈值：低于触发、等于解除
    const threshold = await call('admin', 'PUT', '/inventory-thresholds/1', { min_quantity: '8000.00' });
    assert.equal(threshold.status, 200);
    assert.equal(threshold.data.data.configured, true);
    assert.equal(threshold.data.data.is_low, false);
    assert.equal((await call('keeper', 'POST', '/stock-flows', { ...flowBody, quantity: '1.00', request_id: 'flow-out-003' })).status, 200);
    const active = (await admin.execute("SELECT trigger_value,latest_value,lower_limit_snapshot,status,active_key FROM t_alarm_event WHERE kind='stock' AND inventory_id=1"))[0];
    assert.equal(active.length, 1);
    assert.equal(active[0].status, 'active');
    assert.equal(active[0].active_key, 'stock:1');
    assert.equal(Number(active[0].lower_limit_snapshot), 8000);
    const listed = await call('admin', 'GET', '/inventory-thresholds?depot_id=1&material_id=1');
    assert.equal(listed.data.data.items[0].is_low, true);
    assert.equal((await call('keeper', 'POST', '/stock-flows', { ...flowBody, flow_type: 'in', quantity: '1.00', request_id: 'flow-in-004' })).status, 200);
    const recovered = (await admin.execute("SELECT status,active_key,recovered_at FROM t_alarm_event WHERE kind='stock' AND inventory_id=1"))[0];
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].status, 'recovered');
    assert.equal(recovered[0].active_key, null);
    assert.ok(recovered[0].recovered_at);
    assert.equal((await call('admin', 'GET', '/inventory-thresholds?depot_id=1&material_id=1')).data.data.items[0].is_low, false);

    // 流水查询：JOIN补粮库与品种，时间区间与分页
    const flows = await call('admin', 'GET', '/stock-flows?depot_id=1&material_id=1&start_time=2026-11-30T00:00:00%2B08:00&end_time=2026-12-01T00:00:00%2B08:00&page_size=2');
    assert.equal(flows.status, 200);
    assert.equal(flows.data.data.total, 4);
    assert.equal(flows.data.data.items.length, 2);
    assert.equal(flows.data.data.items[0].depot_id, '1');
    assert.equal(flows.data.data.items[0].material_id, '1');
    const effective = await call('admin','GET','/stock-flows?depot_id=1&material_id=1&time_basis=effective');
    assert.equal(effective.status,200);
    const [latestFlow, previousFlow] = effective.data.data.items;
    assert.ok(Date.parse(latestFlow.created_at) > Date.parse(previousFlow.created_at) ||
      (latestFlow.created_at === previousFlow.created_at && BigInt(latestFlow.flow_id) > BigInt(previousFlow.flow_id)));
    const beforeEffective = new Date(Date.parse(latestFlow.created_at)-1000).toISOString();
    const afterEffective = new Date(Date.parse(latestFlow.created_at)+1000).toISOString();
    const effectiveWindow = new URLSearchParams({depot_id:'1',time_basis:'effective',start_time:beforeEffective,end_time:afterEffective});
    const nearby = await call('admin','GET','/reports/stock-flows?'+effectiveWindow);
    assert.equal(nearby.status,200);
    assert.ok(nearby.data.data.items.some(row=>row.flow_id===latestFlow.flow_id));
    assert.equal((await call('admin', 'GET', '/stock-flows/999999')).status, 404);

    // 6号复用的不分页查询：流水全量、库存行含名称与阈值、阈值全量
    assert.equal((await queryStockFlows(repository, { depot_id: '1' })).length, 4);
    const reportRows = await queryInventoryRows(repository, { depot_id: '1' });
    assert.equal(reportRows.length, 2);
    assert.equal(reportRows[0].depot_name, '武汉示范粮库');
    assert.equal(reportRows[0].material_name, '一级小麦');
    assert.equal(reportRows[0].configured, true);
    assert.equal(reportRows[0].is_low, false);
    assert.equal((await queryInventoryThresholds(repository, { depot_id: '1' })).length, 2);

    // 并发入库：同一粮库两笔同时入库，不得突破总容量（REPEATABLE READ 旧快照会导致两笔都通过）
    const capDepot = await call('admin', 'POST', '/depots', { depot_code: 'TEST-CAP', depot_name: '并发库容库', area_code: '420100', longitude: 114.2, latitude: 30.4, total_capacity: '20000' });
    assert.equal(capDepot.status, 200);
    const capId = capDepot.data.data.depot_id;
    const capInventories = [];
    for (const materialId of ['1', '2']) {
      const created = await call('admin', 'POST', '/inventories', { depot_id: capId, material_id: materialId });
      assert.equal(created.status, 200);
      capInventories.push(created.data.data.inventory_id);
    }
    for (const [index, inventoryId] of capInventories.entries()) {
      const seed = await call('keeper', 'POST', '/stock-flows', {
        inventory_id: inventoryId, flow_type: 'in', quantity: '6000.00',
        operation_time: '2026-11-30T10:00:00+08:00', request_id: 'cap-seed-' + (index + 1)
      });
      assert.equal(seed.status, 200);
    }
    const concurrent = await Promise.all(capInventories.map((inventoryId, index) => call('keeper', 'POST', '/stock-flows', {
      inventory_id: inventoryId, flow_type: 'in', quantity: '5000.00',
      operation_time: '2026-11-30T10:00:00+08:00', request_id: 'cap-race-' + (index + 1)
    })));
    assert.equal(concurrent.filter(item => item.status === 200).length, 1, '只允许一笔入库成功');
    assert.equal(concurrent.filter(item => item.status === 409).length, 1, '另一笔必须因超库容被拒');
    const [capUsed] = await admin.execute('SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE depot_id=?', [capId]);
    assert.ok(Number(capUsed[0].total) <= 20000, '库存总量不得突破总容量');
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (repository) await repository.close();
    await admin.query('DROP DATABASE IF EXISTS ' + mysql.escapeId(name));
    await admin.end();
  }
});
