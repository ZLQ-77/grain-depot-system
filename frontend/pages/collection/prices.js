import { responseFields, serverContract, supplemental, supports } from './capabilities.js';
import { choice, dataSections, depotLookup, displayTime, listView, lookup, pendingPanel } from './ui.js';

export async function render(root, ctx) {
  const contract = await serverContract(ctx);
  const show = async (panel, risk) => {
    const title = risk ? '统一风险与价格预警' : '粮食价格记录';
    const path = risk ? supplemental.risks : supplemental.prices;
    const permission = risk ? 'alarm:read' : 'report:read';
    const query = ['page', 'page_size', 'depot_id', ...(risk ? [] : ['material_id'])];
    if (!supports(contract, 'get', path, { query, permission })) {
      return pendingPanel(panel, title, '待联调：当前服务尚未实现此接口。', '不会用演示数字代替真实报价或风险。');
    }
    const fields = risk ? ['risk_id', 'kind', 'depot_id', 'warehouse_id', 'severity', 'status', 'triggered_at', 'updated_at', 'source', 'message', 'advice']
      : ['depot_id', 'material_id', 'price', 'unit', 'source', 'observed_at', 'status', 'benchmark'];
    if (!responseFields(contract, path, fields, { list: true })) {
      return pendingPanel(panel, title, '待联调：接口尚未声明页面所需的字段。', '请与后端确认最终响应后再启用。');
    }
    const depots = await depotLookup(ctx);
    const materials = risk ? [] : await lookup(ctx, '/materials', 'material_id', 'material_name');
    const depotNames = new Map(depots);
    const materialNames = new Map(materials);
    const list = listView(panel, ctx, {
      path,
      description: risk ? '风险由后端判定，包含统一风险列表及价格类预警。' : '按粮库、品种查询报价、比较基准、来源和采价时间。',
      filters: [choice('depot_id', '粮库', depots), ...(risk ? [] : [choice('material_id', '品种', materials)])],
      columns: risk ? [['depot', '粮库'], ['kind', '类别'], ['severity', '等级'], ['status', '状态'], ['message', '摘要'], ['advice', '建议'],
        ['source', '来源'], ['triggered', '触发时间'], ['updated', '更新时间']]
        : [['depot', '粮库'], ['material', '品种'], ['price', '价格'], ['unit', '单位'], ['benchmark', '比较基准'], ['source', '来源'], ['observed', '采价时间'], ['status', '可用状态']],
      row: record => ({ ...record, depot: depotNames.get(String(record.depot_id)) ?? record.depot_id,
        material: materialNames.get(String(record.material_id)) ?? record.material_id, observed: displayTime(record.observed_at),
        updated: displayTime(record.updated_at), triggered: displayTime(record.triggered_at) })
    });
    await list.load();
  };
  const sections = [];
  if (ctx.can('report:read')) sections.push({ label: '价格记录', render: panel => show(panel, false) });
  if (ctx.can('alarm:read')) sections.push({ label: '统一风险与价格预警', render: panel => show(panel, true) });
  if (!sections.length) return pendingPanel(root, '粮食价格与预警', '当前账号没有查询权限。', '请联系系统管理员。');
  await dataSections(root, ctx, sections);
}
