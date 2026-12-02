import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pages as collection } from '../../frontend/pages/collection/index.js';
import { pages as logistics } from '../../frontend/pages/logistics/index.js';
import { backupCapabilities } from '../../frontend/pages/collection/backups.js';
import { canWrite, initialSelection, timeFilters, values, warehouseOptions } from '../../frontend/pages/collection/ui.js';
import { hasWarehouseDirectory, responseFields, serverContract, supplemental, supports } from '../../frontend/pages/collection/capabilities.js';
import { environmentalAlarmPage } from '../../frontend/pages/collection/alarms.js';
import { freshness, judgmentText, sameSample, sampleAssessment, statusText, validityText } from '../../frontend/pages/collection/sample-status.js';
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

test('已实现接口可识别，未实现接口及缺失字段仍禁止启用', () => {
  const spec = createOpenApi();
  assert.equal(hasWarehouseDirectory(spec), true);
  for (const path of [supplemental.prices, supplemental.risks, supplemental.weather, supplemental.traffic, supplemental.monitoring, supplemental.thresholds]) {
    assert.ok(spec.paths[`/api${path}`]);
    assert.equal(supports(spec, 'get', path), true);
    const unavailable = structuredClone(spec);
    unavailable.paths[`/api${path}`].get['x-implementation'] = 'scaffold';
    assert.equal(supports(unavailable, 'get', path), false);
  }
  assert.ok(spec.paths[`/api${supplemental.samples}`].post);
  assert.equal(supports(spec, 'post', supplemental.samples), true);
  assert.equal(supports(spec, 'post', supplemental.samples, {body:['unrecognized_field']}), false);
  assert.equal(supports(spec, 'get', '/monitoring/latest', { query: ['depot_id'] }), true);
  assert.equal(supports(spec, 'get', '/monitoring/latest', { query: ['warehouse_id'] }), false);
  assert.equal(responseFields(spec, supplemental.weather, ['source', 'observed_at', 'status']), false);
  assert.equal(responseFields(spec, '/warehouses', ['warehouse_id', 'warehouse_name'], { list: true }), true);
});

test('仓房选项只返回所选粮库的名称，忽略不匹配的导航筛选', () => {
  const depots = [['1', '武汉'], ['2', '宜昌']];
  const warehouses = new Map([['11', { depotId: '1', name: '武汉一号仓' }], ['22', { depotId: '2', name: '宜昌一号仓' }]]);
  assert.deepEqual(warehouseOptions(warehouses, '1'), [['11', '武汉一号仓']]);
  assert.deepEqual(warehouseOptions(warehouses, ''), []);
  assert.deepEqual(initialSelection({ filters: { depot_id: '1', warehouse_id: '22' } }, depots, warehouses), { depot_id: '1' });
  assert.deepEqual(initialSelection({ filters: { depot_id: '2', warehouse_id: '22' } }, depots, warehouses), { depot_id: '2', warehouse_id: '22' });
});

test('环境告警同时读取温湿度且不混入库存，分类与恢复过滤使用实际接口', async () => {
  const requests = [];
  const ctx = { api: async path => {
    const query = new URL(path, 'http://localhost').searchParams;
    requests.push(Object.fromEntries(query));
    const items = query.get('kind') === 'humidity' ? [{ alarm_id: '1', triggered_at: '2026-12-01T01:00:00Z' }] : [];
    return { items, total: items.length, page: Number(query.get('page')), page_size: Number(query.get('page_size')) };
  } };
  const active = await environmentalAlarmPage(ctx, { depot_id: '1', warehouse_id: '11', status: 'active' }, 1, 20, false);
  assert.equal(active.items[0].alarm_id, '1');
  assert.deepEqual(active.countByKind, { temperature: 0, humidity: 1 });
  assert.deepEqual(requests.map(query => query.kind), ['temperature', 'humidity']);
  assert.ok(requests.every(query => query.status === 'active' && !query.warehouse_id));
  await environmentalAlarmPage(ctx, { kind: 'humidity', warehouse_id: '11', status: 'recovered' }, 1, 20, true);
  assert.deepEqual(requests.at(-1), { warehouse_id: '11', status: 'recovered', kind: 'humidity', page: '1', page_size: '20' });
});

test('采集有效性、后端判定和时效分别展示，不挪用其他样本的判定', () => {
  assert.equal(validityText('正常'), '记录有效');
  assert.equal(statusText('unconfigured'), '阈值未配置');
  assert.equal(statusText('no_data'), '暂无采样');
  assert.equal(freshness({ latest_iot: {}, is_stale: true }), '已过期');
  assert.equal(freshness({ latest_iot: {} }), '未返回时效');
  assert.equal(judgmentText({ latest_iot: {}, is_stale: true, humidity_status: 'normal' }, 'humidity'), '数据已过期');
  assert.equal(sameSample({ iot_id: '21' }, { latest_iot: { iot_id: '22' } }), false);
  assert.equal(sameSample({ iot_id: '21' }, { latest_iot: { iot_id: 21 } }), true);
});

test('采样反馈使用同一条样本的后端正常、超限和恢复结果，不跨仓回退', async () => {
  const collect_time = '2026-12-01T01:00:00.000Z';
  let monitor = { latest_iot: { iot_id: '21', collect_time }, is_stale: false, humidity_status: 'high', temperature_status: 'normal' };
  let recovered = false;
  const calls = [];
  const ctx = { can: () => true, api: async path => {
    calls.push(path);
    if (path.startsWith('/warehouses/11/monitoring')) return monitor;
    const filters = new URL(path, 'http://localhost').searchParams;
    assert.equal(filters.get('warehouse_id'), '11');
    const items = recovered && filters.get('kind') === 'humidity' ? [{ recovered_at: collect_time, last_sample_time: collect_time }] : [];
    return { items, page_size: 100, total: items.length };
  } };
  const options = { warehouseMonitoring: true, warehouseAlarms: true };
  const scope = { depot_id: '1', warehouse_id: '11' };
  assert.equal(await sampleAssessment(ctx, { iot_id: '21' }, scope, { warehouseMonitoring: false }), null);
  assert.equal(calls.length, 0);
  assert.equal(await sampleAssessment(ctx, { iot_id: '22' }, scope, options), null);
  const high = await sampleAssessment(ctx, { iot_id: '21' }, scope, options);
  assert.equal(judgmentText(high.monitoring, 'humidity'), '高于上限');
  monitor = { ...monitor, humidity_status: 'normal' };
  const normal = await sampleAssessment(ctx, { iot_id: '21' }, scope, options);
  assert.equal(judgmentText(normal.monitoring, 'humidity'), '未超限');
  assert.deepEqual(normal.recovered, []);
  recovered = true;
  assert.deepEqual((await sampleAssessment(ctx, { iot_id: '21' }, scope, options)).recovered, ['湿度']);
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
