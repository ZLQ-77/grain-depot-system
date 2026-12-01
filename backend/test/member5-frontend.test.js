import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pages as collection } from '../../frontend/pages/collection/index.js';
import { pages as logistics } from '../../frontend/pages/logistics/index.js';
import { backupCapabilities } from '../../frontend/pages/collection/backups.js';
import { canWrite, timeFilters, values } from '../../frontend/pages/collection/ui.js';
import { hasRoomDirectory, serverContract, supplemental, supports } from '../../frontend/pages/collection/capabilities.js';
import { api } from '../../frontend/shared/api.js';
import { permissionsFor } from '../src/shared/permissions.js';
import { createOpenApi } from '../src/contracts/index.js';

test('5号菜单入口唯一、可加载，备份入口不向非管理员开放', async () => {
  const pages = [...collection, ...logistics];
  assert.equal(pages.length, 10);
  assert.equal(new Set(pages.map(page => page.id)).size, pages.length);
  for (const page of pages) {
    const url = new URL('../../frontend' + page.file, import.meta.url);
    assert.equal(typeof (await import(url)).render, 'function', page.label);
  }
  const shell = await readFile(new URL('../../frontend/app.js', import.meta.url), 'utf8');
  assert.match(shell, /\.\/pages\/collection\/index\.js/);
  assert.match(shell, /\.\/pages\/logistics\/index\.js/);
  const backup = pages.find(page => page.id === 'collection-backups');
  assert.equal(backup.view, 'backup:read');
  assert.ok(!permissionsFor('粮库管理员').includes(backup.view));
  assert.ok(!permissionsFor('调度员').includes(backup.view));
});

test('写入表单要求 MySQL 模式和实际接口权限', () => {
  const context = (mode, role) => ({ mode, can: permission => permissionsFor(role).includes(permission) });
  assert.equal(canWrite(context('demo', '粮库管理员'), 'collection:create'), false);
  assert.equal(canWrite(context('mysql', '粮库管理员'), 'collection:create'), true);
  assert.equal(canWrite(context('mysql', '系统管理员'), 'collection:create'), false);
  assert.equal(canWrite(context('mysql', '系统管理员'), 'threshold:write'), true);
  assert.equal(canWrite(context('mysql', '调度员'), 'logistics:write'), false);
});

test('时间筛选按北京时间发给接口，拒绝倒置范围', context => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'FormData');
  Object.defineProperty(globalThis, 'FormData', { configurable: true, writable: true, value: function (form) { return new Map(Object.entries(form)); } });
  context.after(() => { if (original) Object.defineProperty(globalThis, 'FormData', original); else delete globalThis.FormData; });
  assert.deepEqual(values({ start_time: '2026-12-01T09:30', end_time: '2026-12-01T10:00' }, timeFilters), {
    start_time: '2026-12-01T09:30:00+08:00', end_time: '2026-12-01T10:00:00+08:00'
  });
  assert.throws(() => values({ start_time: '2026-12-01T10:00', end_time: '2026-12-01T09:30' }, timeFilters), /结束时间必须晚于开始时间/);
});

test('现有接口不启用补充功能，新增功能必须明确声明相应字段和权限', () => {
  const spec = createOpenApi();
  assert.equal(hasRoomDirectory(spec), false);
  for (const path of [supplemental.prices, supplemental.priceAlarms, supplemental.weather, supplemental.traffic]) {
    assert.equal(supports(spec, 'get', path), false);
  }
  assert.equal(supports(spec, 'get', '/monitoring/latest', { query: ['depot_id'] }), true);
  assert.equal(supports(spec, 'get', '/monitoring/latest', { query: ['room_id'] }), false);
  assert.equal(supports(spec, 'post', '/collections/iot', { body: ['room_id'], permission: 'collection:create' }), false);
});

test('备份管理匹配平台接口和独立权限，并在演示模式禁用操作', () => {
  const operation = permission => ({ 'x-permission': permission, 'x-implementation': 'implemented' });
  const restore = {
    ...operation('backup:restore'),
    requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/BackupRestore' } } } }
  };
  const spec = { paths: {
    '/api/system/backups': { get: operation('backup:read'), post: operation('backup:create') },
    '/api/system/backups/{backup_id}/download': { get: operation('backup:read') },
    '/api/system/backups/{backup_id}/restore': { post: restore },
    '/api/system/operations': { get: operation('backup:read') }
  }, components: { schemas: { BackupRestore: { properties: { password: { type: 'string' }, confirm_database: { type: 'string' } } } } } };
  const admin = mode => ({ mode, can: permission => ['backup:read', 'backup:create', 'backup:restore'].includes(permission) });
  assert.deepEqual(backupCapabilities(admin('mysql'), spec), { read: true, create: true, download: true, restore: true, operations: true });
  assert.deepEqual(backupCapabilities(admin('demo'), spec), { read: true, create: false, download: false, restore: false, operations: false });
  assert.deepEqual(backupCapabilities({ mode: 'mysql', can: permission => permission === 'backup:read' }, spec), {
    read: true, create: false, download: true, restore: false, operations: true
  });
  assert.equal(backupCapabilities({ mode: 'mysql', can: permission => permission === 'user:read' }, spec).read, false);
  restore['x-implementation'] = 'scaffold';
  assert.equal(backupCapabilities(admin('mysql'), spec).restore, false);
});

test('备份下载沿用登录令牌，成功响应原样下载，错误仍解包', async context => {
  const savedStorage = globalThis.sessionStorage;
  let token = 'test-token';
  globalThis.sessionStorage = { getItem: () => token, removeItem: () => { token = null; } };
  context.after(() => { globalThis.sessionStorage = savedStorage; });
  const original = '{\n  "format": "grain-shield-backup-v1"\n}';
  context.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(Object.hasOwn(options, 'asBlob'), false);
    return path.endsWith('/ok') ? new Response(original, { headers: { 'Content-Type': 'application/json' } })
      : Response.json({ code: 401, message: '登录已过期' }, { status: 401 });
  });
  const file = await api('/system/backups/ok', { asBlob: true });
  assert.equal(await file.text(), original);
  await assert.rejects(api('/system/backups/expired', { asBlob: true }), { status: 401, message: '登录已过期' });
  assert.equal(token, null);
});

test('以共享请求读取原生 OpenAPI JSON，默认仍解包业务响应', async context => {
  const savedStorage = globalThis.sessionStorage;
  globalThis.sessionStorage = { getItem: () => 'test-token' };
  context.after(() => { globalThis.sessionStorage = savedStorage; });
  const spec = createOpenApi();
  context.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(Object.hasOwn(options, 'rawJson'), false);
    return Response.json(path === '/api/openapi.json' ? spec : { code: 0, data: { items: [] } });
  });
  const ctx = { api };
  const contract = await serverContract(ctx);
  assert.equal(contract.openapi, '3.0.3');
  assert.equal(await serverContract(ctx), contract);
  assert.deepEqual(await api('/depots'), { items: [] });
});
