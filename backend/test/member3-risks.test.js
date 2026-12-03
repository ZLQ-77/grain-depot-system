// 3号：仓房粮情、统一风险与外部数据降级的专项测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateWarehouseSample, buildWarehouseMonitoring, reevaluateWarehouseLatest } from '../src/modules/warehouse-monitoring/service.js';
import { buildMonitoringLatest } from '../src/modules/monitoring/service.js';
import { listAlarms } from '../src/modules/monitoring/service.js';
import { listRisks, evaluatePriceRisk } from '../src/modules/risks/service.js';
import { unavailable } from '../src/modules/external/service.js';

const threshold = { temperature_min: 10, temperature_max: 25, humidity_min: 40, humidity_max: 70 };
// 固定的参考"当前时间"，与下面固化的样本时间配套，避免测试受真实系统时间影响。
const NOW = Date.parse('2026-12-02T12:00:00.000Z');

function sample(temp, hum, time = '2026-12-02T08:00:00.000Z') {
  return { temperature: temp, humidity: hum, collect_time: time, device_code: 'T1' };
}

test('严格超限才告警：等于阈值算正常', () => {
  const alarms = [];
  evaluateWarehouseSample({ alarms, threshold, sample: sample(25, 70), warehouseId: '1', depotId: '1', now: NOW });
  assert.equal(alarms.length, 0, '等于上下限不应触发告警');
});

test('温度湿度是两个独立事件，活跃键按仓房区分', () => {
  const alarms = [];
  evaluateWarehouseSample({ alarms, threshold, sample: sample(30, 80), warehouseId: '5', depotId: '1', now: NOW });
  assert.equal(alarms.length, 2);
  assert.deepEqual(alarms.map(a => a.kind).sort(), ['humidity', 'temperature']);
  assert.ok(alarms.every(a => a.active_key.endsWith(':warehouse:5')));
  assert.ok(alarms.every(a => a.warehouse_id === '5'));
});

test('持续超限只更新不新增，恢复正常清除活跃键并保留历史', () => {
  const alarms = [];
  const base = { alarms, threshold, warehouseId: '1', depotId: '1', now: NOW };
  evaluateWarehouseSample({ ...base, sample: sample(30, 50, '2026-12-02T08:00:00.000Z') });
  assert.equal(alarms.length, 1);
  const first = alarms[0];
  evaluateWarehouseSample({ ...base, sample: sample(32, 50, '2026-12-02T09:00:00.000Z') });
  assert.equal(alarms.length, 1, '持续超限不新增');
  assert.equal(alarms[0].latest_value, 32);
  evaluateWarehouseSample({ ...base, sample: sample(20, 50, '2026-12-02T10:00:00.000Z') });
  assert.equal(alarms[0].status, 'recovered');
  assert.ok(alarms[0].recovered_at, '恢复要记时间');
  assert.equal(alarms[0].active_key, '', '恢复后清空活跃键');
  evaluateWarehouseSample({ ...base, sample: sample(31, 50, '2026-12-02T11:00:00.000Z') });
  assert.equal(alarms.length, 2, '恢复后再次超限生成新事件');
});

test('迟到历史数据不清除较新告警', () => {
  const alarms = [];
  const base = { alarms, threshold, warehouseId: '1', depotId: '1', now: NOW };
  evaluateWarehouseSample({ ...base, sample: sample(30, 50, '2026-12-02T09:00:00.000Z') });
  evaluateWarehouseSample({ ...base, sample: sample(20, 50, '2026-12-02T08:00:00.000Z') });
  assert.equal(alarms[0].status, 'active', '迟到正常数据不能清除较新告警');
});

test('未配置阈值时仓房监测标记configured=false', () => {
  const result = buildWarehouseMonitoring({
    warehouse: { warehouse_id: '9', depot_id: '2', warehouse_name: '测试仓' },
    threshold: null,
    snapshot: {}
  });
  assert.equal(result.configured, false);
  assert.equal(result.threshold, null);
  assert.equal(result.monitoring_state, 'not_ready');
  assert.deepEqual(result.monitoring_reasons, ['阈值未配置','暂无有效采样']);
  assert.deepEqual(result.active_alarms, []);
});

