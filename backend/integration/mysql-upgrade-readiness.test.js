// 升级就绪检查集成测试：真实MySQL临时库。
// 场景：002已执行、003盘存/调拨审计字段未升级时，盘存/调拨接口应返回可操作的503指引，
// 而不是缺列500；其余接口不受影响。执行升级后同一进程内应立即恢复可用（缓存只记成功态）。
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

test('盘存调拨未升级时返回503指引，升级后立即恢复', async () => {
  const { database, connectionLimit, ...options } = config.db;
  const admin = await mysql.createConnection({ ...options, multipleStatements: true });
  const name = 'grain_ready_' + Date.now() + '_' + randomBytes(4).toString('hex');
  let server, repository;
  try {
    await admin.query('CREATE DATABASE ' + mysql.escapeId(name) + ' CHARACTER SET utf8mb4');
    await admin.changeUser({ database: name });
    await admin.query(await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8'));
    await admin.query(await readFile(new URL('../../database/seed.sql', import.meta.url), 'utf8'));
    await migrateDatabase(admin, { backup: false, log: () => {} });
    await upgradeFoundation(admin, { backup: false, log: () => {} });
    // 刻意不执行 upgradeOperations，模拟“拉了新代码但没跑 db:migrate”。

    await admin.execute('INSERT INTO t_user (user_id,username,password,real_name,role,status,create_time) VALUES (?,?,?,?,?,?,NOW())',
      [1, 'admin', hashPassword('TestPass123!'), '系统管理员', '系统管理员', '正常']);

    config.db.database = name;
    repository = createRepository('mysql');
    server = createApp(repository).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const baseUrl = 'http://127.0.0.1:' + server.address().port;

    const loginResponse = await fetch(baseUrl + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'TestPass123!' })
    });
    assert.equal(loginResponse.status, 200, '登录失败');
    const token = (await loginResponse.json()).data.token;
    const call = async path => {
      const response = await fetch(baseUrl + '/api' + path, { headers: { Authorization: 'Bearer ' + token } });
      return { status: response.status, body: await response.json() };
    };

    // 未升级：盘存与调拨都要给出明确指引，而不是 500。
    for (const path of ['/transfers', '/stocktakes', '/transfers/1', '/stocktakes/1']) {
      const result = await call(path);
      assert.equal(result.status, 503, path + ' 未升级时应返回503');
      assert.match(result.body.message, /db:migrate/, path + ' 提示应包含升级命令');
      assert.match(result.body.message, /未升级/, path + ' 提示应说明原因');
    }

    // 就绪检查必须只作用于盘存/调拨，不能误伤其它接口。
    const depots = await call('/depots');
    assert.equal(depots.status, 200, '粮库列表不应被就绪检查拦截');
    const flows = await call('/stock-flows');
    assert.equal(flows.status, 200, '出入库流水不应被就绪检查拦截');

    // 执行升级后，同一进程内应立刻可用（就绪缓存只记录成功态）。
    await upgradeOperations(admin, { log: () => {} });
    const transfers = await call('/transfers');
    assert.equal(transfers.status, 200, '升级后调拨列表应恢复可用');
    assert.equal(transfers.body.code, 0, '成功响应 code 应为 0');
    const stocktakes = await call('/stocktakes');
    assert.equal(stocktakes.status, 200, '升级后盘存列表应恢复可用');
  } finally {
    config.db.database = database;
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (repository) await repository.close();
    await admin.query('DROP DATABASE IF EXISTS ' + mysql.escapeId(name));
    await admin.end();
  }
});
