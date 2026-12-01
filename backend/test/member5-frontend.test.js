import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pages as collection } from '../../frontend/pages/collection/index.js';
import { pages as logistics } from '../../frontend/pages/logistics/index.js';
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
  assert.ok(permissionsFor('系统管理员').includes(backup.view));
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
  context.mock.method(globalThis, 'FormData', function (form) { return new Map(Object.entries(form)); });
  assert.deepEqual(values({ start_time: '2026-12-01T09:30', end_time: '2026-12-01T10:00' }, timeFilters), {
    start_time: '2026-12-01T09:30:00+08:00', end_time: '2026-12-01T10:00:00+08:00'
  });
  assert.throws(() => values({ start_time: '2026-12-01T10:00', end_time: '2026-12-01T09:30' }, timeFilters), /结束时间必须晚于开始时间/);
});

test('现有接口不启用补充功能，新增功能必须明确声明相应字段和权限', () => {
  const spec = createOpenApi();
  assert.equal(hasRoomDirectory(spec), false);
  for (const path of [supplemental.prices, supplemental.priceAlarms, supplemental.weather, supplemental.traffic, supplemental.backups]) {
    assert.equal(supports(spec, 'get', path), false);
  }
  assert.equal(supports(spec, 'get', '/monitoring/latest', { query: ['depot_id'] }), true);
  assert.equal(supports(spec, 'get', '/monitoring/latest', { query: ['room_id'] }), false);
  assert.equal(supports(spec, 'post', '/collections/iot', { body: ['room_id'], permission: 'collection:create' }), false);
});

test('备份还原必须是已实现接口，且明确限定隔离测试库及独立权限', () => {
  const path = supplemental.restore;
  const operation = {
    'x-permission': 'backup:restore', 'x-implementation': 'scaffold',
    requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Restore' } } } }
  };
  const properties = { confirmation: { type: 'string' }, target: { enum: ['isolated_test', 'production'] } };
  const spec = { paths: { [`/api${path}`]: { post: operation } }, components: { schemas: { Restore: { properties } } } };
  const check = () => supports(spec, 'post', path, { permission: 'backup:restore', fixed: { target: 'isolated_test' }, body: ['target', 'confirmation'] });
  assert.equal(check(), false);
  operation['x-implementation'] = 'implemented';
  assert.equal(check(), false);
  properties.target.enum = ['isolated_test'];
  assert.equal(check(), true);
  operation['x-permission'] = 'user:read';
  assert.equal(check(), false);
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
