// 6号：所有 /export 共用的CSV导出器（BOM、转义、公式注入防护、条数上限）。
import { HttpError } from '../../shared/http.js';
import { toDbDateTime } from '../../data/writer.js';

const MAX_ROWS = 10000;

function cell(value) {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;   // 防公式注入
  return '"' + text.replace(/"/g, '""') + '"';          // 内部双引号翻倍
}

export function buildCsv(columns, rows) {
  if (rows.length > MAX_ROWS)
    throw new HttpError(422, `导出超过 ${MAX_ROWS} 条上限，请缩小筛选范围`, { max: MAX_ROWS, actual: rows.length });
  const lines = [columns.map(c => cell(c.label)).join(',')];
  for (const row of rows)
    lines.push(columns.map(c => cell(c.format ? c.format(row[c.key]) : row[c.key])).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function sendCsv(res, filename, columns, rows) {
  res.status(200)
     .set('Content-Type', 'text/csv; charset=utf-8')
     .set('Content-Disposition', `attachment; filename="${filename}"`)
     .send(buildCsv(columns, rows));
}

// 列顺序严格按 CONTRACT.md，别自己调整。
export const COLUMNS = {
  inventory: [
    { key: 'depot_code', label: '粮库编码' },
    { key: 'depot_name', label: '粮库名称' },
    { key: 'warehouse_code', label: '仓房编码' },
    { key: 'warehouse_name', label: '仓房名称' },
    { key: 'material_code', label: '物资编码' },
    { key: 'material_name', label: '物资名称' },
    { key: 'stock_quantity', label: '库存吨数' },
    { key: 'available_quantity', label: '可用吨数' },
    { key: 'min_quantity', label: '最低库存吨数' },
    { key: 'is_low', label: '是否低库存', format: v => (v === true || v === '是') ? '是' : '否' },
    { key: 'update_time', label: '库存更新时间' },
  ],
  stockFlows: [
    { key: 'flow_id', label: '流水编号' },
    { key: 'depot_name', label: '粮库名称' },
    { key: 'material_name', label: '物资名称' },
    { key: 'flow_type', label: '类型', format: v => v === 'in' ? '入库' : v === 'out' ? '出库' : (v ?? '') },
    // 业务类别区分对外采购/销售与内部调拨、盘存调整，避免把内部单据误读成企业进出量。
    { key: 'business_category', label: '业务类别' },
    { key: 'quantity', label: '数量吨数' },
    { key: 'before_stock', label: '变更前库存' },
    { key: 'after_stock', label: '变更后库存' },
    { key: 'operation_time', label: '业务发生时间（北京时间）', format: value => value ? toDbDateTime(value) : '' },
    { key: 'operator_name', label: '经办人' },
    { key: 'remark', label: '备注' },
    { key: 'created_at', label: '库存生效时间（北京时间）', format: value => value ? toDbDateTime(value) : '' },
  ],
  transit: [
    { key: 'transfer_id', label: '调拨单号' },
    { key: 'request_id', label: '业务编号' },
    { key: 'source_depot_name', label: '调出粮库' },
    { key: 'source_warehouse_name', label: '调出仓房' },
    { key: 'target_depot_name', label: '调入粮库' },
    { key: 'target_warehouse_name', label: '调入仓房' },
    { key: 'material_name', label: '品种' },
    { key: 'quantity', label: '在途吨数' },
    { key: 'status', label: '状态' },
    { key: 'dispatched_at', label: '发运时间' },
  ],
  alarms: [
    { key: 'alarm_id', label: '事件编号' },
    { key: 'depot_name', label: '粮库名称' },
    { key: 'material_name', label: '物资名称（环境告警留空）' },
    { key: 'kind', label: '类别' },
    { key: 'trigger_value', label: '触发值' },
    { key: 'latest_value', label: '最新值' },
    { key: 'lower_limit_snapshot', label: '下限快照' },
    { key: 'upper_limit_snapshot', label: '上限快照' },
    { key: 'status', label: '状态' },
    { key: 'triggered_at', label: '触发时间' },
    { key: 'last_seen_at', label: '最近检测时间' },
    { key: 'recovered_at', label: '恢复时间' },
  ],
};
