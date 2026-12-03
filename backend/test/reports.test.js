// 6号：报表统计与CSV导出的模块测试（不依赖MySQL，使用demo假仓库）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCsv, sendCsv, COLUMNS } from '../src/modules/reports/csv.js';
import { inventoryReport, flowReport, alarmReport, allAlarmRows, attachNames,
         flowCategory, flowCategoryLabel, summarizeFlows, withFlowCategory } from '../src/modules/reports/service.js';
import { demoSnapshot } from '../src/data/demo.js';

const repo = (extra = {}) => ({ mode: 'demo', getSnapshot: async () => demoSnapshot, ...extra });

/* ---------------- CSV 导出 ---------------- */
test('CSV 带 UTF-8 BOM 与 CRLF 换行', () => {
  const csv = buildCsv([{ key: 'a', label: '甲' }], [{ a: '值' }]);
  assert.equal(csv.slice(0, 1), '\uFEFF');
  assert.ok(csv.includes('\r\n'));
  assert.equal(csv.split('\r\n').filter(Boolean).length, 2); // 表头 + 1行
});
test('CSV 转义双引号、逗号与换行', () => {
  const csv = buildCsv([{ key: 'v', label: '值' }], [{ v: 'a,"b"\nc' }]);
  assert.ok(csv.includes('"a,""b""\nc"'));
});
test('CSV 防止文本公式注入（= + - @ 前置单引号）', () => {
  const csv = buildCsv([{ key: 'v', label: '值' }], [{ v: '=1+1' }, { v: '+cmd' }, { v: '-2' }, { v: '@sum' }]);
  assert.ok(csv.includes('"\'=1+1"'));
  assert.ok(csv.includes('"\'+cmd"'));
  assert.ok(csv.includes('"\'-2"'));
  assert.ok(csv.includes('"\'@sum"'));
});
test('CSV 空值输出空单元格，format 生效', () => {
  const csv = buildCsv([{ key: 'v', label: '值', format: v => v === true ? '是' : '否' }], [{ v: true }, {}]);
  assert.ok(csv.includes('"是"'));
  assert.ok(csv.includes('"否"'));
});
test('导出超过10000条抛 422，禁止静默截断', () => {
  const rows = Array.from({ length: 10001 }, (_, i) => ({ a: i }));
  assert.throws(() => buildCsv([{ key: 'a', label: 'A' }], rows), e => e.status === 422);
});
test('三类固定CSV列顺序符合契约', () => {
  assert.deepEqual(COLUMNS.inventory.map(c => c.label), ['粮库编码', '粮库名称', '仓房编码', '仓房名称', '物资编码', '物资名称', '库存吨数', '可用吨数', '最低库存吨数', '是否低库存', '库存更新时间']);
  assert.deepEqual(COLUMNS.stockFlows.map(c => c.label), ['流水编号', '粮库名称', '物资名称', '类型', '业务类别', '数量吨数', '变更前库存', '变更后库存', '业务发生时间（北京时间）', '经办人', '备注', '库存生效时间（北京时间）']);
  assert.deepEqual(COLUMNS.alarms.map(c => c.label), ['事件编号', '粮库名称', '物资名称（环境告警留空）', '类别', '触发值', '最新值', '下限快照', '上限快照', '状态', '触发时间', '最近检测时间', '恢复时间']);
  assert.deepEqual(COLUMNS.transit.map(c => c.label), ['调拨单号', '业务编号', '调出粮库', '调出仓房', '调入粮库', '调入仓房', '品种', '在途吨数', '状态', '发运时间']);
});
test('sendCsv 设置CSV响应头与附件名', () => {
  const headers = {}; let body;
  const res = { status() { return this; }, set(k, v) { headers[k] = v; return this; }, send(b) { body = b; return this; } };
  sendCsv(res, 'inventory-report.csv', [{ key: 'a', label: 'A' }], [{ a: 1 }]);
  assert.equal(headers['Content-Type'], 'text/csv; charset=utf-8');
  assert.ok(headers['Content-Disposition'].includes('inventory-report.csv'));
  assert.equal(body.slice(0, 1), '\uFEFF');
});

