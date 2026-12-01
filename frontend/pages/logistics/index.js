import { h, fail } from '../master/common.js';
import { canWrite, choice, choices, depotLookup, listView, text, writeForm } from '../collection/ui.js';

export const pages = [
  { id: 'logistics-vehicles', label: '车辆管理', view: 'data:read', file: '/pages/logistics/index.js' },
  { id: 'logistics-routes', label: '运输路线管理', view: 'data:read', file: '/pages/logistics/routes.js' }
];

const keyword = text('keyword', '关键词', 100);
const quantity = (name, label, required) => ({ name, label, attrs: {
  type: 'text', inputmode: 'decimal', required, pattern: '(0|[1-9][0-9]{0,7})(\\.[0-9]{1,2})?',
  title: '非负数，最多 8 位整数和 2 位小数'
} });

async function renderManagement(root, ctx, config) {
  const writable = canWrite(ctx, 'logistics:write');
  let editingId;
  let deleting = false;
  let editor;
  const itemPath = id => `${config.path}/${encodeURIComponent(id)}`;
  const clearEditor = () => { editingId = undefined; editor.fill(); };
  const list = listView(root, ctx, {
    ...config,
    columns: writable ? [...config.columns, ['actions', '操作']] : config.columns,
    row: row => ({ ...row, ...config.row?.(row), actions: writable ? h('div', { class: 'row-actions' },
      h('button', { type: 'button', text: '编辑', onclick: () => {
        if (editor.pending() || deleting) return;
        editingId = row[config.id];
        editor.fill(row, true);
        editor.node.scrollIntoView({ block: 'nearest' });
        editor.form.elements.namedItem(config.fields[0].name).focus();
      } }),
      h('button', { type: 'button', text: '删除', onclick: async event => {
        if (deleting || editor.pending() || !window.confirm(`确认删除「${row[config.name]}」？此操作不能撤销。`)) return;
        const button = event.currentTarget;
        deleting = true;
        button.disabled = true;
        try {
          await ctx.api(itemPath(row[config.id]), { method: 'DELETE' });
          if (editingId === row[config.id]) clearEditor();
          ctx.notice('记录已删除。', 'success');
          await list.load(undefined, { fallback: true });
        } catch (error) { fail(ctx, error); }
        finally { deleting = false; button.disabled = false; }
      } })) : null })
  });

  if (writable) {
    editor = writeForm(ctx, {
      title: config.title, fields: config.fields, defaults: config.defaults, cancel: clearEditor, keepEmpty: true,
      validate: body => {
        if (deleting) throw new Error('正在删除记录，请稍后再保存');
        config.validate?.(body);
      },
      submit: body => ctx.api(editingId ? itemPath(editingId) : config.path, { method: editingId ? 'PUT' : 'POST', body }),
      onSuccess: async () => {
        clearEditor();
        ctx.notice('记录已保存。若未出现在本页，可按名称筛选。', 'success');
        await list.load();
      }
    });
    list.editor.append(editor.node);
  }
  await list.load();
}

export function render(root, ctx) {
  const statuses = choices(['空闲', '运输中', '已到达', '停用']);
  return renderManagement(root, ctx, {
    path: '/vehicles', id: 'vehicle_id', name: 'plate_no', title: '新增车辆', defaults: { status: '空闲' },
    description: '查询车牌、载重和运输状态。存在定位记录的车辆不能删除，可将车辆状态改为停用。',
    filters: [keyword, choice('status', '车辆状态', statuses)],
    fields: [text('plate_no', '车牌号', 30, true), text('vehicle_type', '车辆类型', 50), quantity('capacity', '载重（吨）', true),
      text('driver_name', '司机姓名', 50), text('driver_phone', '司机电话', 30), choice('status', '车辆状态', statuses, true)],
    columns: [['plate_no', '车牌号'], ['vehicle_type', '车辆类型'], ['capacity', '载重（吨）'], ['driver_name', '司机'], ['driver_phone', '联系电话'], ['status', '车辆状态']]
  });
}

export async function renderRoutes(root, ctx) {
  const depots = await depotLookup(ctx);
  const names = new Map(depots);
  const statuses = choices(['正常', '临时封闭', '废弃']);
  const start = required => choice('start_depot_id', '起点粮库', depots, required);
  const end = required => choice('end_depot_id', '终点粮库', depots, required);
  return renderManagement(root, ctx, {
    path: '/routes', id: 'route_id', name: 'route_name', title: '新增路线', defaults: { route_status: '正常' },
    description: '维护粮库之间的运输路线。编辑时，里程留空表示不修改；路线状态为业务维护结果，不代表实时路况。',
    filters: [keyword, start(false), end(false), choice('route_status', '路线状态', statuses)],
    fields: [text('route_name', '路线名称', 100, true), start(true), end(true), quantity('distance_km', '里程（km）', false),
      choice('route_status', '路线状态', statuses, true), text('remark', '备注', 200)],
    validate: body => {
      if (body.start_depot_id === body.end_depot_id) throw new Error('起点粮库和终点粮库不能相同');
    },
    columns: [['route_name', '路线名称'], ['start', '起点粮库'], ['end', '终点粮库'], ['distance_km', '里程（km）'], ['route_status', '路线状态'], ['remark', '备注']],
    row: row => ({ start: names.get(String(row.start_depot_id)) ?? row.start_depot_id, end: names.get(String(row.end_depot_id)) ?? row.end_depot_id })
  });
}
