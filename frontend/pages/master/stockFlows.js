import {allRows,warehouseRows} from './common.js';
// 出入库登记与流水查询：老师 PPT 的必做核心。
// 后端规则：数量必须>0且两位小数；出库不得超过可用量；经办人取登录用户；
// request_id 相同且内容相同则回放原流水，不重复扣库；失败重试沿用同一个 request_id。
// 权限：stock-flow:create 只有 keeper 有——admin/dispatcher 看不到登记表单是正常的，仍能查流水。
// 流水里的 depot_id / material_id / operator_name 是后端 JOIN 出来的，直接用，不要再自己查。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail, options, fillOptions, toISO8601, nowLocal, newRequestId, fmtTime } from './common.js';

export async function render(root, ctx) {
  root.classList.add('stock-flow-page');
  root.replaceChildren();
  const state = { page: 1 };
  let submitting = false;

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('粮库', 'depot_id', { tag: 'select', options: [['', '全部']] }),
    field('品种', 'material_id', { tag: 'select', options: [['', '全部']] }),
    field('类型', 'flow_type', { tag: 'select', options: [['', '全部'], ['in', '入库'], ['out', '出库']] }),
    field('日期筛选依据', 'time_basis', { tag: 'select', options: [['effective', '库存生效时间'], ['business', '业务发生时间']] }),
    field('开始时间（北京时间）', 'start_time', { attrs: { type: 'datetime-local' } }),
    field('结束时间（北京时间，不含）', 'end_time', { attrs: { type: 'datetime-local' } }),
    h('button', { type: 'submit', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  // 隐藏字段：8-64 位 [A-Za-z0-9_-]，由前端生成。失败不换新号；只有成功后才换。
  const requestField = h('input', { type: 'hidden', name: 'request_id', value: newRequestId() });
  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    if(submitting) return;
    const v = readForm(form);
    const body = {
      inventory_id: v.inventory_id,
      flow_type: v.flow_type,
      quantity: v.quantity,
      operation_time: toISO8601(v.operation_time),
      request_id: v.request_id,
      remark: v.remark
    };
    const button = form.querySelector('button[type=submit]');
    submitting = true; button.disabled = true;
    try {
      const response = await api('/stock-flows', { method: 'POST', body: JSON.stringify(body), withResponse: true });
      const saved = response.data;
      ctx.notice(`${response.headers.get('Idempotency-Replayed') === 'true' ? '该笔记录已保存，本次没有重复办理' : '保存成功'}：${saved.flow_type === 'in' ? '入库' : '出库'} ${saved.quantity} 吨，库存 ${saved.before_stock} → ${saved.after_stock} 吨`);
      form.reset();
      requestField.value = newRequestId();  // 成功后换新号；失败重试仍用旧号
      form.elements.operation_time.value = nowLocal();
      form.elements.inventory_id.value = v.inventory_id;
      await refreshInventories();
      await load();
    } catch (error) { fail(ctx, error); } finally { submitting = false; button.disabled = false; }
  } }, [
    h('legend', { text: '出入库登记（经办人自动取当前登录用户）' }), requestField,
    field('库存组合 *', 'inventory_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('类型 *', 'flow_type', { tag: 'select', options: [['in', '入库'], ['out', '出库']], attrs: { required: true } }),
    field('数量/吨 *', 'quantity', { attrs: { required: true, pattern: '[0-9]+([.][0-9]{1,2})?', title: '正数，最多两位小数' } }),
    field('业务发生时间（北京时间） *', 'operation_time', { attrs: { required: true, type: 'datetime-local' } }),
    field('备注', 'remark', { attrs: { maxlength: 200 } }),
    h('button', { type: 'submit', text: '登记' })
  ]);
  if (!ctx.can('stock-flow:create')) form.hidden = true;
  form.elements.operation_time.value = nowLocal();

  let depots = [], materials = [];
  try {
    [depots, materials] = await Promise.all([
      options('/depots', 'depot_id', 'depot_name'),
      options('/materials', 'material_id', 'material_name')
    ]);
  } catch (error) { fail(ctx, error); }
  const dn = Object.fromEntries(depots), mn = Object.fromEntries(materials);
  let invWh = {}, hasWarehouse = false;
  fillOptions(filter.elements.depot_id, depots, '全部粮库');
  fillOptions(filter.elements.material_id, materials, '全部品种');

  async function refreshInventories() {
    try {
      const [inventories, warehouses] = await Promise.all([allRows('/inventories'), warehouseRows()]);
      const names = Object.fromEntries(warehouses.map(row => [String(row.warehouse_id), row.warehouse_name]));
      const warehouse = inventory => inventory.warehouse_id == null ? '未分仓房' : names[inventory.warehouse_id] || inventory.warehouse_id;
      invWh = Object.fromEntries(inventories.map(inventory => [String(inventory.inventory_id), warehouse(inventory)]));
      hasWarehouse = warehouses.length > 0 || inventories.some(inventory => inventory.warehouse_id != null);
      fillOptions(form.elements.inventory_id, inventories.map(inventory => [String(inventory.inventory_id),
        `${dn[inventory.depot_id] || inventory.depot_id} / ${warehouse(inventory)} / ${mn[inventory.material_id] || inventory.material_id}（库存 ${inventory.stock_quantity} 吨）`
      ]), '请选择库存组合');
    } catch (error) { fail(ctx, error); }
  }

  async function load() {
    try {
      const v = readForm(filter);
      const q = params({
        depot_id: v.depot_id, material_id: v.material_id, flow_type: v.flow_type,
        time_basis: v.time_basis,
        start_time: v.start_time ? toISO8601(v.start_time) : '',
        end_time: v.end_time ? toISO8601(v.end_time) : '',
        page: state.page, page_size: 20
      });
      const data = await api('/stock-flows?' + q);
      const rows = data.items.map(r => ({
        ...r,
        depot_name: dn[String(r.depot_id)] || r.depot_id,
        warehouse_name: invWh[String(r.inventory_id)] || '未分仓房',
        material_name: mn[String(r.material_id)] || r.material_id,
        operation_time_text: fmtTime(r.operation_time),
        effective_time_text: fmtTime(r.created_at),
        flow_type_text: r.flow_type === 'in' ? '入库' : '出库'
      }));
      // 后端 flowSelect 不返回仓库字段，用库存组合映射补出仓房列；老库无仓房则自动隐藏。
      const columns = [
        ['request_id', '请求号'], ['depot_name', '粮库'],
        ...(hasWarehouse ? [['warehouse_name', '仓房']] : []),
        ['material_name', '品种'], ['flow_type_text', '类型'], ['quantity', '数量/吨'],
        ['before_stock', '变更前'], ['after_stock', '变更后'],
        ['operator_name', '经办人'], ['operation_time_text', '业务发生时间'], ['effective_time_text', '库存生效时间（北京时间）'], ['remark', '备注']
      ];
      listBox.replaceChildren(table(columns, rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  await refreshInventories();
  await load();
}
