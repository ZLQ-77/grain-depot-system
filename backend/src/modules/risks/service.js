// 3号：统一风险视图。
// 收拢四类风险：仓房温湿度（alarms）、天气、路况、粮价；统一字段给5号页面、6号大屏/报表用。
// 1号约定：risk_id、kind、depot_id、warehouse_id可空、severity、status、triggered_at、updated_at、source、message、advice、依据。
import { HttpError } from '../../shared/http.js';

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
    updated_at: alarm.updated_at || alarm.triggered_at,
    recovered_at: alarm.recovered_at || null,
    source: alarm.source || 'warehouse_iot',
    message: alarm.message || defaultMessage(alarm.kind),
    advice: alarm.advice || defaultAdvice(alarm.kind),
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
  return {
    risk_id: String(record.risk_id),
    kind: record.kind,
    depot_id: String(record.depot_id || depotId || ''),
    warehouse_id: record.warehouse_id === undefined || record.warehouse_id === null ? null : String(record.warehouse_id),
    severity: record.severity || 'medium',
    status: record.status || 'active',
    triggered_at: record.triggered_at,
    updated_at: record.updated_at || record.triggered_at,
    recovered_at: record.recovered_at || null,
    source: record.source || 'external_api',
    message: record.message || '',
    advice: record.advice || '',
    evidence: record.evidence || {}
  };
}

// 粮价预警规则：涨跌超过阈值（默认5%）触发，给出买入/卖出建议。
export function evaluatePriceRisk({ depotId, materialName, changeRate, price, baseline, now = isoNow() }) {
  const threshold = Number(process.env.PRICE_ALERT_RATE || 0.05);
  const rate = Number(changeRate);
  if (!Number.isFinite(rate) || Math.abs(rate) < threshold) return null;
  const up = rate > 0;
  return {
    kind: 'price',
    depot_id: String(depotId),
    severity: Math.abs(rate) >= threshold * 2 ? 'high' : 'medium',
    status: 'active',
    source: 'market_price_api',
    message: materialName + '价格' + (up ? '大涨' : '大跌') + (rate * 100).toFixed(2) + '%',
    advice: up ? '价格明显上涨，建议择机卖出锁定价差' : '价格明显下跌，建议逢低买入补库',
    evidence: { price, baseline, change_rate: rate, threshold }
  };
}

export function listRisks(snapshot, query = {}) {
  const risks = [];
  for (const alarm of snapshot.alarms || []) risks.push(normalizeAlarm(alarm));
  for (const risk of snapshot.risks || []) {
    const normalized = riskFromSnapshot(risk);
    if (normalized) risks.push(normalized);
  }
  // 价格风险：对每条粮价记录按涨跌阈值动态评估，不落库也能反映最新行情。
  const materials = snapshot.materials || [];
  for (const price of snapshot.prices || []) {
    const material = materials.find(item => String(item.material_id) === String(price.material_id));
    const evaluated = evaluatePriceRisk({
      depotId: price.depot_id,
      materialName: material?.material_name || '粮油品种',
      changeRate: price.change_rate,
      price: price.price,
      baseline: price.baseline_price,
      now: price.collect_time
    });
    if (!evaluated) continue;
    risks.push({
      risk_id: 'price-' + String(price.price_id || price.depot_id + '-' + price.material_id),
      ...evaluated,
      warehouse_id: null,
      triggered_at: price.collect_time,
      updated_at: price.collect_time,
      recovered_at: null,
      evidence: { ...evaluated.evidence, data_source: price.source, collect_time: price.collect_time }
    });
  }
  let rows = risks;
  if (query.depot_id) rows = rows.filter(row => String(row.depot_id) === String(query.depot_id));
  if (query.kind) rows = rows.filter(row => row.kind === query.kind);
  if (query.status) rows = rows.filter(row => row.status === query.status);
  rows = rows.slice().sort((a, b) => Date.parse(b.triggered_at) - Date.parse(a.triggered_at));
  const page = Math.max(1, Number(query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size || 20)));
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, page_size: pageSize };
}
