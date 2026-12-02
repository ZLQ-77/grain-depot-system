import { h, params } from '../master/common.js';
import { responseFields, serverContract, supplemental, supports } from './capabilities.js';
import { choice, dataSections, depotLookup, displayTime, listView, lookup, pendingPanel } from './ui.js';

const availability = new Map([['fresh', '可用'], ['stale', '已过期'], ['unavailable', '不可用']]);

export async function render(root, ctx) {
  const contract = await serverContract(ctx);
  const sections = [
    { label: '实时天气', path: supplemental.weather, permission: 'monitoring:read', key: 'depot_id', target: '粮库', options: () => depotLookup(ctx),
      fallback: '「气象采集」里的人工历史记录不代表实时天气。' },
    { label: '实时路况', path: supplemental.traffic, permission: 'gis:read', key: 'route_id', target: '运输路线',
      options: () => lookup(ctx, '/routes', 'route_id', 'route_name'), fallback: '「运输路线管理」中的维护状态不代表实时路况。' }
  ].filter(section => ctx.can(section.permission));
  if (!sections.length) return pendingPanel(root, '实时天气与路况', '当前账号没有查询权限。', '请联系系统管理员。');

  await dataSections(root, ctx, sections.map(section => ({ label: section.label, render: async panel => {
    const { path, key, permission, target } = section;
    if (!supports(contract, 'get', path, { query: [key], permission })) {
      return pendingPanel(panel, section.label, '待联调：后端尚未开放外部数据查询。', section.fallback);
    }
    if (!responseFields(contract, path, ['condition', 'source', 'observed_at', 'status'])) {
      return pendingPanel(panel, section.label, '待联调：接口尚未声明可展示的响应字段。', '请与后端确认内容、来源、更新时间及可用状态。');
    }
    const options = await section.options();
    const names = new Map(options);
    const list = listView(panel, ctx, {
      description: '按目标查询外部数据。仅展示服务端返回的来源、时间和状态。',
      filters: [choice(key, target, options, true)], defaultFilters: options.length ? { [key]: options[0][0] } : {},
      columns: [['name', target], ['condition', '观测信息'], ['source', '来源'], ['observed', '更新时间'], ['availability', '数据状态']],
      fetchPage: async (filters, page, page_size) => {
        const id = filters[key];
        const record = id ? await ctx.api(`${path}?${params({ [key]: id })}`) : null;
        return { items: record ? [{ ...record, name: names.get(id) }] : [], total: Number(Boolean(record)), page, page_size };
      },
      row: record => ({ ...record, condition: record.condition ?? '暂无观测',
        observed: displayTime(record.observed_at), availability:record.available===false?(record.stale?'缓存已过期':'不可用'):(record.available===true?'可用':availability.get(record.status)??'未返回可用状态') })
    });
    if (!options.length) list.editor.append(h('p', { text: `没有可查询的${target}。` }));
    await list.load();
  } })));
}