test('停用但有库存仍须监测，缺失温湿度不视作零，旧采样单列超时',()=>{
  const warehouse={warehouse_id:'9',depot_id:'2',status:'停用'};
  const snapshot={inventories:[{warehouse_id:'9',stock_quantity:9000}],iot:[
    {iot_id:'1',warehouse_id:'9',temperature:20,humidity:50,collect_time:new Date(NOW-25*3600000).toISOString()},
    {iot_id:'2',warehouse_id:'9',temperature:null,humidity:50,collect_time:new Date(NOW).toISOString()}
  ]};
  const monitored=buildWarehouseMonitoring({warehouse,threshold,snapshot,now:NOW});
  assert.equal(monitored.stock_quantity,9000);
  assert.equal(monitored.monitoring_state,'not_ready');
  assert.equal(monitored.temperature_status,'stale');
  assert.deepEqual(monitored.monitoring_reasons,['采样超时，数据已过期']);
  assert.equal(buildWarehouseMonitoring({warehouse,threshold,snapshot:{},now:NOW}).monitoring_state,'not_required');
});

test('粮价涨跌阈值触发中性提示，不下买卖指令', () => {
  const time = {baselineTime:'2026-12-01T08:00:00Z',collectTime:'2026-12-02T08:00:00Z',now:'2026-12-02T10:00:00Z'};
  const up = evaluatePriceRisk({ ...time, depotId: '1', materialName: '小麦', changeRate: 0.06, price: 2680, baseline: 2530 });
  assert.ok(up);
  assert.match(up.advice, /关注采购成本/);
  assert.doesNotMatch(up.advice, /卖出|买入/);
  const down = evaluatePriceRisk({ ...time, depotId: '1', materialName: '稻谷', changeRate: -0.06, price: 3000, baseline: 3190 });
  assert.ok(down);
  assert.match(down.advice, /结合库存评估/);
  assert.equal(evaluatePriceRisk({ ...time, depotId: '1', materialName: '小麦', changeRate: 0.01, price: 2530, baseline: 2505 }), null);
  assert.equal(evaluatePriceRisk({ ...time, collectTime:null, depotId:'1', changeRate:0.06, price:2680, baseline:2530 }),null);
});

test('粮价无可比基准、基准为零或数据过期时不计算涨跌幅', () => {
  // 基准为零/缺失
  assert.equal(evaluatePriceRisk({ depotId: '1', materialName: '小麦', changeRate: 0.5, price: 2680, baseline: 0 }), null);
  assert.equal(evaluatePriceRisk({ depotId: '1', materialName: '小麦', changeRate: 0.5, price: 2680, baseline: null }), null);
  // 数据过期（采集时间超过7天）
  const oldTime = '2026-01-01T08:00:00.000Z';
  assert.equal(evaluatePriceRisk({
    depotId: '1', materialName: '小麦', changeRate: 0.5, price: 2680, baseline: 2000,
    collectTime: oldTime, now: '2026-12-02T08:00:00.000Z'
  }), null);
  // 基准时间晚于当前报价，口径不对
  assert.equal(evaluatePriceRisk({
    depotId: '1', materialName: '小麦', changeRate: 0.5, price: 2680, baseline: 2000,
    collectTime: '2026-12-01T08:00:00.000Z', baselineTime: '2026-12-02T08:00:00.000Z',
    now: '2026-12-02T09:00:00.000Z'
  }), null);
});

test('粮价风险快照含基准时间与可比口径', () => {
  const risk = evaluatePriceRisk({
    depotId: '1', materialName: '一级小麦', changeRate: 0.06, price: 2680, baseline: 2530,
    baselineTime: '2026-12-01T08:00:00.000Z', collectTime: '2026-12-02T08:00:00.000Z',
    grade: '一级', unit: '元/吨', source: '山东公共数据', now: '2026-12-02T09:00:00.000Z'
  });
  assert.ok(risk);
  assert.equal(risk.evidence.baseline_time, '2026-12-01T08:00:00.000Z');
  assert.equal(risk.evidence.threshold, 0.05);
  assert.equal(risk.evidence.grade, '一级');
  assert.equal(risk.evidence.unit, '元/吨');
  assert.equal(risk.evidence.source, '山东公共数据');
});

test('统一风险收拢温湿度、库存与价格，字段齐全', () => {
  const snapshot = {
    alarms: [{ alarm_id: '1', kind: 'temperature', depot_id: '1', status: 'active', triggered_at: '2026-12-02T08:00:00.000Z', message: '仓温超标' }],
    prices: [{ price_id: 'p1', depot_id: '1', material_id: '1', price: 2680, baseline_price: 2500,
      change_rate: 0.072, source: '测试', grade: '一级', unit: '元/吨', audit_status: 'approved',
      collect_time: '2026-12-02T08:00:00.000Z', baseline_time: '2026-12-01T08:00:00.000Z' }],
    materials: [{ material_id: '1', material_name: '一级小麦', grade: '一级', unit: '吨' }]
  };
  const result = listRisks(snapshot, {});
  assert.ok(result.total >= 2);
  for (const risk of result.items) {
    for (const field of ['risk_id', 'kind', 'depot_id', 'warehouse_id', 'severity', 'status', 'triggered_at', 'updated_at', 'source', 'message', 'advice', 'evidence'])
      assert.ok(Object.hasOwn(risk, field), '缺少字段 ' + field);
  }
  assert.ok(result.items.some(r => r.kind === 'price' && r.message.includes('上涨')));
});

