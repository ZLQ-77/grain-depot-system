import {allRows,warehouseRows} from './common.js';
// 库存管理：查询当前库存 + 管理员创建零余额库存组合。
// 口径：企业→粮库→仓房→分品种库存，库存按"仓房+品种"唯一确定，数量统一为吨。
// 重点：/inventories 没有 PUT/DELETE，绝对不做"直接改库存数量"的输入框，库存只能由出入库流水改变。
// storage_capacity 是后端算出的已占用库容，不是分配上限，不给输入框；上限是仓房 total_capacity。
// 创建表单权限 inventory:initialize 只有 admin 有。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail, options } from './common.js';

export async function render(root, ctx) {
  root.replaceChildren();
  const state = { page: 1 };

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('关键词', 'keyword', { attrs: { placeholder: '备注关键词' } }),
    field('粮库', 'depot_id', { tag: 'select', options: [['', '全部']] }),
    field('仓房', 'warehouse_id', { tag: 'select', options: [['', '全部仓房']] }),
    field('品种', 'material_id', { tag: 'select', options: [['', '全部']] }),
    h('button', { type: 'submit', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    const v = readForm(form);
    try {
      // 只传 depot_id / warehouse_id / material_id / remark，数量从 0 开始
      const body = { depot_id: v.depot_id, material_id: v.material_id, remark: v.remark };
      if (v.warehouse_id) body.warehouse_id = v.warehouse_id;
      await api('/inventories', { method: 'POST', body: JSON.stringify(body) });
      form.reset(); syncCreateWarehouses(); ctx.notice('已创建零余额库存组合，仓房+品种唯一；请通过出入库登记调整数量'); await load();
    } catch (error) { fail(ctx, error); }
  } }, [
    h('legend', { text: '新增库存组合（按仓房+品种，数量初始为 0，不能手填）' }),
    field('粮库 *', 'depot_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('仓房 *', 'warehouse_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('品种 *', 'material_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('备注', 'remark', { attrs: { maxlength: 200 } }),
    h('button', { type: 'submit', text: '创建' })
  ]);
  if (!ctx.can('inventory:initialize')) form.hidden = true;

  // 下拉选项依赖粮库、仓房、品种列表
  let depots = [], materials = [], warehouses = [];
  try {
    [depots, materials, warehouses] = await Promise.all([
      options('/depots', 'depot_id', 'depot_name'),
      options('/materials', 'material_id', 'material_name'),
      warehouseRows().then(rows=>rows.map(row=>[String(row.warehouse_id),row.warehouse_name]))
    ]);
  } catch (error) { fail(ctx, error); }
  const fill = (select, list, allLabel) => {
    select.replaceChildren(h('option', { value: '', text: allLabel }),
      ...list.map(([v, t]) => h('option', { value: v, text: t })));
  };
  fill(filter.elements.depot_id, depots, '全部粮库');
  fill(filter.elements.material_id, materials, '全部品种');
  fill(form.elements.depot_id, depots.slice(), '请选择粮库');
  fill(form.elements.material_id, materials.slice(), '请选择品种');
  form.elements.depot_id.options[0].value = '';

  const depotNames = Object.fromEntries(depots);
  // 仓房带粮库前缀，避免各库同名"1号仓"混淆。
  let whRows = [];
  try { whRows = await warehouseRows(); } catch (error) {fail(ctx,error);return;}
  const whByDepot = new Map();
  for (const w of whRows) {
    const k = String(w.depot_id);
    if (!whByDepot.has(k)) whByDepot.set(k, []);
    whByDepot.get(k).push([String(w.warehouse_id), `${depotNames[k] || k} / ${w.warehouse_name}`]);
  }
  // 老库（未升级）没有仓房表：仓房字段整体隐藏，退回粮库+品种口径。
  const hasWarehouse = whRows.length > 0;
  if (!hasWarehouse) {
    filter.elements.warehouse_id.closest('label').hidden = true;
    form.elements.warehouse_id.closest('label').hidden = true;
    form.elements.warehouse_id.required=false;form.elements.warehouse_id.disabled=true;
  }
  const whName = id => {
    const w = whRows.find(x => String(x.warehouse_id) === String(id));
    return w ? `${depotNames[String(w.depot_id)] || w.depot_id} / ${w.warehouse_name}` : (id == null ? '未分仓房' : String(id));
  };

  function syncCreateWarehouses() {
    const list = whByDepot.get(String(form.elements.depot_id.value)) || [];
    fill(form.elements.warehouse_id, list, list.length ? '请选择仓房' : '该粮库暂无仓房');
  }
  function syncFilterWarehouses() {
    const depotId = String(filter.elements.depot_id.value);
    const list = depotId ? (whByDepot.get(depotId) || []) : warehouses;
    fill(filter.elements.warehouse_id, list, '全部仓房');
  }
  form.elements.depot_id.addEventListener('change', syncCreateWarehouses);
  filter.elements.depot_id.addEventListener('change', () => { syncFilterWarehouses(); state.page = 1; load(); });
  syncCreateWarehouses();
  syncFilterWarehouses();

  async function load() {
    try {
      const data = await api('/inventories?' + params({ ...readForm(filter), page: state.page, page_size: 20 }));
      const rows = data.items.map(r => ({
        ...r,
        depot_name: depotNames[String(r.depot_id)] || r.depot_id,
        warehouse_name: r.warehouse_id != null ? whName(r.warehouse_id) : '未分仓房',
        material_name: materials.find(([v]) => v === String(r.material_id))?.[1] || r.material_id
      }));
      const columns = [
        ['depot_name', '粮库'],
        ...(hasWarehouse ? [['warehouse_name', '仓房']] : []),
        ['material_name', '品种'], ['stock_quantity', '库存/吨'],
        ['available_quantity', '可用/吨'], ['storage_capacity', '已占库容/吨'],
        ['update_time', '更新时间'], ['remark', '备注']
      ];
      listBox.replaceChildren(table(columns, rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  await load();
}
