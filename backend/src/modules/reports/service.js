// 6号报表业务层：筛选口径全部复用2号/3号查询函数，这里只做统计与分页。
import { queryInventoryRows, queryStockFlows } from '../master/service.js';
import { listAlarms } from '../monitoring/service.js';   // 3号告警查询，复用其筛选口径

const pageOf = query => {
  const page = Number(query.page || 1), pageSize = Number(query.page_size || 20);
  return { page, pageSize, offset: (page - 1) * pageSize };
};
// 只挑出筛选字段，page/page_size 不参与筛选
const filters = query => {
  const out = {};
  for (const key of ['depot_id','material_id','flow_type','start_time','end_time','kind','status'])
    if (query[key]) out[key] = query[key];
  return out;
};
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

export async function inventoryReport(repository, query) {
  const { page, pageSize, offset } = pageOf(query);
  const all = await allInventoryRows(repository, query);
  return {
    as_of: new Date().toISOString(),
    summary: {
      stock_quantity: q2(sum(all, 'stock_quantity')),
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
  const ins = all.filter(r => r.flow_type === 'in'), outs = all.filter(r => r.flow_type === 'out');
  return {
    summary: {
      in_quantity: q2(sum(ins, 'quantity')),
      out_quantity: q2(sum(outs, 'quantity')),
      net_quantity: q2(sum(ins, 'quantity') - sum(outs, 'quantity')),
      flow_count: all.length,
    },
    items: all.slice(offset, offset + pageSize),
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
