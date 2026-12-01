// 库存管理：查询当前库存 + 管理员创建零余额库存组合。
// 重点：/inventories 没有 PUT/DELETE，绝对不做"直接改库存数量"的输入框，库存只能由出入库流水改变。
// storage_capacity 是后端算出的已占用库容（等于当前库存量），不是分配上限，不给输入框；上限是粮库的 total_capacity。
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
    field('品种', 'material_id', { tag: 'select', options: [['', '全部']] }),
    h('button', { type: 'submit', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    const v = readForm(form);
    try {
      // 只传 depot_id / material_id / remark，数量从 0 开始
      await api('/inventories', { method: 'POST', body: JSON.stringify({
        depot_id: v.depot_id, material_id: v.material_id, remark: v.remark
      }) });
      form.reset(); ctx.notice('已创建零余额库存组合，请通过出入库登记调整数量'); await load();
    } catch (error) { fail(ctx, error); }
  } }, [
    h('legend', { text: '新增库存组合（数量初始为 0，不能手填）' }),
    field('粮库 *', 'depot_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('品种 *', 'material_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('备注', 'remark', { attrs: { maxlength: 200 } }),
    h('button', { type: 'submit', text: '创建' })
  ]);
  if (!ctx.can('inventory:initialize')) form.hidden = true;

  // 下拉选项依赖粮库、品种列表：这就是"需要别的成员数据"的地方
  let depots = [], materials = [];
  try {
    [depots, materials] = await Promise.all([
      options('/depots', 'depot_id', 'depot_name'),
      options('/materials', 'material_id', 'material_name')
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

  const names = {
    depots: Object.fromEntries(depots),
    materials: Object.fromEntries(materials)
  };

  async function load() {
    try {
      const data = await api('/inventories?' + params({ ...readForm(filter), page: state.page, page_size: 20 }));
      const rows = data.items.map(r => ({
        ...r,
        depot_name: names.depots[String(r.depot_id)] || r.depot_id,
        material_name: names.materials[String(r.material_id)] || r.material_id
      }));
      listBox.replaceChildren(table([
        ['depot_name', '粮库'], ['material_name', '品种'], ['stock_quantity', '库存/吨'],
        ['available_quantity', '可用/吨'], ['storage_capacity', '已占库容/吨'],
        ['update_time', '更新时间'], ['remark', '备注']
      ], rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(h('p', { class: 'hint', text: '提示：库存数量只能通过「出入库登记」改变，创建组合时固定为 0。' }), filter, form, listBox, pagerBox);
  await load();
}
