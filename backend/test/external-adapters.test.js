// 3号：高德路径规划2.0适配层 + 粮价审核录入专项测试（组长2026-12-02口径）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTraffic, manualTraffic, clearTrafficCache, fetchTraffic, unavailable } from '../src/modules/external/service.js';
import { validateQuote, assertNoDuplicate, previousApproved, approveQuote, toPriceView, comparableKey } from '../src/modules/market-price/service.js';

const route = { route_id: '1', start_depot_id: '1', end_depot_id: '2', distance_km: 65, route_status: '正常' };
const startDepot = { depot_id: '1', longitude: 114.3, latitude: 30.6 };
const endDepot = { depot_id: '2', longitude: 112.2, latitude: 30.3 };

// ---------- 路况适配 ----------
test('高德规划返回转统一字段：距离米转公里、耗时秒转分钟、分段最严重状态', () => {
  const data = { status: '1', infocode: '10000', route: {
    distance: '65000', cost: { duration: '3600' },
    tmcs: [ { status: '畅通', direction: '东', distance: '20000' },
            { status: '缓行', direction: '北', distance: '15000' } ] } };
  const out = normalizeTraffic(data, { route, startDepot, endDepot });
  assert.equal(out.distance_km, 65);
  assert.equal(out.duration_min, 60);
  assert.equal(out.status, '缓行');
  assert.equal(out.segments.length, 2);
  assert.equal(out.data_source, '高德路径规划2.0');
  assert.match(out.navigation_note, /未考虑货车限高限重/);
  assert.equal(out.available, true);
});

test('无分段数据时状态为未知，不伪造畅通', () => {
  const out = normalizeTraffic({ route: { distance: '1000', cost: { duration: '60' } } }, { route, startDepot, endDepot });
  assert.equal(out.status, '未知');
  assert.equal(out.congestion_index, null);
  assert.equal(out.available, true);
});

test('人工临时封闭不被外部覆盖：返回人工状态且不请求API', async () => {
  clearTrafficCache();
  const closed = { ...route, route_status: '临时封闭', remark: '桥梁施工' };
  const out = await fetchTraffic(closed, { startDepot, endDepot });
  assert.equal(out.status, '临时封闭');
  assert.equal(out.data_source, '人工维护');
  assert.match(out.description, /桥梁施工/);
  assert.equal(out.available, true);
});

test('未配置Key时抛错，由接口层降级为不可用（不默认畅通）', async () => {
  clearTrafficCache();
  const saved = process.env.TRAFFIC_API_KEY;
  delete process.env.TRAFFIC_API_KEY;
  try {
    await assert.rejects(() => fetchTraffic(route, { startDepot, endDepot }), /未配置 TRAFFIC_API_KEY/);
    const down = unavailable('traffic', { route_id: '1' }, '未配置Key');
    assert.equal(down.available, false);
    assert.equal(down.data_source, 'unavailable');
  } finally {
    if (saved !== undefined) process.env.TRAFFIC_API_KEY = saved;
  }
});

test('缓存：同一路线5分钟内复用，refresh强制重取', async () => {
  clearTrafficCache();
  const savedKey = process.env.TRAFFIC_API_KEY;
  const savedBase = process.env.TRAFFIC_API_BASE;
  process.env.TRAFFIC_API_KEY = 'test-key';
  process.env.TRAFFIC_API_BASE = 'http://127.0.0.1:9/traffic';
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ status: '1', infocode: '10000',
      route: { distance: '65000', cost: { duration: '3600' }, tmcs: [{ status: '畅通', distance: '65000' }] } }) };
  };
  try {
    const t0 = Date.now();
    const first = await fetchTraffic(route, { startDepot, endDepot, nowMs: t0 });
    assert.equal(first.cached, false);
    const second = await fetchTraffic(route, { startDepot, endDepot, nowMs: t0 + 1000 });
    assert.equal(second.cached, true);
    assert.equal(calls, 1);
    await fetchTraffic(route, { startDepot, endDepot, nowMs: t0 + 1000, refresh: true });
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (savedKey !== undefined) process.env.TRAFFIC_API_KEY = savedKey; else delete process.env.TRAFFIC_API_KEY;
    if (savedBase !== undefined) process.env.TRAFFIC_API_BASE = savedBase; else delete process.env.TRAFFIC_API_BASE;
    clearTrafficCache();
  }
});

