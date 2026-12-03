import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/data/repository.js';
import { assessPrice, marketOverview } from '../src/modules/market-price/assessment.js';
import { listRisks } from '../src/modules/risks/service.js';
import { trendGeometry } from '../../frontend/pages/collection/prices.js';

const todayInChina = (daysAgo = 0) => new Date(Date.now() + 8 * 3600000 - daysAgo * 86400000).toISOString().slice(0, 10);
const materials = [{ material_id: '1', material_name: '一级小麦', grain_type: '小麦' }];
const quote = (id, fields = {}) => ({ price_id: String(id), material_id: '1', depot_id: null, grain_type: '小麦', grade: '一级',
  quote_date: todayInChina(), price: 2625, baseline_price: 2500, baseline_time: todayInChina(2), change_rate: 0.05,
  region: '全国', unit: '吨', source: '自动化测试报价', price_type: '收购价', audit_status: 'approved', ...fields });

test('行情预警解释缺基准、过期、未达阈值，并覆盖临界点', () => {
  const inputs = { price: 2625, baseline: 2500, changeRate: 0.05, collectTime: '2026-12-02', baselineTime: '2026-11-30', now: '2026-12-03T00:00:00+08:00', threshold: 0.05 };
  assert.equal(assessPrice({ ...inputs, changeRate: null }).status, 'no_baseline');
  assert.equal(assessPrice({ ...inputs, baselineTime: null }).status, 'no_baseline');
  assert.equal(assessPrice({ ...inputs, collectTime: '2026-11-25' }).status, 'stale_quote');
  assert.equal(assessPrice({ ...inputs, baselineTime: '2026-11-18' }).status, 'stale_baseline');
  assert.equal(assessPrice({ ...inputs, collectTime: '2026-12-04' }).status, 'invalid_quote');
  assert.equal(assessPrice({ ...inputs, changeRate: 0.04999 }).status, 'below_threshold');
  assert.equal(assessPrice(inputs).severity, 'medium');
  assert.equal(assessPrice({ ...inputs, changeRate: -0.1 }).severity, 'high');
});

test('趋势仅采用已审核同口径数据，每日保留一条，最新判定与风险接口一致', () => {
  const rows = [quote(1, { quote_date: todayInChina(5), price: 2500, baseline_price: null, change_rate: null }),
    quote(2), quote(3, { price: 2700, change_rate: 0.08 }), quote(4, { price: 3000, audit_status: 'pending' }),
    quote(5, { price_type: '批发价', baseline_price: null, change_rate: null }),
    quote(6, { unit: '元/公斤', baseline_price: null, change_rate: null })];
  const result = marketOverview(rows, materials);
  const sequence = result.series.find(series => series.latest.price_id === '3');
  assert.deepEqual(sequence.history.map(item => item.price_id), ['1', '3']);
  assert.equal(result.totals.total, 3);
  assert.equal(result.totals.unassessed, 2);
  const priceRisk = listRisks({ prices: rows, materials }, { kind: 'price' });
  assert.equal(result.totals.active, priceRisk.total);
  assert.deepEqual(priceRisk.items.map(item => item.risk_id), result.totals.active ? ['price-3'] : []);
});

test('趋势横轴按真实日期间距，平价数据不产生 NaN', () => {
  const geometry = trendGeometry([quote(1, { quote_date: '2026-11-27' }), quote(2, { quote_date: '2026-11-28' }), quote(3, { quote_date: '2026-12-02' })]);
  assert.equal(geometry.points.length, 3);
  assert.ok(geometry.points.every(point => Number.isFinite(point.y)));
  assert.ok(geometry.points[1].x - geometry.points[0].x < geometry.points[2].x - geometry.points[1].x);
  assert.equal(trendGeometry([quote(1), quote(2)]), null);
});

test('行情接口不暴露待审核报价，并遵守粮库与品种筛选', async t => {
  const repository = createRepository('demo');
  repository.getSnapshot = async () => ({ materials, prices: [quote(1), quote(2, { depot_id: '2', region: '宜昌' }), quote(3, { audit_status: 'pending' })] });
  const server = createApp(repository).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'keeper', password: 'GrainDemo123!' }) });
  assert.equal(login.status, 200);
  const headers = { Authorization: `Bearer ${(await login.json()).data.token}` };
  const response = await fetch(`${base}/market/overview?depot_id=1&material_id=1`, { headers });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.deepEqual(data.series.map(series => series.latest.price_id), ['1']);
  assert.equal((await fetch(`${base}/market/prices?audit_status=pending`, { headers })).status, 403);
});
