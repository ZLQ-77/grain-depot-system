// 2号盘存/调拨集成测试：真实MySQL临时库，验证调账、调拨守恒、在途、越权与幂等。
// 运行：npm run test:mysql（仅创建并清理本次临时库，不碰正式库）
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
import { upgradeFoundation } from '../scripts/foundation-lib.js';
import { upgradeOperations } from '../scripts/operations-lib.js';

test('2号：盘存调账与调拨全流程，库存与流水一致', async () => {
  const { database, connectionLimit, ...options } = config.db;
  const admin = await mysql.createConnection({ ...options, multipleStatements: true });
  const name = 'grain_flow_' + Date.now() + '_' + randomBytes(4).toString('hex');
  let repository, server;
  try {
    await admin.query('CREATE DATABASE ' + mysql.escapeId(name) + ' CHARACTER SET utf8mb4');
    await admin.changeUser({ database: name });
    await admin.query(await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8'));
    await admin.query(await readFile(new URL('../../database/seed.sql', import.meta.url), 'utf8'));
    await migrateDatabase(admin, { backup: false, log: () => {} });
    await upgradeFoundation(admin, { backup: false, log: () => {} });
    await upgradeOperations(admin, { log: () => {} });

    const users = [
      [1, 'admin', '系统管理员', '系统管理员'],
      [2, 'keeper', '武汉仓管', '粮库管理员'],
      [3, 'keeper2', '宜昌仓管', '粮库管理员'],
      [4, 'dispatcher', '内部调度', '调度员'],
      [5, 'keeper3', '襄阳仓管', '粮库管理员']
    ];
    for (const [id, username, realName, role] of users)
      await admin.execute('INSERT INTO t_user (user_id,username,password,real_name,role,status,create_time) VALUES (?,?,?,?,?,?,NOW())',
        [id, username, hashPassword('TestPass123!'), realName, role, '正常']);
    await admin.execute('INSERT INTO t_user_depot_access (user_id,depot_id) VALUES (2,1),(3,2),(5,3)');
    await admin.execute('INSERT INTO t_user_dispatch_access (user_id,enabled) VALUES (4,1)');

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
      assert.equal(response.status, 200, username + ' 登录失败');
      return (await response.json()).data.token;
    };
    const tokens = {};
    for (const username of ['admin', 'keeper', 'keeper2', 'dispatcher', 'keeper3']) tokens[username] = await login(username);
    const call = async (who, method, path, body) => {
      const response = await fetch(baseUrl + '/api' + path, {
        method, headers: { Authorization: 'Bearer ' + tokens[who], 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      return { status: response.status, replayed: response.headers.get('idempotency-replayed'), data: await response.json() };
    };
    const stock = async id => (await admin.execute(
      'SELECT stock_quantity,available_quantity,storage_capacity,warehouse_id FROM t_grain_inventory WHERE inventory_id=?', [id]))[0][0];
    const totalStock = async () => Number((await admin.execute(
      'SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory'))[0][0].total);
    const flowCount = async () => Number((await admin.execute('SELECT COUNT(*) AS total FROM t_stock_flow'))[0][0].total);

    // 初始：库存1（武汉，一级小麦）8000吨，可用7600吨。
    assert.equal(Number((await stock(1)).stock_quantity), 8000);

    /* ---------- 盘亏：制单不动账，确认才调账 ---------- */
    const draft = await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '7950.00', reason: '实测短少50吨', request_id: 'stk-test-001'
    });
    assert.equal(draft.status, 200);
    assert.equal(draft.replayed, 'false');
    assert.equal(draft.data.data.status, 'draft');
    assert.equal(Number(draft.data.data.book_quantity), 8000, '账面数由后端按库存快照');
    assert.equal(Number(draft.data.data.difference_quantity), -50);
    assert.equal(draft.data.data.adjust_flow_id, null, '未确认前不得产生流水');
    assert.equal(Number((await stock(1)).stock_quantity), 8000, '制单不得改库存');
    const stocktakeId = draft.data.data.stocktake_id;
    assert.equal(draft.data.data.depot_name, '武汉粮库');
    assert.equal(draft.data.data.material_name, '一级小麦');
    assert.ok(draft.data.data.warehouse_name, '盘存单要带仓房名称');

    const replay = await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '7950.00', reason: '实测短少50吨', request_id: 'stk-test-001'
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.replayed, 'true');
    assert.equal(replay.data.data.stocktake_id, stocktakeId);
    assert.equal(await flowCount(), 0, '重放不得产生流水');

    assert.equal((await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '7900.00', reason: '实测短少50吨', request_id: 'stk-test-001'
    })).status, 409, '同request_id不同内容必须409');

    const beforeConfirmFlows = await flowCount();
    const confirmed = await call('keeper', 'POST', `/stocktakes/${stocktakeId}/confirm`);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.data.stocktake.status, 'confirmed');
    assert.ok(confirmed.data.data.flow_id, '盘亏必须生成调整流水');
    const afterLoss = await stock(1);
    assert.equal(Number(afterLoss.stock_quantity), 7950);
    assert.equal(Number(afterLoss.available_quantity), 7550);
    assert.equal(Number(afterLoss.storage_capacity), 7950, '已占用库容随库存赋值');
    assert.equal(await flowCount(), beforeConfirmFlows + 1);
    const [adjustFlow] = await admin.execute('SELECT flow_type,quantity FROM t_stock_flow WHERE request_id=?', [`STK-${stocktakeId}-ADJ`]);
    assert.equal(adjustFlow[0].flow_type, 'out');
    assert.equal(Number(adjustFlow[0].quantity), 50);
    const [adjustRef] = await admin.execute(
      "SELECT COUNT(*) AS n FROM t_business_flow_ref WHERE business_type='stocktake' AND business_id=? AND phase='adjustment'", [stocktakeId]);
    assert.equal(Number(adjustRef[0].n), 1, '盘存与流水必须一一对应');
    // 流水必须保留（否则库存账断链），但列表要带出业务类别，前端才能显示成盘亏调整而不是出库。
    const flowList = await call('keeper', 'GET', '/stock-flows?page_size=100');
    assert.equal(flowList.status, 200);
    const listed = flowList.data.data.items.find(item => item.request_id === `STK-${stocktakeId}-ADJ`);
    assert.ok(listed, '盘亏调整流水必须仍可在流水中查到');
    assert.equal(listed.business_type, 'stocktake', '列表需带出业务类别供前端区分显示');
    assert.equal(listed.flow_type, 'out', '库存方向仍为减少');
    assert.equal((await call('keeper', 'POST', `/stocktakes/${stocktakeId}/confirm`)).status, 409, '同一单不得反复调账');

    /* ---------- 确认前账面变化必须拒绝 ---------- */
    const stale = await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '7900.00', reason: '账面变化测试', request_id: 'stk-test-002'
    });
    assert.equal(stale.status, 200);
    const inflow = await call('keeper', 'POST', '/stock-flows', {
      inventory_id: '1', flow_type: 'in', quantity: '100.00',
      operation_time: new Date().toISOString(), request_id: 'flow-change-001'
    });
    assert.equal(inflow.status, 200);
    const refused = await call('keeper', 'POST', `/stocktakes/${stale.data.data.stocktake_id}/confirm`);
    assert.equal(refused.status, 409);
    assert.match(refused.data.message, /账面库存已变化/);
    assert.equal(Number((await stock(1)).stock_quantity), 8050, '被拒绝时不得调账');

    /* ---------- 盘盈：正向调账并写in流水 ---------- */
    const gain = await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '8070.00', reason: '实测多出20吨', request_id: 'stk-test-003'
    });
    assert.equal(gain.status, 200);
    const gainConfirmed = await call('keeper', 'POST', `/stocktakes/${gain.data.data.stocktake_id}/confirm`);
    assert.equal(gainConfirmed.status, 200);
    assert.equal(Number((await stock(1)).stock_quantity), 8070);
    const [gainFlow] = await admin.execute('SELECT flow_type,quantity FROM t_stock_flow WHERE request_id=?',
      [`STK-${gain.data.data.stocktake_id}-ADJ`]);
    assert.equal(gainFlow[0].flow_type, 'in');
    assert.equal(Number(gainFlow[0].quantity), 20);

    // 仓管只能盘本库库存
    assert.equal((await call('keeper2', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '1.00', reason: '越权测试', request_id: 'stk-scope-001'
    })).status, 403);
    assert.equal((await call('admin', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '1.00', reason: '无权限测试', request_id: 'stk-scope-002'
    })).status, 403, '管理员没有盘存权限');

    /* ---------- 调拨：同仓拒绝、跨库全流程守恒 ---------- */
    const source = await stock(1);
    assert.equal((await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: String(source.warehouse_id), quantity: '10.00', request_id: 'trf-same-001'
    })).status, 409, '同仓调拨必须拒绝');

    const warehouses2 = await call('admin', 'GET', '/warehouses?depot_id=2&page_size=100');
    const targetWarehouse = warehouses2.data.data.items.find(item => item.warehouse_code === 'RESERVE-2');
    assert.ok(targetWarehouse, '宜昌预留仓应存在');

    const totalBefore = await totalStock();
    const transfer = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: targetWarehouse.warehouse_id, quantity: '1000.00',
      request_id: 'trf-test-001', remark: '武汉调宜昌'
    });
    assert.equal(transfer.status, 200);
    assert.equal(transfer.replayed, 'false');
    assert.equal(transfer.data.data.status, 'draft');
    assert.equal(transfer.data.data.source_depot_name, '武汉粮库');
    assert.equal(transfer.data.data.target_depot_name, '宜昌粮库');
    assert.equal(transfer.data.data.material_name, '一级小麦');
    const transferId = transfer.data.data.transfer_id;

    const transferReplay = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: targetWarehouse.warehouse_id, quantity: '1000.00',
      request_id: 'trf-test-001', remark: '武汉调宜昌'
    });
    assert.equal(transferReplay.status, 200);
    assert.equal(transferReplay.replayed, 'true');
    assert.equal(transferReplay.data.data.transfer_id, transferId);

    assert.equal((await call('keeper', 'POST', `/transfers/${transferId}/dispatch`)).status, 403, '仓管不能发运');
    assert.equal((await call('keeper2', 'POST', `/transfers/${transferId}/dispatch`)).status, 403);

    const dispatched = await call('dispatcher', 'POST', `/transfers/${transferId}/dispatch`);
    assert.equal(dispatched.status, 200);
    assert.equal(dispatched.data.data.transfer.status, 'in_transit');
    assert.ok(dispatched.data.data.transfer.dispatch_flow_id);
    const afterDispatch = await stock(1);
    assert.equal(Number(afterDispatch.stock_quantity), 7070);
    assert.equal(Number(afterDispatch.available_quantity), 6670);
    assert.equal((await call('dispatcher', 'POST', `/transfers/${transferId}/dispatch`)).status, 409, '不得重复发运');

    const scoped = await call('keeper', 'GET', '/transfers?depot_id=1&page_size=100');
    assert.equal(scoped.status, 200);
    assert.equal(Number(scoped.data.data.summary.in_transit_quantity), 1000, '在途量按in_transit单据汇总');
    assert.equal(await totalStock(), totalBefore - 1000, '发运后在途不计入在库量');

    assert.equal((await call('keeper', 'POST', `/transfers/${transferId}/receive`)).status, 403, '非目标库不得收货');
    const received = await call('keeper2', 'POST', `/transfers/${transferId}/receive`);
    assert.equal(received.status, 200);
    assert.equal(received.data.data.transfer.status, 'received');
    assert.ok(received.data.data.transfer.receipt_flow_id);
    const targetStock = await stock(received.data.data.target_inventory_id);
    assert.equal(Number(targetStock.stock_quantity), 1000);
    assert.equal(await totalStock(), totalBefore, '收货后企业总量必须守恒');
    assert.equal((await call('keeper2', 'POST', `/transfers/${transferId}/receive`)).status, 409, '不得重复收货');
    assert.equal((await call('dispatcher', 'GET', '/transfers?depot_id=2&page_size=100')).data.data.summary.in_transit_quantity, 0);

    /* ---------- 取消与库存不足 ---------- */
    const cancellable = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: targetWarehouse.warehouse_id, quantity: '1.00', request_id: 'trf-cancel-001'
    });
    assert.equal(cancellable.status, 200);
    const cancelled = await call('dispatcher', 'POST', `/transfers/${cancellable.data.data.transfer_id}/cancel`);
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.data.status, 'cancelled');
    assert.equal((await call('dispatcher', 'POST', `/transfers/${cancellable.data.data.transfer_id}/cancel`)).status, 409);
    assert.equal((await call('dispatcher', 'POST', `/transfers/${cancellable.data.data.transfer_id}/dispatch`)).status, 409);

    const available = Number((await stock(1)).available_quantity);
    const tooMuch = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: targetWarehouse.warehouse_id,
      quantity: (available + 1).toFixed(2), request_id: 'trf-short-001'
    });
    assert.equal(tooMuch.status, 200, '创建草稿只登记，不预扣库存');
    const shortDispatch = await call('dispatcher', 'POST', `/transfers/${tooMuch.data.data.transfer_id}/dispatch`);
    assert.equal(shortDispatch.status, 409);
    assert.match(shortDispatch.data.message, /可用库存不足/);
    assert.equal(Number((await stock(1)).stock_quantity), 7070, '发运失败不得扣减库存');

    /* ---------- 目标仓容量：发运前预检查直接拦住 ---------- */
    const warehouses3 = await call('admin', 'GET', '/warehouses?depot_id=3&page_size=100');
    const smallWarehouse = warehouses3.data.data.items.find(item => item.warehouse_code === 'RESERVE-3');
    assert.ok(smallWarehouse);
    const overCapacity = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: smallWarehouse.warehouse_id, quantity: '5500.00', request_id: 'trf-cap-001'
    });
    assert.equal(overCapacity.status, 200);
    const overDispatch = await call('dispatcher', 'POST', `/transfers/${overCapacity.data.data.transfer_id}/dispatch`);
    assert.equal(overDispatch.status, 409, '明显超过目标仓容量的调拨不得发运');
    assert.match(overDispatch.data.message, /目标仓房剩余容量不足/);
    assert.equal(Number((await stock(1)).stock_quantity), 7070, '预检查失败不得扣库存');
    assert.equal((await call('dispatcher', 'GET', `/transfers/${overCapacity.data.data.transfer_id}`)).data.data.status, 'draft');

    /* ---------- 列表与权限收口 ---------- */
    assert.equal((await call('admin', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: targetWarehouse.warehouse_id, quantity: '1.00', request_id: 'trf-admin-001'
    })).status, 403, '管理员没有调拨权限');

    const stocktakes = await call('keeper', 'GET', '/stocktakes?page_size=100');
    assert.equal(stocktakes.status, 200);
    assert.ok(stocktakes.data.data.items.every(item => item.depot_id === '1'), '仓管只能看到本库盘存单');
    assert.equal((await call('keeper2', 'GET', `/stocktakes/${stocktakeId}`)).status, 403, '不得查看其他粮库盘存单');

    const transfers = await call('keeper', 'GET', '/transfers?page_size=100');
    assert.equal(transfers.status, 200);
    assert.ok(transfers.data.data.items.every(item => item.source_depot_id === '1' || item.target_depot_id === '1'));
    assert.equal((await call('keeper', 'GET', `/transfers/${transferId}`)).status, 200, '调出库仓管可见本库相关单据');
    assert.equal((await call('keeper3', 'GET', `/transfers/${transferId}`)).status, 403, '两端都与本库无关时不可见');

    // 每一条库存变动都必须能在流水中找到，且盘存/调拨流水都有单据关联。
    const [[flowSum]] = await admin.execute('SELECT COUNT(*) AS n FROM t_stock_flow');
    const [[refSum]] = await admin.execute('SELECT COUNT(*) AS n FROM t_business_flow_ref');
    // 盘亏、盘盈、正常调拨发运、正常调拨收货；失败或取消的单据不产生关联流水
    assert.equal(Number(refSum.n), 4, '每笔成功调账或调拨动作各一条关联流水');
    assert.ok(Number(flowSum.n) >= Number(refSum.n));
  } finally {
    config.db.database = database;
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (repository) await repository.close();
    await admin.query('DROP DATABASE IF EXISTS ' + mysql.escapeId(name));
    await admin.end();
  }
});