/* ---------------- 报表统计 ---------------- */
test('demo模式库存报表返回空数据、零汇总与正确分页字段', async () => {
  const r = await inventoryReport(repo(), { page: 2, page_size: 5 });
  assert.equal(r.items.length, 0);
  assert.equal(r.total, 0);
  assert.equal(r.page, 2);
  assert.equal(r.page_size, 5);
  assert.equal(r.data_mode, 'demo');
  assert.equal(r.summary.stock_quantity, 0);
  assert.equal(r.summary.low_inventory_count, 0);
});
test('demo模式流水报表汇总为零', async () => {
  const r = await flowReport(repo(), {});
  assert.deepEqual(r.summary, {
    in_quantity: 0, out_quantity: 0, net_quantity: 0,
    transfer_in_quantity: 0, transfer_out_quantity: 0,
    adjust_in_quantity: 0, adjust_out_quantity: 0,
    internal_in_quantity: 0, internal_out_quantity: 0,
    flow_count: 0
  });
});
test('告警报表已接入3号listAlarms，pending=false', async () => {
  const r = await alarmReport(repo(), {});
  assert.equal(r.pending, false);
  assert.equal(r.summary.event_count, 1);       // demo 快照有 1 条活跃告警
  assert.equal(r.summary.active_count, 1);
  assert.equal(r.summary.recovered_count, 0);
});
test('allAlarmRows 复用3号listAlarms筛选，返回带名称的视图', async () => {
  const all = await allAlarmRows(repo(), {});
  assert.equal(all.length, 1);
  assert.equal(all[0].kind, 'temperature');
  assert.equal(all[0].status, 'active');
  assert.equal(all[0].alarm_id, '1');
  // 按 kind 筛选：命中 temperature、不命中 humidity
  assert.equal((await allAlarmRows(repo(), { kind: 'temperature' })).length, 1);
  assert.equal((await allAlarmRows(repo(), { kind: 'humidity' })).length, 0);
  // 按 depot_id 筛选
  assert.equal((await allAlarmRows(repo(), { depot_id: '1' })).length, 1);
  assert.equal((await allAlarmRows(repo(), { depot_id: '999' })).length, 0);
});
test('attachNames 按快照补齐粮库/物资名称，保留已有名称', async () => {
  const rows = await attachNames(repo(), [
    { depot_id: '1', material_id: '2' },
    { depot_id: '9', material_id: '9', depot_name: '已有库', material_name: '已有物资' }
  ]);
  assert.equal(rows[0].depot_name, '武汉示范粮库');
  assert.equal(rows[0].material_name, '一级稻谷');
  assert.equal(rows[1].depot_name, '已有库');
  assert.equal(rows[1].material_name, '已有物资');
});

/* ---------------- 9.5 口径调整 ---------------- */
test('flowCategory 以 t_business_flow_ref 真实关联为准，编号不能伪造内部单据', () => {
  assert.equal(flowCategory({ flow_type: 'in' }), 'external_in');
  assert.equal(flowCategory({ flow_type: 'out' }), 'external_out');
  assert.equal(flowCategory({ flow_type: 'out', business_type: 'transfer', business_phase: 'dispatch' }), 'transfer_out');
  assert.equal(flowCategory({ flow_type: 'in', business_type: 'transfer', business_phase: 'receipt' }), 'transfer_in');
  assert.equal(flowCategory({ flow_type: 'in', business_type: 'stocktake', business_phase: 'adjustment' }), 'adjust_in');
  assert.equal(flowCategory({ flow_type: 'out', business_type: 'stocktake', business_phase: 'adjustment' }), 'adjust_out');
  // 组长复现问题：普通入库即便编号为 TRF-123-IN，没有真实关联也必须算对外入库。
  assert.equal(flowCategory({ flow_type: 'in', request_id: 'TRF-123-IN' }), 'external_in');
  assert.equal(flowCategory({ flow_type: 'out', request_id: 'TRF-7-OUT' }), 'external_out');
  assert.equal(flowCategoryLabel({ flow_type: 'out', business_type: 'transfer', business_phase: 'dispatch' }), '内部调拨出库');
});

