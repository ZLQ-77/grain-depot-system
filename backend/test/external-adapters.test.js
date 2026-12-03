// 3号：高德路径规划2.0适配层 + 粮价审核录入专项测试（组长2026-12-02口径）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTraffic, manualTraffic, clearTrafficCache, fetchTraffic, unavailable, parseAmapPolyline } from '../src/modules/external/service.js';
import { wgs84ToGcj02, gcj02ToWgs84 } from '../src/shared/coordinates.js';
import { validateQuote, assertNoDuplicate, previousApproved, approveQuote, toPriceView, comparableKey, dedupKey } from '../src/modules/market-price/service.js';
import { listRisks } from '../src/modules/risks/service.js';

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
      route: {paths:[{distance:'65000',cost:{duration:'3600'},steps:[{tmcs:[{tmc_status:'畅通',tmc_distance:'65000'}]}]}]} }) };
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

test('坐标转换：WGS84→GCJ02 请求高德有偏移，GCJ02→WGS84 反解回到原坐标', () => {
  const wgs = { lng: 114.305393, lat: 30.593099 };
  const gcj = wgs84ToGcj02(wgs.lng, wgs.lat);
  assert.ok(Math.abs(gcj.lng - wgs.lng) > 0.001, '国内坐标应有 GCJ02 偏移');
  assert.ok(Math.abs(gcj.lat - wgs.lat) > 0.001);
  const back = gcj02ToWgs84(gcj.lng, gcj.lat);
  assert.ok(Math.abs(back.lng - wgs.lng) < 1e-6, '反解应回到原 WGS84');
  assert.ok(Math.abs(back.lat - wgs.lat) < 1e-6);
  // 境外坐标不转换。
  const abroad = wgs84ToGcj02(139.69, 35.68);
  assert.equal(abroad.lng, 139.69);
});

test('请求高德前坐标转GCJ02、返回坐标标WGS84且分段折线转回WGS84', async () => {
  clearTrafficCache();
  const savedKey = process.env.TRAFFIC_API_KEY, savedBase = process.env.TRAFFIC_API_BASE;
  process.env.TRAFFIC_API_KEY = 'k'; process.env.TRAFFIC_API_BASE = 'http://127.0.0.1:9/traffic';
  let requestedUrl = '';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return { ok: true, json: async () => ({ status: '1', infocode: '10000', route: {paths:[{distance:'65000',cost:{duration:'3600'},steps:[{tmcs:[{tmc_status:'畅通',tmc_distance:'65000',polyline:'114.305393,30.593099;114.310000,30.595000'}]}]}]} }) };
  };
  try {
    await fetchTraffic(route, { startDepot, endDepot });
    const origin = new URL(requestedUrl).searchParams.get('origin');
    const [olng, olat] = origin.split(',').map(Number);
    assert.ok(Math.abs(olng - startDepot.longitude) > 0.001, '请求高德的 origin 应为 GCJ02');
  } finally {
    globalThis.fetch = originalFetch;
    if (savedKey !== undefined) process.env.TRAFFIC_API_KEY = savedKey; else delete process.env.TRAFFIC_API_KEY;
    if (savedBase !== undefined) process.env.TRAFFIC_API_BASE = savedBase; else delete process.env.TRAFFIC_API_BASE;
    clearTrafficCache();
  }
  // 高德折线是 GCJ02：先用 WGS84 粮库点转出 GCJ02 作为高德返回，再验证折线转回 WGS84。
  const gcj = wgs84ToGcj02(startDepot.longitude, startDepot.latitude);
  const gcjPolyline = gcj.lng.toFixed(6) + ',' + gcj.lat.toFixed(6);
  const out = normalizeTraffic({ route: { distance: '65000', cost: { duration: '3600' },
    tmcs: [{ status: '畅通', distance: '65000', polyline: gcjPolyline }] } }, { route, startDepot, endDepot });
  assert.equal(out.coordinate_system, 'WGS84');
  assert.deepEqual(out.origin_wgs84, { longitude: startDepot.longitude, latitude: startDepot.latitude });
  assert.ok(Math.abs(out.segments[0].polyline_wgs84[0].longitude - startDepot.longitude) < 1e-6, '折线已从 GCJ02 转回 WGS84');
  const parsed = parseAmapPolyline(gcjPolyline);
  assert.ok(Math.abs(parsed[0].longitude - startDepot.longitude) < 1e-6);
});

