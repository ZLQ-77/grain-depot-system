import { serverContract, supplemental, supports } from './capabilities.js';
import { choice, dataSections, depotLookup, displayTime, listView, lookup, pendingPanel } from './ui.js';

export async function render(root, ctx) {
  const contract = await serverContract(ctx);
  const show = async (panel, traffic) => {
    const path = traffic ? supplemental.traffic : supplemental.weather;
    const id = traffic ? 'route_id' : 'depot_id';
    if (!supports(contract, 'get', path, { query: ['page', 'page_size', id], permission: 'data:read' })) {
      pendingPanel(panel, traffic ? '实时路线交通' : '粮库实时天气', '待联调：当前服务未开放实时数据接口。',
        traffic ? '仍可在「运输路线管理」查看维护状态，该状态不代表实时路况。' : '仍可在「气象采集」查询历史记录，历史记录不代表实时天气。');
      return;
    }
    const options = traffic ? await lookup(ctx, '/routes', id, 'route_name') : await depotLookup(ctx);
    const names = new Map(options);
    const list = listView(panel, ctx, {
      path, description: '面向武汉、宜昌、襄阳的业务粮库和运输路线；更新范围、时间与状态以服务端返回为准。',
      filters: [choice(id, traffic ? '运输路线' : '粮库', options)],
      columns: [['name', traffic ? '运输路线' : '粮库'], ...(traffic
        ? [['condition', '交通情况']]
        : [['condition', '天气'], ['temperature', '气温（℃）'], ['rainfall', '降雨量（mm）']]),
      ['source', '来源'], ['observed', '更新时间'], ['availability', '数据状态']],
      row: record => ({ ...record, name: names.get(String(record[id])) ?? record[id], observed: displayTime(record.observed_at),
        availability: ({ fresh: '已更新', stale: '已过期', unavailable: '暂不可用' })[record.status] ?? '未知' })
    });
    await list.load();
  };
  await dataSections(root, ctx, [{ label: '实时天气', render: panel => show(panel, false) },
    { label: '实时路况', render: panel => show(panel, true) }]);
}