test('内部调拨与盘存调整不计入企业进出量，单独列示', () => {
  const s = summarizeFlows([
    { flow_type: 'in', quantity: 100, request_id: 'purchase-001' },
    { flow_type: 'out', quantity: 40, request_id: 'sale-001' },
    { flow_type: 'out', quantity: 30, business_type: 'transfer', business_phase: 'dispatch' },
    { flow_type: 'in', quantity: 30, business_type: 'transfer', business_phase: 'receipt' },
    { flow_type: 'in', quantity: 5, business_type: 'stocktake', business_phase: 'adjustment' },
    { flow_type: 'out', quantity: 2, business_type: 'stocktake', business_phase: 'adjustment' },
    // 编号像内部单据但无真实关联，必须计入对外入库
    { flow_type: 'in', quantity: 9, request_id: 'TRF-999-IN' }
  ]);
  assert.equal(s.in_quantity, 109);
  assert.equal(s.out_quantity, 40);
  assert.equal(s.net_quantity, 69);
  assert.equal(s.transfer_out_quantity, 30);
  assert.equal(s.transfer_in_quantity, 30);
  assert.equal(s.adjust_in_quantity, 5);
  assert.equal(s.adjust_out_quantity, 2);
  assert.equal(s.internal_in_quantity, 35);
  assert.equal(s.internal_out_quantity, 32);
  assert.equal(s.flow_count, 7);
});

test('withFlowCategory 给明细行补业务类别，供CSV与页面使用', () => {
  const rows = withFlowCategory([
    { flow_type: 'out', business_type: 'transfer', business_phase: 'dispatch' },
    { flow_type: 'in', request_id: 'po-1' }
  ]);
  assert.equal(rows[0].business_category, '内部调拨出库');
  assert.equal(rows[1].business_category, '对外入库');
});

// 最小假仓库：按SQL特征返回2号 listTransfers / queryInventoryRows 的结果，验证接线口径。
const mysqlRepo = ({ inventoryRows = [], inTransit = 0 } = {}) => ({
  mode: 'mysql',
  getSnapshot: async () => demoSnapshot,
  pool: {
    execute: async sql => {
      if (sql.includes('COALESCE(SUM(t.quantity)')) return [[{ total: String(inTransit) }]];
      if (sql.includes('COUNT(*) AS total FROM t_transfer')) return [[{ total: 0 }]];
      if (sql.includes('FROM t_transfer t')) return [[]];
      if (sql.includes('FROM t_grain_inventory i')) return [inventoryRows];
      throw new Error('未预期的SQL: ' + sql.slice(0, 120));
    }
  }
});

test('在途量随品种筛选：查小麦不计入稻谷在途量', async () => {
  const seen = [];
  const repo = {
    mode: 'mysql',
    getSnapshot: async () => demoSnapshot,
    pool: { execute: async (sql, params) => {
      seen.push({ sql, params });
      if (sql.includes('COALESCE(SUM(t.quantity)')) return [[{ total: '7' }]];
      if (sql.includes('FROM t_grain_inventory i')) return [[]];
      throw new Error('未预期的SQL: ' + sql.slice(0, 120));
    } }
  };
  const r = await inventoryReport(repo, { depot_id: '1', material_id: '9' });
  assert.equal(r.summary.in_transit_quantity, 7);
  const transitCall = seen.find(c => c.sql.includes('COALESCE(SUM(t.quantity)'));
  // 在途汇总必须收到与在库明细相同的 depot_id + material_id，且带 in_transit 状态条件。
  // depot_id 出现两次是「调出或调入该库」的两端条件，material_id 必须也在其中。
  assert.deepEqual(transitCall.params, ['1', '1', '9']);
  assert.match(transitCall.sql, /status='in_transit'/);
  assert.equal(r.summary.total_label, '当前范围库存');
});

test('无筛选时企业总库存命名，筛选时为当前范围库存', async () => {
  const all = await inventoryReport(mysqlRepo(), {});
  assert.equal(all.summary.total_label, '企业总库存');
  assert.equal(all.summary.in_transit_scope, '全部在途调拨单汇总');
  const scoped = await inventoryReport(mysqlRepo(), { depot_id: '1' });
  assert.equal(scoped.summary.total_label, '当前范围库存');
  assert.match(scoped.summary.in_transit_scope, /调出或调入/);
});

test('企业总库存 = 在库量 + 在途量，在途量复用2号 transfers 汇总', async () => {
  const repo = mysqlRepo({
    inventoryRows: [{
      inventory_id: 1, depot_id: 1, material_id: 1,
      depot_code: 'WH', depot_name: '武汉示范粮库',
      material_code: 'R1', material_name: '一级稻谷',
      stock_quantity: 100, available_quantity: 90,
      storage_capacity: 100, min_quantity: null
    }],
    inTransit: 25
  });
  const r = await inventoryReport(repo, {});
  assert.equal(r.summary.stock_quantity, 100);   // 在库，不含在途
  assert.equal(r.summary.in_transit_quantity, 25);
  assert.equal(r.summary.total_quantity, 125);   // 企业总库存
  assert.equal(r.summary.available_quantity, 90);
});