test('仓房口径优先：粮库状态由所属仓房汇总，旧粮库级告警不重复计入当前', () => {
  const fresh = new Date().toISOString();
  const snapshot = {
    depots: [{ depot_id: '1' }],
    warehouses: [{ warehouse_id: '1', depot_id: '1', warehouse_name: '一号仓' }, { warehouse_id: '2', depot_id: '1', warehouse_name: '二号仓' }],
    warehouseThresholds: [{ threshold_id: '1', warehouse_id: '1', temperature_min: 10, temperature_max: 25, humidity_min: 40, humidity_max: 70 }],
    iot: [{ iot_id: '1', depot_id: '1', warehouse_id: '1', temperature: 30, humidity: 50, collect_time: fresh, data_status: '正常' }],
    alarms: [
      { alarm_id: '1', kind: 'temperature', depot_id: '1', warehouse_id: '1', status: 'active', triggered_at: fresh,
        trigger_value: 30, latest_value: 30, active_key: 'temperature:warehouse:1' },
      { alarm_id: '9', kind: 'temperature', depot_id: '1', status: 'active', triggered_at: fresh,
        trigger_value: 30, latest_value: 30, active_key: 'temperature:1' }
    ]
  };
  const view = buildMonitoringLatest(snapshot, {}, Date.now());
  const row = view.items[0];
  assert.equal(row.measurement_scope, 'warehouse');
  assert.equal(row.temperature_status, 'high', '仓房1超限应汇总为粮库高温');
  assert.equal(row.active_alarms.length, 1, '只计入仓房级告警');
  assert.equal(row.active_alarms[0].alarm_id, '1');
  // 旧粮库级告警不重复计入，但作为历史归档保留
  const legacyView = buildMonitoringLatest({ ...snapshot, warehouses: [], warehouseThresholds: [] }, {}, Date.now());
  const legacy = legacyView.items[0].legacy_alarms.find(a => a.alarm_id === '9');
  assert.ok(legacy, '旧粮库级告警应保留在历史归档');
  assert.equal(legacy.archive_status, 'legacy_archived');
  assert.notEqual(legacy.archive_reason, '');
});

test('风险视图标注仓房口径与迁移来源', () => {
  const snapshot = {
    alarms: [
      { alarm_id: '1', kind: 'temperature', depot_id: '1', warehouse_id: '2', status: 'active', triggered_at: '2026-12-02T08:00:00.000Z', migrated_from: 'temperature:1' },
      { alarm_id: '2', kind: 'humidity', depot_id: '1', status: 'active', triggered_at: '2026-12-02T07:00:00.000Z' }
    ],
    prices: [], materials: []
  };
  const result = listRisks(snapshot, {});
  const w = result.items.find(r => r.risk_id === '1');
  const l = result.items.find(r => r.risk_id === '2');
  assert.equal(w.measurement_scope, 'warehouse');
  assert.equal(w.migrated_from, 'temperature:1');
  assert.equal(l.measurement_scope, 'legacy_depot');
});

test('阈值重算只用最新有效未过期样本，无合格样本不重算', () => {
  const fresh = new Date().toISOString();
  const snapshot = {
    iot: [{ iot_id: '1', depot_id: '1', warehouse_id: '5', temperature: 30, humidity: 50, collect_time: fresh }]
  };
  const good = reevaluateWarehouseLatest({
    alarms: [], threshold, snapshot, warehouseId: '5', depotId: '1', now: Date.now(),
    nextId: () => '10'
  });
  assert.equal(good.reevaluated, true);
  assert.equal(good.created.length, 1, '温度30超过上限25触发1条，湿度50在区间内不触发');
  // 样本过期：不重算
  const staleSnapshot = { iot: [{ iot_id: '1', depot_id: '1', warehouse_id: '5', temperature: 30, humidity: 50, collect_time: '2026-01-01T00:00:00.000Z' }] };
  const stale = reevaluateWarehouseLatest({
    alarms: [], threshold, snapshot: staleSnapshot, warehouseId: '5', depotId: '1', now: Date.now(), nextId: () => '10'
  });
  assert.equal(stale.reevaluated, false);
});

test('外部API失败降级明确标记不可用，不伪造实时值', () => {
  const result = unavailable('weather', { depot_id: '1' }, '连接超时');
  assert.equal(result.available, false);
  assert.equal(result.data_source, 'unavailable');
  assert.match(result.error_message, /超时/);
});