// ---------- 粮价审核录入 ----------
const materials = [ { material_id: '1', material_name: '一级小麦', grain_type: '小麦', grade: '一级', unit: '吨' } ];
const quote = { material_id: '1', price: 2680, grade: '一级', price_type: '现货', unit: '元/吨',
  quote_date: '2026-12-02', source: '国家粮食和物资储备局周报', source_url: 'https://example.gov.cn/weekly/1202',
  region: '武汉' };

test('录入校验：缺等级/原文链接/价格类型被拒绝', () => {
  const fieldsOf = fn => { try { fn(); return {}; } catch (error) { return error.details?.fields || {}; } };
  assert.ok(fieldsOf(() => validateQuote({ ...quote, grade: '' }, materials)).grade);
  assert.ok(fieldsOf(() => validateQuote({ ...quote, source_url: '' }, materials)).source_url);
  assert.ok(fieldsOf(() => validateQuote({ ...quote, price_type: '未知' }, materials)).price_type);
  assert.ok(fieldsOf(() => validateQuote({ ...quote, price: -1 }, materials)).price);
});

test('全国参考价 depot_id 为空；地区为本地时保留粮库', () => {
  const national = validateQuote({ ...quote, region: '全国' }, materials);
  assert.equal(national.depot_id, null);
  const local = validateQuote({ ...quote, depot_id: '1' }, materials);
  assert.equal(local.depot_id, '1');
});

test('可比序列键含品种/等级/单位/来源/价格类型/地区，等级不同不可比', () => {
  const a = validateQuote(quote, materials);
  const b = validateQuote({ ...quote, grade: '二级' }, materials);
  const c = validateQuote({ ...quote, region: '宜昌' }, materials);
  assert.notEqual(a.comparable_key, b.comparable_key);
  assert.notEqual(a.comparable_key, c.comparable_key);
  assert.equal(comparableKey(a), a.comparable_key);
});

test('查重：同一原文链接+报价日期不能复制成多地报价', () => {
  const record = validateQuote(quote, materials);
  assert.throws(() => assertNoDuplicate([{ price_id: '1', source_url: record.source_url, quote_date: '2026-12-02' }], record), /不能重复或复制/);
});

test('审核通过：按上一有效报价算涨跌幅；无基准显示暂不可计算', () => {
  const record = { ...validateQuote(quote, materials), price_id: '2', audit_status: 'pending' };
  const base = { price_id: '1', audit_status: 'approved', comparable_key: record.comparable_key,
    price: 2500, quote_date: '2026-11-25' };
  const approved = approveQuote([base, record], record, '1');
  assert.equal(approved.audit_status, 'approved');
  assert.equal(approved.baseline_price, 2500);
  assert.equal(approved.baseline_price_id, '1');
  assert.equal(approved.baseline_time, '2026-11-25');
  assert.equal(approved.change_status, 'computed');
  assert.ok(Math.abs(approved.change_rate - 0.072) < 1e-6);

  const noBase = { ...record, price_id: '3', quote_date: '2026-12-01' };
  const noBaseApproved = approveQuote([noBase], noBase, '1');
  assert.equal(noBaseApproved.change_rate, null);
  assert.equal(noBaseApproved.change_status, 'unavailable');
  const view = toPriceView(noBaseApproved, materials[0]);
  assert.equal(view.change_display, '暂不可计算');
  assert.equal(view.price_nature, '公开市场参考价');
});

test('上一有效报价只取同序列、更早、已审核的最近一条', () => {
  const key = comparableKey({ grain_type: '小麦', grade: '一级', unit: '元/吨',
    source: '国家粮食和物资储备局周报', price_type: '现货', region: '武汉' });
  const rows = [
    { price_id: '1', comparable_key: key, audit_status: 'approved', price: 2400, quote_date: '2026-11-01' },
    { price_id: '2', comparable_key: key, audit_status: 'approved', price: 2500, quote_date: '2026-11-25' },
    { price_id: '3', comparable_key: key, audit_status: 'pending', price: 2600, quote_date: '2026-11-30' },
    { price_id: '4', comparable_key: key + '|x', audit_status: 'approved', price: 9999, quote_date: '2026-12-01' }
  ];
  const record = { price_id: '5', comparable_key: key, quote_date: '2026-12-02' };
  const previous = previousApproved(rows, record);
  assert.equal(previous.price_id, '2');
});
