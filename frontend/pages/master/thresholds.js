// 最低库存阈值与预警：低于阈值标红，等于或高于阈值解除。
// 2号约束：未配置时 threshold_id/min_quantity/updated_by/update_time 全是 null、configured=false，
// 必须显示"未配置"，不能显示 0 或当成正常；is_low=true 时该行标红。
// GET /api/inventory-thresholds 已实现，返回里带 stock_quantity，可直接对照最低值。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail, fmtTime } from './common.js';

export async function render(root, ctx) {
  root.replaceChildren();
  const state = { page: 1 };

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('粮库', 'depot_id', { tag:'select',options:[['','全部粮库']] }),
    field('品种', 'material_id', { tag:'select',options:[['','全部品种']] }),
    h('button', { type: 'submit', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    const v = readForm(form);
    try {
      await api('/inventory-thresholds/' + v.inventory_id, { method: 'PUT', body: JSON.stringify({
        min_quantity: v.min_quantity
      }) });
      ctx.notice('阈值已保存，低于阈值会自动预警，补货到阈值后自动解除');
      await load();
    } catch (error) { fail(ctx, error); }
  } }, [
    h('legend', { text: '设置最低库存（按仓房 + 品种组合，库存数量单位：吨）' }),
    field('库存组合 *', 'inventory_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('最低库存/吨 *', 'min_quantity', { attrs: { required: true, pattern: '[0-9]+([.][0-9]{1,2})?', title: '最多两位小数' } }),
    h('button', { type: 'submit', text: '保存阈值' })
  ]);
  if (!ctx.can('threshold:write')) form.hidden = true;

  let depots = [], materials = [], inventories = [], whRows = [];
  try {
    [depots, materials, inventories, whRows] = await Promise.all([
      api('/depots?page_size=100').then(d => d.items),
      api('/materials?page_size=100').then(d => d.items),
      api('/inventories?page_size=100').then(d => d.items),
      api('/warehouses?page_size=100').then(d => d.items).catch(() => [])
    ]);
  } catch (error) { fail(ctx, error); }
  filter.elements.depot_id.replaceChildren(h('option',{value:'',text:'全部粮库'}),...depots.map(d=>h('option',{value:d.depot_id,text:d.depot_name})));
  filter.elements.material_id.replaceChildren(h('option',{value:'',text:'全部品种'}),...materials.map(m=>h('option',{value:m.material_id,text:m.material_name})));
  const dn = Object.fromEntries(depots.map(r => [String(r.depot_id), r.depot_name]));
  const mn = Object.fromEntries(materials.map(r => [String(r.material_id), r.material_name]));
  const wn = Object.fromEntries(whRows.map(w => [String(w.warehouse_id), w.warehouse_name]));
  const hasWarehouse = whRows.length > 0;
  // 阈值挂在库存组合上，而库存组合＝仓房+品种，所以下拉和列表都要带仓房。
  const invWh = Object.fromEntries(inventories.map(i =>
    [String(i.inventory_id), i.warehouse_id != null ? (wn[String(i.warehouse_id)] || i.warehouse_id) : '未分仓房']));
  form.elements.inventory_id.replaceChildren(
    h('option', { value: '', text: '请选择库存组合' }),
    ...inventories.map(i => h('option', {
      value: String(i.inventory_id),
      text: `${dn[String(i.depot_id)] || i.depot_id} / ${invWh[String(i.inventory_id)]} / ${mn[String(i.material_id)] || i.material_id}`
    }))
  );

  async function load() {
    try {
      const data = await api('/inventory-thresholds?' + params({ ...readForm(filter), page: state.page, page_size: 20 }));
      const rows = data.items.map(r => ({
        ...r,
        depot_name: dn[String(r.depot_id)] || r.depot_id,
        warehouse_name: invWh[String(r.inventory_id)] || '未分仓房',
        material_name: mn[String(r.material_id)] || r.material_id,
        configured_text: r.configured ? '已配置' : '未配置',
        // 未配置时后端把 min_quantity / update_time 等全置 null，这里统一显示"未配置"而不是 0 或 —
        min_quantity_text: r.configured ? r.min_quantity : '未配置',
        is_low_text: !r.configured ? '未配置' : (r.is_low ? '低于最低库存 · 预警' : '正常'),
        is_low: !!r.is_low,
        update_time_text: r.configured ? fmtTime(r.update_time) : '未配置'
      }));
      const columns = [
        ['depot_name', '粮库'],
        ...(hasWarehouse ? [['warehouse_name', '仓房']] : []),
        ['material_name', '品种'], ['stock_quantity', '当前库存/吨'],
        ['min_quantity_text', '最低库存/吨'], ['configured_text', '配置状态'],
        ['is_low_text', '预警状态'], ['update_time_text', '更新时间']
      ];
      listBox.replaceChildren(table(columns, rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  await load();
}
