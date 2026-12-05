// 一致性回归测试：并发幂等、容量双向约束、发运前预检查、事务回滚、作废审计与列表筛选。
// 运行：npm run test:mysql（仅创建并清理本次临时库）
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

test('一致性：并发幂等、容量双向、预检查、回滚与作废审计', async () => {
  const { database, connectionLimit, ...options } = config.db;
  const admin = await mysql.createConnection({ ...options, multipleStatements: true });
  const name = 'grain_consistency_' + Date.now() + '_' + randomBytes(4).toString('hex');
  let repository, server;
  try {
    await admin.query('CREATE DATABASE ' + mysql.escapeId(name) + ' CHARACTER SET utf8mb4');
    await admin.changeUser({ database: name });
    await admin.query(await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8'));
    await admin.query(await readFile(new URL('../../database/seed.sql', import.meta.url), 'utf8'));
    await migrateDatabase(admin, { backup: false, log: () => {} });
    await upgradeFoundation(admin, { backup: false, log: () => {} });
    await upgradeOperations(admin, { log: () => {} });

    for (const [id, username, realName, role] of [
      [1, 'admin', '系统管理员', '系统管理员'],
      [2, 'keeper', '武汉仓管', '粮库管理员'],
      [3, 'keeper2', '宜昌仓管', '粮库管理员'],
      [4, 'dispatcher', '内部调度', '调度员'],
      [5, 'keeper3', '襄阳仓管', '粮库管理员']
    ])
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
      'SELECT stock_quantity,available_quantity,storage_capacity FROM t_grain_inventory WHERE inventory_id=?', [id]))[0][0];
    const warehouse = async code => (await call('admin', 'GET', '/warehouses?page_size=100')).data.data.items
      .find(item => item.warehouse_code === code);

    const reserve1 = await warehouse('RESERVE-1');
    const reserve2 = await warehouse('RESERVE-2');
    const reserve3 = await warehouse('RESERVE-3');
    assert.ok(reserve1 && reserve2 && reserve3);

    /* ---------- 1. 并发同 request_id：不得出现500，同内容全部重放 ---------- */
    const concurrentBody = {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id,
      quantity: '10.00', request_id: 'trf-concurrent-001', remark: '并发同内容'
    };
    const burst = await Promise.all(Array.from({ length: 5 }, () => call('dispatcher', 'POST', '/transfers', concurrentBody)));
    assert.deepEqual(burst.map(item => item.status), [200, 200, 200, 200, 200], '并发重试不能变成500');
    assert.equal(burst.filter(item => item.replayed === 'false').length, 1, '只允许一条真正新建');
    assert.equal(burst.filter(item => item.replayed === 'true').length, 4);
    assert.equal(new Set(burst.map(item => item.data.data.transfer_id)).size, 1, '必须返回同一张单据');
    const concurrentId = burst[0].data.data.transfer_id;
    assert.equal((await call('dispatcher', 'POST', '/transfers', { ...concurrentBody, quantity: '11.00' })).status, 409,
      '同request_id不同内容必须409');

    const stocktakeBurst = await Promise.all(Array.from({ length: 3 }, () => call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '8000.00', reason: '并发制单', request_id: 'stk-concurrent-001'
    })));
    assert.deepEqual(stocktakeBurst.map(item => item.status), [200, 200, 200]);
    assert.equal(stocktakeBurst.filter(item => item.replayed === 'false').length, 1);
    assert.equal(new Set(stocktakeBurst.map(item => item.data.data.stocktake_id)).size, 1);

    /* ---------- 2. 粮库总容量与仓房分配容量双向约束 ---------- */
    const depot = (await call('admin', 'GET', '/depots/1')).data.data;
    const allocated = (await call('admin', 'GET', '/warehouses?depot_id=1&page_size=100')).data.data.items
      .reduce((sum, item) => sum + Number(item.total_capacity), 0);
    assert.equal(allocated, 20000, '武汉两个仓房分配容量合计20000');
    const shrink = await call('admin', 'PUT', '/depots/1', {
      depot_code: depot.depot_code, depot_name: depot.depot_name, area_code: depot.area_code,
      longitude: depot.longitude, latitude: depot.latitude, total_capacity: '15000'
    });
    assert.equal(shrink.status, 409, '总容量不能小于仓房分配容量合计');
    assert.match(shrink.data.message, /仓房分配容量合计/);
    assert.equal((await call('admin', 'PUT', '/depots/1', {
      depot_code: depot.depot_code, depot_name: depot.depot_name, area_code: depot.area_code,
      longitude: depot.longitude, latitude: depot.latitude, total_capacity: '20000'
    })).status, 200, '等于仓房合计应允许');

    /* ---------- 3. 发运前预检查 ---------- */
    await admin.execute("UPDATE t_warehouse SET status='停用' WHERE warehouse_id=?", [reserve2.warehouse_id]);
    const disabled = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id, quantity: '10.00', request_id: 'trf-precheck-001'
    });
    assert.equal(disabled.status, 409, '目标停用时不能新建草稿');
    await admin.execute("UPDATE t_warehouse SET status='正常' WHERE warehouse_id=?", [reserve2.warehouse_id]);
    const draft = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id, quantity: '10.00', request_id: 'trf-precheck-001'
    });
    assert.equal(draft.status, 200);
    await admin.execute("UPDATE t_warehouse SET status='停用' WHERE warehouse_id=?", [reserve2.warehouse_id]);
    const blocked = await call('dispatcher', 'POST', `/transfers/${draft.data.data.transfer_id}/dispatch`);
    assert.equal(blocked.status, 409);
    assert.match(blocked.data.message, /目标仓房当前状态/);
    assert.equal(Number((await stock(1)).stock_quantity), 8000, '预检查失败不得扣库存');
    await admin.execute("UPDATE t_warehouse SET status='正常' WHERE warehouse_id=?", [reserve2.warehouse_id]);

    // 目标仓容量被其他入库占用后，发运预检查应拦住
    const fill = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '2', target_warehouse_id: reserve1.warehouse_id, quantity: '3800.00', request_id: 'trf-precheck-002'
    });
    assert.equal(fill.status, 200);
    assert.equal((await call('dispatcher', 'POST', `/transfers/${fill.data.data.transfer_id}/dispatch`)).status, 200);
    assert.equal((await call('keeper', 'POST', `/transfers/${fill.data.data.transfer_id}/receive`)).status, 200);
    const overflow = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve1.warehouse_id, quantity: '2500.00', request_id: 'trf-precheck-003'
    });
    assert.equal(overflow.status, 200);
    const overflowDispatch = await call('dispatcher', 'POST', `/transfers/${overflow.data.data.transfer_id}/dispatch`);
    assert.equal(overflowDispatch.status, 409);
    assert.match(overflowDispatch.data.message, /目标仓房剩余容量不足/);

    // 预检查通过后目标容量被占用，收货阶段仍要重新校验
    const first = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id, quantity: '2000.00', request_id: 'trf-recheck-001'
    });
    assert.equal(first.status, 200);
    assert.equal((await call('dispatcher', 'POST', `/transfers/${first.data.data.transfer_id}/dispatch`)).status, 200);
    const second = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id, quantity: '3000.00', request_id: 'trf-recheck-002'
    });
    assert.equal(second.status, 200);
    assert.equal((await call('dispatcher', 'POST', `/transfers/${second.data.data.transfer_id}/dispatch`)).status, 200);
    assert.equal((await call('keeper2', 'POST', `/transfers/${second.data.data.transfer_id}/receive`)).status, 200);
    const recheck = await call('keeper2', 'POST', `/transfers/${first.data.data.transfer_id}/receive`);
    assert.equal(recheck.status, 409, '收货必须重新校验容量');
    assert.match(recheck.data.message, /超出仓房容量/);
    assert.equal((await call('keeper2', 'GET', `/transfers/${first.data.data.transfer_id}`)).data.data.status, 'in_transit');

    /* ---------- 4. 同一单据并发确认/发运/收货 ---------- */
    const bookNow = Number((await stock(1)).stock_quantity);
    const draftStocktake = await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: (bookNow - 10).toFixed(2), reason: '并发确认', request_id: 'stk-concurrent-002'
    });
    assert.equal(draftStocktake.status, 200);
    const confirmBurst = await Promise.all([1, 2].map(() =>
      call('keeper', 'POST', `/stocktakes/${draftStocktake.data.data.stocktake_id}/confirm`)));
    assert.deepEqual(confirmBurst.map(item => item.status).sort(), [200, 409], '同一盘存单只能确认一次');
    assert.equal(Number((await stock(1)).stock_quantity), bookNow - 10);

    const raceTransfer = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id, quantity: '10.00', request_id: 'trf-concurrent-002'
    });
    assert.equal(raceTransfer.status, 200);
    const dispatchBurst = await Promise.all([1, 2].map(() =>
      call('dispatcher', 'POST', `/transfers/${raceTransfer.data.data.transfer_id}/dispatch`)));
    assert.deepEqual(dispatchBurst.map(item => item.status).sort(), [200, 409], '同一调拨单只能发运一次');
    const receiveBurst = await Promise.all([1, 2].map(() =>
      call('keeper2', 'POST', `/transfers/${raceTransfer.data.data.transfer_id}/receive`)));
    assert.deepEqual(receiveBurst.map(item => item.status).sort(), [200, 409], '同一调拨单只能收货一次');

    /* ---------- 5. 流水写入失败时整笔回滚 ---------- */
    const rollbackBook = Number((await stock(1)).stock_quantity);
    const rollbackStocktake = await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: (rollbackBook - 5).toFixed(2), reason: '回滚测试', request_id: 'stk-rollback-001'
    });
    const rollbackId = rollbackStocktake.data.data.stocktake_id;
    await admin.execute(
      `INSERT INTO t_stock_flow (inventory_id,flow_type,quantity,before_stock,after_stock,before_available,
         after_available,operation_time,operator_user_id,request_id,remark,created_at)
       VALUES (1,'out',0.01,?,?,?,?,NOW(),1,?,'占位冲突流水',NOW())`,
      [rollbackBook, rollbackBook, rollbackBook, rollbackBook, `STK-${rollbackId}-ADJ`]);
    const rollbackConfirm = await call('keeper', 'POST', `/stocktakes/${rollbackId}/confirm`);
    assert.equal(rollbackConfirm.status, 409, '流水冲突必须整笔回滚');
    assert.equal(Number((await stock(1)).stock_quantity), rollbackBook, '回滚后库存不得变化');
    assert.equal((await call('keeper', 'GET', `/stocktakes/${rollbackId}`)).data.data.status, 'draft');
    await admin.execute('DELETE FROM t_stock_flow WHERE request_id=?', [`STK-${rollbackId}-ADJ`]);

    const rollbackTransfer = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id, quantity: '10.00', request_id: 'trf-rollback-001'
    });
    const rollbackTransferId = rollbackTransfer.data.data.transfer_id;
    await admin.execute(
      `INSERT INTO t_stock_flow (inventory_id,flow_type,quantity,before_stock,after_stock,before_available,
         after_available,operation_time,operator_user_id,request_id,remark,created_at)
       VALUES (1,'out',0.01,?,?,?,?,NOW(),1,?,'占位冲突流水',NOW())`,
      [rollbackBook, rollbackBook, rollbackBook, rollbackBook, `TRF-${rollbackTransferId}-OUT`]);
    const rollbackDispatch = await call('dispatcher', 'POST', `/transfers/${rollbackTransferId}/dispatch`);
    assert.equal(rollbackDispatch.status, 409);
    assert.equal(Number((await stock(1)).stock_quantity), rollbackBook, '发运失败不得扣库存');
    assert.equal((await call('dispatcher', 'GET', `/transfers/${rollbackTransferId}`)).data.data.status, 'draft');
    await admin.execute('DELETE FROM t_stock_flow WHERE request_id=?', [`TRF-${rollbackTransferId}-OUT`]);

    /* ---------- 6. 作废与审计字段 ---------- */
    const cancellableStocktake = await call('keeper', 'POST', '/stocktakes', {
      inventory_id: '1', actual_quantity: '1.00', reason: '待作废', request_id: 'stk-cancel-001'
    });
    const cancelledStocktake = await call('keeper', 'POST', `/stocktakes/${cancellableStocktake.data.data.stocktake_id}/cancel`,
      { reason: '录入错误，重新盘点' });
    assert.equal(cancelledStocktake.status, 200);
    assert.equal(cancelledStocktake.data.data.status, 'cancelled');
    assert.equal(cancelledStocktake.data.data.cancel_reason, '录入错误，重新盘点');
    assert.equal(cancelledStocktake.data.data.cancelled_by_name, '武汉仓管');
    assert.ok(cancelledStocktake.data.data.cancelled_at);
    assert.equal(Number((await stock(1)).stock_quantity), rollbackBook, '作废不得改库存');
    assert.equal((await call('keeper', 'POST', `/stocktakes/${cancellableStocktake.data.data.stocktake_id}/confirm`)).status, 409);
    assert.equal((await call('keeper', 'POST', `/stocktakes/${cancellableStocktake.data.data.stocktake_id}/cancel`)).status, 409);
    const confirmedOne = draftStocktake.data.data.stocktake_id;
    assert.equal((await call('keeper', 'POST', `/stocktakes/${confirmedOne}/cancel`)).status, 409, '已确认单据不得作废');

    const cancellableTransfer = await call('dispatcher', 'POST', '/transfers', {
      source_inventory_id: '1', target_warehouse_id: reserve2.warehouse_id, quantity: '1.00', request_id: 'trf-cancel-audit-001'
    });
    const cancelledTransfer = await call('dispatcher', 'POST', `/transfers/${cancellableTransfer.data.data.transfer_id}/cancel`,
      { reason: '计划变更' });
    assert.equal(cancelledTransfer.status, 200);
    assert.equal(cancelledTransfer.data.data.status, 'cancelled');
    assert.equal(cancelledTransfer.data.data.cancel_reason, '计划变更');
    assert.equal(cancelledTransfer.data.data.cancelled_by_name, '内部调度');
    assert.ok(cancelledTransfer.data.data.cancelled_at);

    /* ---------- 7. 列表筛选 ---------- */
    const cancelledList = await call('keeper', 'GET', '/stocktakes?status=cancelled&page_size=100');
    assert.equal(cancelledList.status, 200);
    assert.ok(cancelledList.data.data.items.length >= 1);
    assert.ok(cancelledList.data.data.items.every(item => item.status === 'cancelled'));
    const keywordList = await call('keeper', 'GET', `/stocktakes?keyword=${cancellableStocktake.data.data.stocktake_id}`);
    assert.equal(keywordList.data.data.total, 1, '单号关键字应能定位');

    const inbound = await call('keeper', 'GET', '/transfers?direction=in&status=in_transit&page_size=100');
    assert.equal(inbound.status, 200);
    assert.ok(inbound.data.data.items.every(item => item.target_depot_id === '1' && item.status === 'in_transit'));
    const outbound = await call('keeper', 'GET', '/transfers?direction=out&page_size=100');
    assert.ok(outbound.data.data.items.every(item => item.source_depot_id === '1'));
    const receivedList = await call('keeper', 'GET', '/transfers?status=received&page_size=100');
    assert.ok(receivedList.data.data.items.every(item => item.status === 'received'));
    assert.equal((await call('dispatcher', 'GET', '/transfers?direction=in')).status, 400, 'direction 必须配合 depot_id');

    /* ---------- 8. 一致性：内部单据流水必须可追溯 ---------- */
    const [[orphanRef]] = await admin.execute(
      'SELECT COUNT(*) AS n FROM t_business_flow_ref r LEFT JOIN t_stock_flow f ON f.flow_id=r.flow_id WHERE f.flow_id IS NULL');
    assert.equal(Number(orphanRef.n), 0, '关联表不能指向不存在的流水');
    const [[unlinked]] = await admin.execute(
      `SELECT COUNT(*) AS n FROM t_stock_flow f LEFT JOIN t_business_flow_ref r ON r.flow_id=f.flow_id
       WHERE (f.request_id LIKE 'TRF-%' OR f.request_id LIKE 'STK-%') AND r.flow_id IS NULL`);
    assert.equal(Number(unlinked.n), 0, '盘存/调拨产生的流水必须能追溯到单据');
    assert.ok(concurrentId);
  } finally {
    config.db.database = database;
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (repository) await repository.close();
    await admin.query('DROP DATABASE IF EXISTS ' + mysql.escapeId(name));
    await admin.end();
  }
});
