// 6号报表业务层：筛选口径全部复用2号/3号查询函数，这里只做统计与分页。
import { queryInventoryRows, queryStockFlows } from '../master/service.js';
import { queryTransitSummary } from '../master/transfer.js'; // 2号在途汇总：与 GET /api/transfers 同口径，支持品种筛选
import { listAlarms } from '../monitoring/service.js';   // 3号告警查询，复用其筛选口径

// 内部单据不是对外采购/销售。分类以 t_business_flow_ref 的真实关联为准（2号查询层带出
// business_type / business_phase），request_id 只是单据编号，不能作为财务统计依据：
// 一条普通入库即使编号为 TRF-123-IN，没有真实调拨关联也必须算对外入库。
const CATEGORY_LABEL = {
  external_in: '对外入库', external_out: '对外出库',
  transfer_out: '内部调拨出库', transfer_in: '内部调拨入库',
  adjust_in: '盘盈调整', adjust_out: '盘亏调整', other: '其他'
};

// 分类结果直接决定哪些流水计入「企业进出量」：只有 external_in / external_out 计入。
export function flowCategory(row) {
  const type = row?.business_type;
  if (type === 'transfer') {
    if (row?.business_phase === 'receipt' || row?.flow_type === 'in') return 'transfer_in';
    if (row?.business_phase === 'dispatch' || row?.flow_type === 'out') return 'transfer_out';
  }
  if (type === 'stocktake') return row?.flow_type === 'in' ? 'adjust_in' : 'adjust_out';
  return row?.flow_type === 'in' ? 'external_in' : row?.flow_type === 'out' ? 'external_out' : 'other';
}
export function flowCategoryLabel(row) {
  return CATEGORY_LABEL[flowCategory(row)] ?? '其他';
}
export function withFlowCategory(rows) {
  return rows.map(row => ({ ...row, business_category: flowCategoryLabel(row) }));
}

// 纯统计函数，便于单测：内部调拨/盘存调账单独列示，绝不混入企业进/出库量。
export function summarizeFlows(rows) {
  const by = {};
  for (const row of rows) {
    const category = flowCategory(row);
    by[category] = (by[category] || 0) + Number(row.quantity || 0);
  }
  const amount = category => q2(by[category] || 0);
  const inQuantity = amount('external_in');
  const outQuantity = amount('external_out');
  return {
    in_quantity: inQuantity,
    out_quantity: outQuantity,
    net_quantity: q2(inQuantity - outQuantity),
    transfer_in_quantity: amount('transfer_in'),
    transfer_out_quantity: amount('transfer_out'),
    adjust_in_quantity: amount('adjust_in'),
    adjust_out_quantity: amount('adjust_out'),
    internal_in_quantity: q2(amount('transfer_in') + amount('adjust_in')),
    internal_out_quantity: q2(amount('transfer_out') + amount('adjust_out')),
    flow_count: rows.length
  };
}

const pageOf = query => {
  const page = Number(query.page || 1), pageSize = Number(query.page_size || 20);
  return { page, pageSize, offset: (page - 1) * pageSize };
};
// 只挑出筛选字段，page/page_size 不参与筛选
const filters = query => {
  const out = {};
  for (const key of ['depot_id','warehouse_id','material_id','flow_type','start_time','end_time','time_basis','kind','status'])
    if (query[key]) out[key] = query[key];
  return out;
};
// 是否按粮库/仓房/品种收窄了范围：用于「企业总库存 / 当前范围库存」命名区分。
const isScoped = query => ['depot_id','warehouse_id','material_id'].some(k => query[k]);
const q2 = n => Number(n.toFixed(2));
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);

// 三条取数通道：JSON 页面和 CSV 导出共用，保证「同一份过滤结果」。
export const allInventoryRows = (repository, query) => queryInventoryRows(repository, filters(query));
export const allFlowRows     = (repository, query) => queryStockFlows(repository, filters(query));
export async function allAlarmRows(repository, query) {
  // 复用3号 listAlarms 的筛选口径（depot_id/material_id/kind/status/时间），不另写筛选逻辑。
  // listAlarms 自带分页，这里传超大 page_size 取全量供 summary 与 CSV 共用，外层再分页。
  const snapshot = await repository.getSnapshot();
  const { items } = listAlarms(snapshot, { ...filters(query), page: 1, page_size: Number.MAX_SAFE_INTEGER });
  return items;
}
// 流水/告警的 CSV 需要粮库名、物资名，从快照补齐（2号查询函数只返回 id）。
export async function attachNames(repository, rows) {
  const snap = await repository.getSnapshot();
  const depots = Object.fromEntries(snap.depots.map(d => [String(d.depot_id), d.depot_name]));
  const materials = Object.fromEntries(snap.materials.map(m => [String(m.material_id), m.material_name]));
  return rows.map(r => ({ ...r,
    depot_name: r.depot_name ?? (depots[String(r.depot_id)] || ''),
    material_name: r.material_name ?? (r.material_id ? (materials[String(r.material_id)] || '') : '') }));
}

// 在途量直接复用2号在途汇总口径，并用与在库明细相同的筛选条件（depot_id + material_id）。
// 防止「查小麦却计入稻谷在途量」：两个口径必须共用同一份 filters(query)。
export async function inTransitQuantity(repository, query) {
  const result = await queryTransitSummary(repository, filters(query));
  return q2(Number(result?.in_transit_quantity || 0));
}

export async function inventoryReport(repository, query) {
  const { page, pageSize, offset } = pageOf(query);
  const all = await allInventoryRows(repository, query);
  const stockQuantity = q2(sum(all, 'stock_quantity'));
  const inTransit = await inTransitQuantity(repository, query);
  return {
    as_of: new Date().toISOString(),
    summary: {
      stock_quantity: stockQuantity,          // 在库量：SUM(t_grain_inventory.stock_quantity)
      in_transit_quantity: inTransit,         // 在途量：t_transfer.status='in_transit'，按同范围筛选
      total_quantity: q2(stockQuantity + inTransit), // 在库 + 在途
      total_label: isScoped(query) ? '当前范围库存' : '企业总库存',
      in_transit_scope: query.depot_id
        ? '按调出或调入该粮库相关的在途单汇总'
        : query.material_id ? '按所选品种的在途单汇总' : '全部在途调拨单汇总',
      available_quantity: q2(sum(all, 'available_quantity')),
      inventory_count: all.length,
      low_inventory_count: all.filter(r => r.is_low === true).length,
    },
    items: all.slice(offset, offset + pageSize),
    total: all.length, page, page_size: pageSize, data_mode: repository.mode,
  };
}

export async function flowReport(repository, query) {
  const { page, pageSize, offset } = pageOf(query);
  const all = await allFlowRows(repository, query);
  return {
    summary: summarizeFlows(all),
    items: withFlowCategory(all.slice(offset, offset + pageSize)),
    total: all.length, page, page_size: pageSize, data_mode: repository.mode,
  };
}

export async function alarmReport(repository, query) {
  const { page, pageSize, offset } = pageOf(query);
  const all = await allAlarmRows(repository, query);
  return {
    summary: {
      event_count: all.length,
      active_count: all.filter(r => r.status === 'active').length,
      recovered_count: all.filter(r => r.status === 'recovered').length,
    },
    items: all.slice(offset, offset + pageSize),
    total: all.length, page, page_size: pageSize, data_mode: repository.mode,
    pending: false,   // 3号 listAlarms 已接入
  };
}
