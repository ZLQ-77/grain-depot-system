// 3号：粮价按组长口径改为"公开报价＋审核录入"，不再宣称实时API接入。
// 关键规则：
// - 页面标注"公开市场参考价"，不称"实时粮价"。
// - 保存原文链接、报价日期、地区、品种等级、价格类型、单位；来源可追溯。
// - 全国参考价不复制成多库本地报价：同一原文链接、日期和可比序列只允许一条记录。
// - 可比性：同品种、同等级、同单位、同来源、同价格类型、同地区才可比；
//   等级不匹配不自动映射为"一级"，稻谷≠大米、小麦≠面粉、期货≠现货。
// - 涨跌幅按同一可比序列的"上一有效报价"计算；无基准显示"暂不可计算"。
import { HttpError } from '../../shared/http.js';

export const PRICE_NATURE = '公开市场参考价';
export const PRICE_FRESH_MS = 7 * 24 * 3600 * 1000;
export const AUDIT_STATUS = Object.freeze(['pending', 'approved', 'rejected']);
const PRICE_TYPES = Object.freeze(['现货', '期货', '收购价', '批发价', '零售价']);

function isoNow() { return new Date().toISOString(); }

function str(value) { return value === undefined || value === null ? '' : String(value); }

// 可比序列键：同品种/同等级/同单位/同来源/同价格类型/同地区才可比。
// 地区纳入键，确保全国参考价不会和多库本地报价混为同一序列。
export function comparableKey(price) {
  return [str(price.grain_type), str(price.grade), str(price.unit), str(price.source),
    str(price.price_type), str(price.region)].join('|');
}

// 录入校验：必填完整口径；等级/价格类型显式录入，不从品种名推断。
export function validateQuote(body, materials = []) {
  const fields = {};
  const material = materials.find(row => String(row.material_id) === String(body.material_id));
  if (!material) fields.material_id = '品种不存在';
  const price = Number(body.price);
  if (!Number.isFinite(price) || price <= 0) fields.price = '价格必须为正数';
  if (!str(body.grade).trim()) fields.grade = '必须显式填写品种等级，不自动映射为一级';
  if (!str(body.price_type).trim() || !PRICE_TYPES.includes(str(body.price_type).trim()))
    fields.price_type = '价格类型必填，取值为：' + PRICE_TYPES.join('/');
  if (!str(body.unit).trim()) fields.unit = '单位必填';
  if (!str(body.quote_date).trim() || Number.isNaN(Date.parse(body.quote_date)))
    fields.quote_date = '报价日期格式不正确';
  if (!str(body.source).trim()) fields.source = '来源必填';
  if (!str(body.source_url).trim()) fields.source_url = '原文链接必填，保证出处可追溯';
  if (!str(body.region).trim()) fields.region = '报价地区必填，全国参考价填"全国"';
  if (Object.keys(fields).length) throw new HttpError(400, '报价录入信息不完整', { fields });
  return {
    material_id: String(body.material_id),
    grain_type: material.grain_type,
    price,
    grade: str(body.grade).trim(),
    price_type: str(body.price_type).trim(),
    unit: str(body.unit).trim(),
    quote_date: str(body.quote_date).trim(),
    source: str(body.source).trim(),
    source_url: str(body.source_url).trim(),
    region: str(body.region).trim(),
    depot_id: str(body.region).trim() === '全国' ? null : (body.depot_id == null ? null : String(body.depot_id)),
    remark: str(body.remark).trim(),
    comparable_key: comparableKey({
      grain_type: material.grain_type, grade: str(body.grade).trim(), unit: str(body.unit).trim(),
      source: str(body.source).trim(), price_type: str(body.price_type).trim(), region: str(body.region).trim()
    })
  };
}

// 查重键（组长2026-12-02调整）：来源文档＋报价日期＋品种＋等级＋地区＋价格类型＋单位。
// 同一份周报可能含多个品种/等级/地区报价，应允许逐项录入；只有这七项全相同才算重复。
// 全国参考价仍保持全国口径（region='全国'→depot_id=null），不复制为三地本地报价。
export function dedupKey(row) {
  return [str(row.source_url), str(row.quote_date).slice(0, 10), str(row.material_id || row.grain_type),
    str(row.grade), str(row.region), str(row.price_type), str(row.unit)].join('|');
}

