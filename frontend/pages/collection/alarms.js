import { params } from '../master/common.js';
import { choice, depotLookup, displayTime, initialSelection, listView, timeFilters, warehouseDirectory } from './ui.js';
import { serverContract, supports } from './capabilities.js';
import { environmentalKinds } from './sample-status.js';

const kinds = new Map(environmentalKinds);
const states = new Map([['active', '活跃'], ['recovered', '已恢复']]);

export async function environmentalAlarmPage(ctx, filters, page, page_size, warehouseQuery) {
  const { kind, warehouse_id, ...rest } = filters;
  const query = { ...rest, ...(warehouseQuery && warehouse_id ? { warehouse_id } : {}) };
  const endpoint = (category, pagination = {}) => `/alarms?${params({ ...query, kind: category, ...pagination })}`;
  if (kind) return ctx.api(endpoint(kind, { page, page_size }));

  const offset = (page - 1) * page_size;
  const limit = offset + page_size;
  const sources = await Promise.all(environmentalKinds.map(async ([key]) => {
    const initial = await ctx.api(endpoint(key, { page: 1, page_size: 100 }));
    const items = [...initial.items];
    for (let next = 2; items.length < Math.min(initial.total, limit); next++) {
      const chunk = await ctx.api(endpoint(key, { page: next, page_size: 100 }));
      if (!chunk.items.length) break;
      items.push(...chunk.items);
    }
    return { key, items, total: initial.total };
  }));
  const merged = sources.flatMap(source => source.items);
  merged.sort((left, right) => Date.parse(right.triggered_at) - Date.parse(left.triggered_at));
  const countByKind = Object.fromEntries(sources.map(source => [source.key, source.total]));
  return { items: merged.slice(offset, limit), total: sources.reduce((total, source) => total + source.total, 0), page, page_size, countByKind };
}

export async function render(root, ctx) {
  const path = '/alarms';
  const contract = await serverContract(ctx);
  const depots = await depotLookup(ctx);
  const names = new Map(depots);
  const directory = await warehouseDirectory(ctx, contract, depots);
  const warehouseQuery = !!directory && supports(contract, 'get', path, { query: ['warehouse_id'] });
  const initial = initialSelection(ctx, depots, warehouseQuery ? directory : null);
  const requestedWarehouse = directory?.get(String(ctx.filters?.warehouse_id ?? ''));
  const list = listView(root, ctx, {
    path, warehouses: warehouseQuery ? directory : null,
    defaultFilters: { ...initial, status: states.has(ctx.filters?.status) ? ctx.filters.status : '' },
    description: `默认展示温度、湿度的全部告警（含活跃与已恢复），体现从触发到恢复的变化过程；可按类别或状态进一步筛选。${requestedWarehouse && !warehouseQuery
      ? `仓房「${requestedWarehouse.name}」的告警筛选待后端接入；以下仅为所属粮库的旧告警。`
      : warehouseQuery ? '' : '当前是旧粮库级告警；不会将其归到某个仓房。'}`,
    filters: [choice('kind', '告警类别', environmentalKinds), choice('depot_id', '粮库', depots),
      ...(warehouseQuery ? [choice('warehouse_id', '仓房', [])] : []), choice('status', '状态', [...states]), ...timeFilters],
    fetchPage: (filters, page, pageSize) => environmentalAlarmPage(ctx, filters, page, pageSize, warehouseQuery),
    describeResult: result => result.countByKind ? `温度 ${result.countByKind.temperature} 条 · 湿度 ${result.countByKind.humidity} 条` : '',
    columns: [['alarm_id', '编号'], ['depot', '粮库'], ...(warehouseQuery ? [['warehouse', '仓房']] : []),
      ['kindLabel', '类别'], ['trigger_value', '触发值'], ['latest_value', '最近值'], ['lower_limit_snapshot', '触发时下限'],
      ['upper_limit_snapshot', '触发时上限'], ['statusLabel', '状态'], ['triggered', '触发时间'], ['seen', '最近检测'], ['recovered', '恢复时间']],
    row: record => ({ ...record, depot: names.get(String(record.depot_id)) ?? record.depot_id,
      warehouse: directory?.get(String(record.warehouse_id))?.name ?? record.warehouse_id,
      kindLabel: kinds.get(record.kind) ?? '未知类别', statusLabel: states.get(record.status) ?? '未知状态', is_low: record.status === 'active',
      triggered: displayTime(record.triggered_at), seen: displayTime(record.last_seen_at), recovered: displayTime(record.recovered_at) })
  });
  await list.load();
}
