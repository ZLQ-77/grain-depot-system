import { serverContract, supplemental, supports } from './capabilities.js';
import { choice, dataSections, displayTime, listView, lookup, pendingPanel, timeFilters } from './ui.js';

const alarmStates = [['active', '活跃'], ['recovered', '已恢复']];
const priceColumns = [['material_name', '粮食品种'], ['price', '价格'], ['unit', '单位'],
  ['source', '数据来源'], ['observed', '采样时间']];

export async function render(root, ctx) {
  const contract = await serverContract(ctx);
  const show = async (panel, alarm) => {
    const title = alarm ? '价格预警' : '价格记录';
    const path = alarm ? supplemental.priceAlarms : supplemental.prices;
    const filters = ['page', 'page_size', 'material_id', 'start_time', 'end_time', ...(alarm ? ['status'] : [])];
    if (!supports(contract, 'get', path, { query: filters, permission: 'alarm:read' })) {
      pendingPanel(panel, title, '待联调：当前服务未开放此接口。', '不会用演示数字代替真实报价或预警。');
      return;
    }
    const materials = await lookup(ctx, '/materials', 'material_id', 'material_name');
    const names = new Map(materials);
    const list = listView(panel, ctx, {
      path,
      description: alarm ? '预警由后端判定，按品种、状态或触发时间查询。' : '按品种和采样时间查询，报价单位和来源以记录为准。',
      filters: [choice('material_id', '品种', materials), ...(alarm ? [choice('status', '预警状态', alarmStates)] : []), ...timeFilters],
      columns: alarm ? [['material_name', '粮食品种'], ['trigger_value', '触发价格'], ['latest_value', '最近价格'],
        ['unit', '单位'], ['lower_limit_snapshot', '触发下限'], ['upper_limit_snapshot', '触发上限'],
        ['state', '预警状态'], ['triggered', '触发时间'], ['recovered', '恢复时间']] : priceColumns,
      row: record => ({ ...record, material_name: record.material_name ?? names.get(String(record.material_id)) ?? record.material_id,
        observed: displayTime(record.observed_at), state: new Map(alarmStates).get(record.status),
        triggered: displayTime(record.triggered_at), recovered: displayTime(record.recovered_at), is_low: record.status === 'active' })
    });
    await list.load();
  };
  await dataSections(root, ctx, [{ label: '价格记录', render: panel => show(panel, false) },
    { label: '价格预警', render: panel => show(panel, true) }]);
}