export function assertNoDuplicate(rows, record, excludeId = null) {
  const key = dedupKey(record);
  const duplicate = (rows || []).find(row =>
    dedupKey(row) === key && String(row.price_id) !== String(excludeId));
  if (duplicate) throw new HttpError(409, '来源文档＋报价日期＋品种＋等级＋地区＋价格类型＋单位完全相同的报价已存在，不能重复录入');
}

// 找上一有效报价：同一可比序列、已审核通过、报价日期严格早于当前、取最近的一条。
// 门禁收紧：未审核/驳回记录一律不得作为基准（不再用 || 'approved' 默认放行）。
export function previousApproved(rows, record) {
  const currentTime = Date.parse(record.quote_date);
  return (rows || [])
    .filter(row => String(row.audit_status) === 'approved'
      && String(row.comparable_key || comparableKey(row)) === record.comparable_key
      && String(row.price_id) !== String(record.price_id)
      && Date.parse(row.quote_date) < currentTime)
    .sort((a, b) => Date.parse(b.quote_date) - Date.parse(a.quote_date))[0] || null;
}

// 审核：通过时基于上一有效报价计算涨跌幅；无基准或基准为零 → 暂不可计算（change_rate=null）。
export function approveQuote(rows, record, reviewerId) {
  if (record.audit_status === 'approved') return { ...record };
  const base = previousApproved(rows, record);
  const baseline = base ? Number(base.price) : null;
  const validBase = baseline !== null && Number.isFinite(baseline) && baseline > 0;
  const changeRate = validBase ? Number(((Number(record.price) - baseline) / baseline).toFixed(6)) : null;
  return {
    ...record,
    audit_status: 'approved',
    audit_by: String(reviewerId ?? ''),
    audit_time: isoNow(),
    baseline_price_id: base ? String(base.price_id) : null,
    baseline_price: validBase ? baseline : null,
    baseline_time: base ? base.quote_date : null,
    change_rate: changeRate,
    change_status: validBase ? 'computed' : 'unavailable'
  };
}

// 视图输出：明确标注公开市场参考价与涨跌幅计算状态。
export function toPriceView(row, material, now = Date.now()) {
  const comparable = {
    grain_type: row.grain_type ?? material?.grain_type ?? null,
    grade: row.grade ?? material?.grade ?? null,
    unit: row.unit ?? material?.unit ?? null,
    source: row.source ?? null,
    price_type: row.price_type ?? null,
    region: row.region ?? null
  };
  const observed = row.quote_date ? Date.parse(row.quote_date + 'T00:00:00+08:00') : Date.parse(row.collect_time);
  const freshness = !Number.isFinite(observed) || observed > now ? 'unknown' : now - observed > PRICE_FRESH_MS ? 'stale' : 'fresh';
  return {
    freshness,
    source:row.source||'',observed_at:row.quote_date||row.collect_time||null,status:row.audit_status||'pending',benchmark:row.baseline_price==null?'暂不可计算':String(row.baseline_price)+' '+String(row.unit||''),
    price_id: String(row.price_id),
    depot_id: row.depot_id == null ? null : String(row.depot_id),
    material_id: String(row.material_id),
    material_name: material?.material_name ?? '',
    price: Number(row.price),
    baseline_price: row.baseline_price == null ? null : Number(row.baseline_price),
    baseline_time: row.baseline_time || null,
    change_rate: row.change_rate == null ? null : Number(row.change_rate),
    change_status: row.change_status || (row.change_rate == null ? 'unavailable' : 'computed'),
    change_display: row.change_rate == null ? '暂不可计算' : (Number(row.change_rate) * 100).toFixed(2) + '%',
    price_nature: PRICE_NATURE,
    ...comparable,
    source_url: row.source_url || null,
    quote_date: row.quote_date,
    audit_status: row.audit_status || 'approved',
    collect_time: row.quote_date,
    remark: row.remark || null,
    data_source: row.source
  };
}
