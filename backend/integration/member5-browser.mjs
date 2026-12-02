import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import mysql from 'mysql2/promise';

const port = Number(process.env.MEMBER5_TEST_DB_PORT);
const playwright = process.env.MEMBER5_PLAYWRIGHT;
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 3306 || !playwright) {
  throw new Error('请指定独立回环测试库端口 MEMBER5_TEST_DB_PORT（不能是3306）和 MEMBER5_PLAYWRIGHT 模块绝对路径');
}
const database = `grain_member5_browser_${randomBytes(6).toString('hex')}`;
const password = `Test!${randomBytes(12).toString('hex')}`;
const dbOptions = { host: '127.0.0.1', port, user: process.env.MEMBER5_TEST_DB_USER ?? 'root', password: process.env.MEMBER5_TEST_DB_PASSWORD ?? '' };
const env = { ...process.env, DATA_MODE: 'mysql', DB_HOST: dbOptions.host, DB_PORT: String(port), DB_USER: dbOptions.user,
  DB_PASSWORD: dbOptions.password, DB_NAME: database, SEED_PASSWORD: password };
const folder = await mkdtemp(join(tmpdir(), 'grain-member5-browser-'));
let connection, repository, server, browser;

try {
  connection = await mysql.createConnection(dbOptions);
  await connection.query('CREATE DATABASE ' + mysql.escapeId(database) + ' CHARACTER SET utf8mb4');
  execFileSync(process.execPath, ['backend/scripts/init-db.js'], { env, stdio: 'inherit' });
  Object.assign(process.env, env);
  const { createApp } = await import('../src/app.js');
  const { createRepository } = await import('../src/data/repository.js');
  const { chromium } = await import(pathToFileURL(playwright).href);
  repository = createRepository('mysql');
  server = createApp(repository, { backupDirectory: folder }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  await connection.changeUser({ database });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  const visible = text => page.getByText(text, { exact: true }).waitFor();
  const cell = text => page.getByRole('cell', { name: text, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  const form = ariaLabel => page.getByRole('form', { name: ariaLabel, exact: true });
  const field = (parent, name) => parent.locator(`[name=${name}]`);
  const filters = form('筛选记录');
  const open = id => page.locator(`#nav [data-id=${id}]`).click();
  const login = async name => {
    await page.goto(base + '/console.html');
    await field(page.locator('#login'), 'username').fill(name);
    await field(page.locator('#login'), 'password').fill(password);
    await page.locator('#login button').click();
    await page.locator('#workspace').waitFor();
  };
  const logout = async () => { await page.locator('#logout').click(); await page.waitForURL(base + '/'); };
  const api = (path, method = 'GET', body) => page.evaluate(async ({ path, method, body }) => {
    const response = await fetch(`/api${path}`, { method, headers: { Authorization: `Bearer ${sessionStorage.getItem('grain_token')}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, ...(await response.json()) };
  }, { path, method, body });
  const assertCleanText = async () => assert.doesNotMatch(await page.locator('#page').innerText(), /\b(?:null|undefined)\b|\[object Object\]/);
  const clickDelete = async row => {
    page.once('dialog', dialog => dialog.accept());
    await row.getByRole('button', { name: '删除', exact: true }).click();
  };
  await login('admin');
  await open('collection-monitoring');
  await visible('待联调：仓房监测接口尚未实现。');
  let allWarehouses = (await api('/warehouses?page_size=100')).data.items;
  const own = allWarehouses.filter(warehouse => warehouse.depot_id === '1');
  const other = allWarehouses.find(warehouse => warehouse.depot_id === '2');
  const names = async () => field(filters, 'warehouse_id').locator('option[value]:not([value=""])').allTextContents();
  await field(filters, 'depot_id').selectOption('1');
  assert.deepEqual(await names(), own.map(warehouse => warehouse.warehouse_name));
  await field(filters, 'warehouse_id').selectOption(own[0].warehouse_id);
  await field(filters, 'depot_id').selectOption('2');
  assert.equal(await field(filters, 'warehouse_id').inputValue(), '');
  assert.deepEqual(await names(), allWarehouses.filter(warehouse => warehouse.depot_id === '2').map(warehouse => warehouse.warehouse_name));
  await assertCleanText();
  assert.equal((await api('/monitoring/thresholds/1', 'PUT', { temperature_min: 10, temperature_max: 40, humidity_min: 30, humidity_max: 65 })).status, 200);
  await logout(); await login('keeper');
  assert.equal((await api(`/warehouses/${other.warehouse_id}/monitoring`)).status, 403);
  assert.equal((await api(`/warehouses/${other.warehouse_id}/iot`, 'POST', { device_code: 'test', temperature: 24, humidity: 55 })).status, 403);
  await open('collection-iot');
  await visible('仓房采集或库区升级尚未就绪。当前只可查询，不会写入粮库级接口代替仓房采集。仓房模拟接口尚未提供。');
  assert.deepEqual(await names(), own.map(warehouse => warehouse.warehouse_name));
  await field(filters, 'warehouse_id').selectOption(own[0].warehouse_id);
  await button('查询').click();
  await cell('S-WH-01').waitFor(); await cell('记录有效').waitFor(); await assertCleanText();
  await open('collection-weather');
  const weather = form('录入气象记录');
  await field(weather, 'area_code').waitFor();
  assert.deepEqual(await field(weather, 'area_code').locator('option').allTextContents(), ['请选择', '武汉', '宜昌', '襄阳']);
  await field(weather, 'area_code').selectOption('420100');
  await field(weather, 'weather_type').fill('验收晴天');
  await field(weather, 'temperature').fill('24');
  await field(weather, 'rainfall').fill('0');
  await button('录入气象记录').click();
  await cell('验收晴天').waitFor(); await cell('人工录入').waitFor(); await assertCleanText();

  const scenario = await api('/collections/iot', 'POST', { depot_id: '1', device_code: '验收湿度', temperature: 24, humidity: 90 });
  assert.equal(scenario.status, 200, scenario.message);
  await open('collection-alarms');
  await visible('温度 0 条 · 湿度 1 条');
  await cell('湿度').waitFor();
  await assertCleanText();
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal((await api('/collections/iot', 'POST', { depot_id: '1', device_code: '验收恢复', temperature: 24, humidity: 55 })).status, 200);
  await field(filters, 'status').selectOption('recovered');
  await button('查询').click(); await cell('已恢复').waitFor();

  await open('collection-locations');
  await page.locator('#page table').waitFor(); await assertCleanText();
  await logout(); await login('admin');
  await open('logistics-vehicles');
  const vehicle = form('新增车辆');
  await field(vehicle, 'plate_no').fill('鄂A验收05');
  await field(vehicle, 'capacity').fill('-1');
  await button('新增车辆').click();
  assert.equal(await field(vehicle, 'capacity').evaluate(input => input.validity.patternMismatch), true);
  assert.equal((await api('/vehicles', 'POST', { plate_no: '非法载重', capacity: '-1' })).status, 400);
  await field(vehicle, 'capacity').fill('12');
  await button('新增车辆').click(); await cell('鄂A验收05').waitFor();
  const vehicleRow = page.getByRole('row').filter({ hasText: '鄂A验收05' });
  await field(vehicle, 'plate_no').fill('鄂A验收05');
  await field(vehicle, 'capacity').fill('18');
  await button('新增车辆').click(); await visible('该车牌号已存在，请核对后修改');
  assert.equal(await field(vehicle, 'capacity').inputValue(), '18');
  assert.equal((await api('/vehicles?keyword=鄂A验收05')).data.items[0].capacity, 12);
  await vehicleRow.getByRole('button', { name: '编辑' }).click();
  await field(form('编辑现有记录'), 'capacity').fill('16');
  await button('保存修改').click(); await vehicleRow.getByRole('cell', { name: '16', exact: true }).waitFor();
  await clickDelete(vehicleRow); await vehicleRow.waitFor({ state: 'detached' });
  await clickDelete(page.getByRole('row').filter({ hasText: '鄂A·示例01' }));
  await visible('该车辆存在定位记录，不能删除');
  await cell('鄂A·示例01').waitFor(); await assertCleanText();

  await open('logistics-routes');
  const route = form('新增路线');
  await field(route, 'route_name').fill('5号验收专用路线');
  await field(route, 'start_depot_id').selectOption('1'); await field(route, 'end_depot_id').selectOption('1');
  await button('新增路线').click(); await visible('起点粮库和终点粮库不能相同');
  assert.equal(await field(route, 'route_name').inputValue(), '5号验收专用路线');
  await field(route, 'end_depot_id').selectOption('2'); await button('新增路线').click();
  const routeRow = page.getByRole('row').filter({ hasText: '5号验收专用路线' });
  await routeRow.getByRole('button', { name: '编辑' }).click();
  await field(form('编辑现有记录'), 'distance_km').fill('19'); await button('保存修改').click();
  await routeRow.getByRole('cell', { name: '19', exact: true }).waitFor();
  await clickDelete(routeRow); await routeRow.waitFor({ state: 'detached' }); await assertCleanText();

  await open('collection-backups');
  await visible('暂无备份。');
  await button('创建备份').click(); await visible('共 1 份备份。');
  const saved = (await api('/system/backups')).data.items[0];
  const downloadEvent = page.waitForEvent('download'); await button('下载').click();
  const download = await downloadEvent;
  const bundle = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(bundle.id, saved.backup_id);
  assert.equal(bundle.payload.database, database);
  const [[vehicleBefore]] = await connection.query('SELECT capacity FROM t_vehicle WHERE vehicle_id=1');
  await connection.query('UPDATE t_vehicle SET capacity=capacity+1 WHERE vehicle_id=1');
  await button('还原…').click();
  const restore = form('确认数据库还原');
  await field(restore, 'confirm_database').fill(database);
  await field(restore, 'password').fill(password);
  const dialog = page.waitForEvent('dialog').then(async prompt => { const message = prompt.message(); await prompt.accept(); return message; });
  await button('确认覆盖并还原').click();
  assert.match(await dialog, /回退备份编号/); await page.waitForURL(base + '/');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('grain_token')), null);
  await login('admin');
  const [[vehicleAfter]] = await connection.query('SELECT capacity FROM t_vehicle WHERE vehicle_id=1');
  assert.deepEqual(vehicleAfter, vehicleBefore);
  assert.equal((await api('/system/backups')).data.items.some(record => record.reason === 'before_restore'), true);
  assert.deepEqual(errors, []);
  console.log('PASS 独立库浏览器：仓房联动及越权拒绝；人工气象；仅湿度告警及恢复；车辆路线增改删、失败保留；备份创建、下载、还原、重登和数据一致。');
} finally {
  await browser?.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await repository?.close();
  if (connection) {
    if (/^grain_member5_browser_[a-f0-9]{12}$/.test(database)) await connection.query('DROP DATABASE IF EXISTS ' + mysql.escapeId(database));
    await connection.end();
  }
  const root = join(tmpdir(), 'grain-member5-browser-');
  if (folder.startsWith(root)) await rm(folder, { recursive: true, force: true });
}
