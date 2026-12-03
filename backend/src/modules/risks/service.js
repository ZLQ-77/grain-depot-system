import {isLegacyDepotTemperatureAlarm} from '../alarms/service.js';
// 3号：统一风险视图。
// 收拢四类风险：仓房温湿度（alarms）、天气、路况、粮价；统一字段给5号页面、6号大屏/报表用。
// 1号约定：risk_id、kind、depot_id、warehouse_id可空、severity、status、triggered_at、updated_at、source、message、advice、依据。
import { HttpError } from '../../shared/http.js';
import { PRICE_FRESH_MS } from '../market-price/service.js';

export const RISK_KINDS = Object.freeze(['temperature', 'humidity', 'stock', 'weather', 'traffic', 'price']);

function isoNow() {
  return new Date().toISOString();
}

function defaultMessage(kind, side) {
  const labels = { temperature: '温度', humidity: '湿度', stock: '库存' };
  const label = labels[kind] || '指标';
  if (side) return label + (side === 'high' ? '超出上限' : '低于下限');
  const map = { temperature: '仓温异常', humidity: '仓湿异常', stock: '库存不足预警' };
  return map[kind] || '监测指标异常';
}

function normalizeAlarm(alarm) {
  return {
    risk_id: String(alarm.alarm_id),
    kind: alarm.kind,
    depot_id: String(alarm.depot_id),
    warehouse_id: alarm.warehouse_id === undefined || alarm.warehouse_id === null ? null : String(alarm.warehouse_id),
    severity: alarm.severity || 'medium',
    status: alarm.status === 'active' ? 'active' : 'recovered',
    triggered_at: alarm.triggered_at,
    updated_at: alarm.last_seen_at || alarm.last_sample_time || alarm.updated_at || alarm.triggered_at,
    recovered_at: alarm.recovered_at || null,
    source: alarm.source || 'warehouse_iot',
    message: alarm.message || defaultMessage(alarm.kind),
    advice: alarm.advice || defaultAdvice(alarm.kind),
    // 仓房口径优先：标注告警口径与迁移来源；历史归档事件明确标记，不伪装成正常。
    measurement_scope: alarm.warehouse_id != null ? 'warehouse' : 'legacy_depot',
    migrated_from: alarm.migrated_from || null,
    archive_status: alarm.archive_status || null,
    evidence: {
      trigger_value: alarm.trigger_value ?? null,
      latest_value: alarm.latest_value ?? null,
      lower_limit_snapshot: alarm.lower_limit_snapshot ?? null,
      upper_limit_snapshot: alarm.upper_limit_snapshot ?? null
    }
  };
}

function defaultAdvice(kind) {
  const map = {
    temperature: '检查仓房通风与温控设备，必要时倒仓或翻仓',
    humidity: '检查仓房密闭与除湿设备，防止粮食受潮霉变',
    stock: '及时核对库存并安排补货或出库'
  };
  return map[kind] || '请核查该风险并采取相应措施';
}

function riskFromSnapshot(record, depotId) {
  if (!record) return null;
  const evidence = (typeof record.evidence === 'string' ? safeEvidence(record.evidence) : record.evidence) ?? {};
  return {
    risk_id: String(record.risk_id),
    kind: record.kind,
    depot_id:record.depot_id==null?(depotId==null?null:String(depotId)):String(record.depot_id),
    scope:record.kind==='traffic'?'route':record.depot_id==null?'national':'depot',
    route_id:record.kind==='traffic'?String(record.active_key||'').match(/traffic:route:(\d+)/)?.[1]||null:null,
    warehouse_id: record.warehouse_id === undefined || record.warehouse_id === null ? null : String(record.warehouse_id),
    severity: record.severity || 'medium',
    status: record.status || 'active',
    triggered_at: record.triggered_at,
    updated_at: record.updated_at || record.triggered_at,
    recovered_at: record.recovered_at || null,
    source: record.source || 'external_api',
    message: record.message || '',
    advice: record.advice || '',
    ...(evidence.archive_reason ? { archive_status: 'archived', archive_reason: evidence.archive_reason } : {}),
    evidence
  };
}

// 粮价预警规则（组长口径）：
// - 阈值为项目默认业务参数（默认5%），可由环境变量 PRICE_ALERT_RATE 覆盖，不宣称是老师规定或行业标准。
// - 只比较"同品种、同等级、同单位、同来源"的可比价格；以上一有效报价为基准并显示基准时间。
// - 无可比基准、基准为零、数据过期时不计算涨跌幅，不产生价格风险。
// - 建议措辞中性：提示关注采购成本、结合库存评估，不下买卖指令、不自动交易。

function priceComparability(price) {
  const material = price.material || {};
  return {
    grain_type: price.grain_type ?? material.grain_type ?? null,
    grade: price.grade ?? material.grade ?? null,
    unit: price.unit ?? material.unit ?? null,
    source: price.source ?? price.data_source ?? null
  };
}