test('人工封闭与供应商状态字段分离', () => {
  const manual = manualTraffic({ ...route, route_status: '临时封闭', remark: '桥梁施工' });
  assert.equal(manual.manual_status, '临时封闭');
  assert.equal(manual.manual_reason, '桥梁施工');
  assert.equal(manual.supplier_status, null, '人工封闭时供应商状态为空');
  const supplier = normalizeTraffic({ route: { distance: '1000', cost: { duration: '60' }, tmcs: [{ status: '拥堵' }] } }, { route, startDepot, endDepot });
  assert.equal(supplier.manual_status, null, '供应商数据无人工状态');
  assert.equal(supplier.supplier_status, '拥堵');
});

test('强制刷新限频：30秒内二次强刷返回缓存并标 refresh_throttled，不重复请求', async () => {
  clearTrafficCache();
  const savedKey = process.env.TRAFFIC_API_KEY, savedBase = process.env.TRAFFIC_API_BASE;
  process.env.TRAFFIC_API_KEY = 'k'; process.env.TRAFFIC_API_BASE = 'http://127.0.0.1:9/traffic';
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { calls++; return { ok: true, json: async () => ({ status: '1', infocode: '10000',
    route: {paths:[{distance:'65000',cost:{duration:'3600'},steps:[{tmcs:[{tmc_status:'畅通'}]}]}]} }) }; };
  try {
    const t0 = Date.now();
    await fetchTraffic(route, { startDepot, endDepot, nowMs: t0, refresh: true });
    const second = await fetchTraffic(route, { startDepot, endDepot, nowMs: t0 + 5000, refresh: true });
    assert.equal(second.cached, true);
    assert.equal(second.refresh_throttled, true);
    assert.equal(calls, 1, '限频内不重复请求外部API');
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

test('查重：七项全相同才判重复，同文档不同品种/等级/地区允许逐项录入', () => {
  const record = validateQuote(quote, materials);
  const same = { ...record, price_id: '1' };
  assert.throws(() => assertNoDuplicate([same], record), /不能重复录入/);
  // 同一份周报：不同品种、等级、地区、价格类型、单位应允许逐项录入。
  for (const diff of [
    { ...same, grade: '二级' }, { ...same, region: '宜昌' },
    { ...same, price_type: '批发价' }, { ...same, unit: '元/公斤' },
    { ...same, material_id: '2', grain_type: '稻谷' }
  ]) assert.doesNotThrow(() => assertNoDuplicate([diff], record));
  assert.equal(dedupKey(record).split('|').length, 7);
});

test('审核门禁：未审核/驳回/缺字段数据不触发价格预警，审核后才进入', () => {
  const base = { price_id: '0', audit_status: 'approved', comparable_key: 'k', price: 2500, quote_date: '2026-11-25',
    baseline_price: 2500, change_rate: 0.01 }; // 基准记录涨幅低于阈值，本身不触发预警
  const mk = (id, audit_status, extra = {}) => ({ price_id: id, depot_id: '1', material_id: '1',
    price: 2680, baseline_price: 2500, change_rate: 0.072, collect_time: '2026-12-02T00:00:00.000Z',
    quote_date: '2026-12-02', baseline_time: '2026-11-25', comparable_key: 'k', audit_status, ...extra });
  const snapshot = { materials: [{ material_id: '1', material_name: '小麦', grain_type: '小麦', grade: '一级' }],
    prices: [base, mk('1', 'pending'), mk('2', 'rejected'), mk('3', undefined)] };
  assert.equal(listRisks(snapshot, {}).items.filter(r => r.kind === 'price').length, 0,
    '未审核/驳回/缺字段都不得触发预警');
  snapshot.prices.push(mk('4', 'approved'));
  assert.equal(listRisks(snapshot, {}).items.filter(r => r.kind === 'price').length, 1, '审核通过后进入预警');
});

test('基准门禁：未审核与驳回报价不得作为基准，即使报价时间更早', () => {
  const key = 'k';
  const pendingBase = { price_id: '1', comparable_key: key, audit_status: 'pending', price: 2000, quote_date: '2026-11-01' };
  const rejectedBase = { price_id: '2', comparable_key: key, audit_status: 'rejected', price: 2100, quote_date: '2026-11-15' };
  const record = { price_id: '9', comparable_key: key, quote_date: '2026-12-02', audit_status: 'pending', price: 2680 };
  assert.equal(previousApproved([pendingBase, rejectedBase], record), null, '未审核/驳回不能当基准');
  const approvedBase = { price_id: '3', comparable_key: key, audit_status: 'approved', price: 2500, quote_date: '2026-11-25' };
  assert.equal(previousApproved([pendingBase, rejectedBase, approvedBase], record).price_id, '3');
});

test('审核顺序颠倒与历史补录：基准只取报价时间更早的已审核记录，与审核先后无关', () => {
  const key = 'k';
  const later = { ...validateQuote(quote, materials), price_id: '2', comparable_key: key, quote_date: '2026-12-02', audit_status: 'pending', price: 2680 };
  const earlier = { ...validateQuote(quote, materials), price_id: '1', comparable_key: key, quote_date: '2026-11-25', audit_status: 'pending', price: 2500 };
  // 先审后面的 12-02：此时没有更早的已审核基准 → 暂不可计算。
  const first = approveQuote([later], later, '1');
  assert.equal(first.change_rate, null);
  assert.equal(first.baseline_price_id, null);
  // 再审补录的 11-25（审核顺序颠倒）：仍无更早基准。
  const second = approveQuote([later, earlier], earlier, '1');
  assert.equal(second.change_rate, null);
  // 现在若有一条更早 11-01 的已审核记录，重新审核 11-25 时基准应取 11-01，不取 12-02。
  const oldest = { price_id: '0', comparable_key: key, audit_status: 'approved', price: 2400, quote_date: '2026-11-01' };
  const recheck = approveQuote([oldest, first, earlier], earlier, '1');
  assert.equal(recheck.baseline_price_id, '0');
  assert.ok(Math.abs(recheck.change_rate - (2500 - 2400) / 2400) < 1e-6);
});

test('重复审核幂等：已通过的报价再审核不重算基准', () => {
  const key = 'k';
  const base = { price_id: '1', comparable_key: key, audit_status: 'approved', price: 2500, quote_date: '2026-11-25' };
  const record = { price_id: '2', comparable_key: key, audit_status: 'pending', price: 2680, quote_date: '2026-12-02' };
  const once = approveQuote([base, record], record, '1');
  const twice = approveQuote([base, once], once, '1');
  assert.equal(twice.baseline_price_id, once.baseline_price_id);
  assert.equal(twice.change_rate, once.change_rate);
  assert.equal(twice.audit_time, once.audit_time, '重复审核不改变审核时间，保持幂等');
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

test('高德正式响应 paths/steps/tmcs 字段适配，不伪造拥堵指数',()=>{const out=normalizeTraffic({route:{paths:[{distance:'123000',cost:{duration:'7200'},steps:[{tmcs:[{tmc_status:'拥堵',tmc_distance:'5000'}]}]}]}},{route,startDepot,endDepot});assert.equal(out.distance_km,123);assert.equal(out.duration_min,120);assert.equal(out.condition,'拥堵');assert.equal(out.segments[0].distance_m,5000);assert.equal(out.congestion_index,null);});
