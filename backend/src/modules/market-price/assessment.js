import { comparableKey, PRICE_FRESH_MS, toPriceView } from './service.js';

export function priceAlertThreshold() {
  const value = Number(process.env.PRICE_ALERT_RATE);
  return Number.isFinite(value) && value > 0 ? value : 0.05;
}

export function priceTime(value) {
  if (!value) return NaN;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+08:00` : value);
}

export function assessPrice({ changeRate, price, baseline, baselineTime, collectTime, now = Date.now(), threshold = priceAlertThreshold() }) {
  const asOf = typeof now === 'number' ? now : priceTime(now);
  const observed = priceTime(collectTime), previous = priceTime(baselineTime);
  const rate = Number(changeRate), current = Number(price), base = Number(baseline);
  const result = (status, reason) => ({ status, reason, threshold });
  if (!Number.isFinite(observed) || !Number.isFinite(asOf) || observed > asOf)
    return result('invalid_quote', '报价时间缺失或无效');
  if (asOf - observed > PRICE_FRESH_MS) return result('stale_quote', '当前报价超过 7 天');
  if (!Number.isFinite(current) || current <= 0) return result('invalid_quote', '当前价格无效');
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(rate) || changeRate == null || changeRate === '')
    return result('no_baseline', '缺少同口径、已审核的较早报价');
  if (!Number.isFinite(previous) || previous >= observed) return result('no_baseline', '基准日期缺失或不早于当前报价');
  if (asOf - previous > PRICE_FRESH_MS * 2) return result('stale_baseline', '基准报价超过 14 天');
  if (Math.abs(rate) < threshold) return result('below_threshold', '本次涨跌幅未达到预警阈值');
  const severity = Math.abs(rate) >= threshold * 2 ? 'high' : 'medium';
  return { ...result('active', '本次涨跌幅达到预警阈值'), severity };
}

export function assessQuote(row, options) {
  return assessPrice({ price: row.price, baseline: row.baseline_price, changeRate: row.change_rate,
    collectTime: row.quote_date || row.collect_time, baselineTime: row.baseline_time || row.baseline_collect_time, ...options });
}

const timestamp = row => priceTime(row.quote_date || row.collect_time);
const validTimeOrOldest = value => Number.isFinite(value) ? value : -Infinity;
const byId = new Intl.Collator('en', { numeric: true });

export function compareQuotes(left, right) {
  return validTimeOrOldest(timestamp(right)) - validTimeOrOldest(timestamp(left)) || byId.compare(String(right.price_id), String(left.price_id));
}

export function groupApprovedQuotes(rows, materialLookup) {
  const groups = new Map();
  for (const row of rows) {
    if (row.audit_status !== 'approved') continue;
    const material = materialLookup.get(String(row.material_id));
    const key = row.comparable_key || comparableKey({ ...row, grain_type: row.grain_type || material?.grain_type || row.material_id });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map(group => group.sort(compareQuotes)).sort((left, right) => compareQuotes(left[0], right[0]));
}

export function marketOverview(rows, materials, { now = Date.now(), threshold = priceAlertThreshold() } = {}) {
  const materialLookup = new Map(materials.map(row => [String(row.material_id), row]));
  const totals = { total: 0, active: 0, below_threshold: 0, unassessed: 0 };
  const series = groupApprovedQuotes(rows, materialLookup).map(group => {
    const [current] = group;
    const view = row => toPriceView(row, materialLookup.get(String(row.material_id)), now);
    const assessment = assessQuote(current, { now, threshold });
    totals.total++;
    totals[assessment.status === 'active' || assessment.status === 'below_threshold' ? assessment.status : 'unassessed']++;
    const byDate = new Map();
    for (const row of group) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.quote_date || '') || !Number.isFinite(timestamp(row)) ||
          timestamp(row) > now || !Number.isFinite(Number(row.price)) || Number(row.price) <= 0 || byDate.has(row.quote_date)) continue;
      byDate.set(row.quote_date, view(row));
      if (byDate.size === 12) break;
    }
    return { latest: view(current), assessment, history: [...byDate.values()].reverse() };
  });
  return { as_of: new Date(now).toISOString(), threshold, totals, series };
}