// 返回 null 表示不可比/无基准/过期/未达阈值，不产生风险。
export function evaluatePriceRisk({
  depotId, materialName, changeRate, price, baseline, baselineTime, collectTime,
  grade, unit, source, now = isoNow()
}) {
  const configured = Number(process.env.PRICE_ALERT_RATE);
  const threshold = Number.isFinite(configured) && configured > 0 ? configured : 0.05;
  const rate = Number(changeRate);
  const current = Number(price);
  const base = Number(baseline);

  // 无可比基准、基准为零或缺失、无效价格：不计算涨跌幅。
  if (!Number.isFinite(current) || current <= 0) return null;
  if (!Number.isFinite(base) || base <= 0) return null;
  if (!Number.isFinite(rate)) return null;

  // 数据过期判断：报价采集时间或基准时间超过有效期则不计入风险。
  const collectMs = collectTime ? Date.parse(collectTime) : NaN;
  const baselineMs = baselineTime ? Date.parse(baselineTime) : NaN;
  const nowMs = Date.parse(now);
  if (!Number.isFinite(collectMs) || !Number.isFinite(nowMs) || collectMs > nowMs || nowMs - collectMs > PRICE_FRESH_MS) return null;
  if (Number.isFinite(baselineMs) && Number.isFinite(nowMs) && nowMs - baselineMs > PRICE_FRESH_MS * 2) return null;
  // 基准晚于当前报价说明基准口径不对，不计算。
  if (Number.isFinite(collectMs) && Number.isFinite(baselineMs) && baselineMs >= collectMs) return null;

  if (Math.abs(rate) < threshold) return null;
  const up = rate > 0;
  return {
    kind: 'price',
    depot_id: depotId==null?null:String(depotId),
    scope:depotId==null?'national':'depot',
    severity: Math.abs(rate) >= threshold * 2 ? 'high' : 'medium',
    status: 'active',
    source: '公开市场参考价',
    message: materialName + '公开市场参考价较上一有效报价' + (up ? '上涨' : '下跌') + (Math.abs(rate) * 100).toFixed(2) + '%',
    // 中性提示：不下买卖指令，也不自动交易。
    advice: '关注采购成本，结合库存评估采购／销售计划',
    evidence: {
      price: current, baseline: base, baseline_time: baselineTime || null,
      change_rate: rate, threshold, grade: grade ?? null, unit: unit ?? null,
      source: source ?? null, collect_time: collectTime || null
    }
  };
}

function safeEvidence(value){try{return JSON.parse(value);}catch{return {};}}
export function listRisks(snapshot, query = {}) {
  const risks = [];
  for (const alarm of snapshot.alarms || []) {if(isLegacyDepotTemperatureAlarm(alarm)&&(snapshot.warehouses||[]).some(w=>String(w.depot_id)===String(alarm.depot_id)))continue;risks.push(normalizeAlarm(alarm));}
  for (const risk of snapshot.risks || []) {
    const normalized = riskFromSnapshot(risk);
    if (normalized) risks.push(normalized);
  }
  // 价格风险：对每条粮价记录按涨跌阈值动态评估，不落库也能反映最新行情。
  // 门禁收紧（组长2026-12-02）：未经审核的数据绝不因风险视图动态计算而触发正式预警；
  // 展示与预警都只认 audit_status === 'approved'，缺字段/待审核/驳回一律不进入。
  const materials = snapshot.materials || [];
  const latestPrices=new Map();
  for(const price of snapshot.prices||[]){if(price.audit_status!=='approved')continue;const key=price.comparable_key||[price.material_id,price.grade,price.unit,price.source,price.price_type,price.region].join('|');const previous=latestPrices.get(key);if(!previous||String(price.quote_date||price.collect_time)>String(previous.quote_date||previous.collect_time)||(String(price.quote_date||price.collect_time)===String(previous.quote_date||previous.collect_time)&&BigInt(price.price_id||0)>BigInt(previous.price_id||0)))latestPrices.set(key,price);}
  for (const price of latestPrices.values()) {
    if (String(price.audit_status) !== 'approved') continue;
    const material = materials.find(item => String(item.material_id) === String(price.material_id));
    const comparable = priceComparability(price);
    // 基准时间：优先用记录自带字段，否则用该来源上一有效报价的时间。
    const baselineTime = price.baseline_time || price.baseline_collect_time || null;
    const evaluated = evaluatePriceRisk({
      depotId: price.depot_id,
      materialName: material?.material_name || '粮油品种',
      changeRate: price.change_rate,
      price: price.price,
      baseline: price.baseline_price,
      baselineTime,
      collectTime: price.quote_date?price.quote_date+'T00:00:00+08:00':price.collect_time,
      grade: comparable.grade,
      unit: comparable.unit,
      source: comparable.source,
      now: isoNow()
    });
    if (!evaluated) continue;
    risks.push({
      risk_id: 'price-' + String(price.price_id || price.depot_id + '-' + price.material_id),
      ...evaluated,
      warehouse_id: null,
      triggered_at: price.collect_time,
      updated_at: price.collect_time,
      recovered_at: null,
      evidence: { ...evaluated.evidence, data_source: comparable.source, collect_time: price.collect_time }
    });
  }
  let rows = risks;
  if (query.depot_id) rows = rows.filter(row => row.depot_id==null || String(row.depot_id) === String(query.depot_id) || row.evidence?.affected_depot_ids?.map(String).includes(String(query.depot_id)));
  if (query.kind) rows = rows.filter(row => row.kind === query.kind);
  if (query.status) rows = rows.filter(row => row.status === query.status);
  rows = rows.slice().sort((a, b) => Date.parse(b.triggered_at) - Date.parse(a.triggered_at));
  const page = Math.max(1, Number(query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size || 20)));
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, page_size: pageSize };
}
