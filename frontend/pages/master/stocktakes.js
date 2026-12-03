// 盘存单：列表 / 新建制单 / 确认 / 作废。
// 2号规则：制单只快照账面数；账面数与差额全部由后端返回，前端不计算、不提交。
//   新建只需 inventory_id + actual_quantity(实盘数) + reason + request_id。
//   确认才真正调账（差额写流水）；作废只改草稿状态，不动库存。
// 权限：制单/作废=stocktake:create（粮库管理员），确认=stocktake:confirm（粮库管理员），
//   系统管理员与调度员只有 stocktake:read，看不到写按钮。
// request_id：前端生成，失败重试沿用同一个，成功后换新；重放读 Idempotency-Replayed 响应头。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail, options, allRows, warehouseRows, fillOptions, documentActions, newRequestId, fmtTime } from './common.js';

const STATUS = {
  draft: '草稿', confirmed: '已确认', cancelled: '已作废'
};
const badge = status => h('span', { class: 'status-badge status-' + status, text: STATUS[status] || status || '—' });

export async function render(root, ctx) {
  root.classList.add('stocktake-page');
  root.replaceChildren();
  const state = { page: 1 };
  const actionButton = documentActions(ctx);

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('粮库', 'depot_id', { tag: 'select', options: [['', '全部']] }),
    field('状态', 'status', { tag: 'select', options: [['', '全部'], ['draft', '草稿'], ['confirmed', '已确认'], ['cancelled', '已作废']] }),
    field('关键词', 'keyword', { attrs: { placeholder: '单号 / 原因' } }),
    h('button', { type: 'submit', class: 'btn-primary', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  const requestField = h('input', { type: 'hidden', name: 'request_id', value: newRequestId() });
  let submitting = false;
  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    if (submitting) return;
    const v = readForm(form);
    const body = {
      inventory_id: v.inventory_id,
      actual_quantity: v.actual_quantity,
      reason: v.reason,
      request_id: v.request_id
    };
    const button = form.querySelector('button[type=submit]');
    submitting = true; button.disabled = true;
    try {
      const response = await api('/stocktakes', { method: 'POST', body, withResponse: true });
      const saved = response.data;
      const replayed = response.headers.get('Idempotency-Replayed') === 'true';
      ctx.notice(
        `${replayed ? '该盘存单已保存，本次未重复制单' : '制单成功'}：账面 ${saved.book_quantity} 吨，实盘 ${saved.actual_quantity} 吨，差额 ${saved.difference_quantity} 吨（账面与差额由系统计算，确认后才调账）`
      );
      form.reset();
      requestField.value = newRequestId();  // 成功后换新号；失败重试仍用旧号
      await load();
    } catch (error) { fail(ctx, error); } finally { submitting = false; button.disabled = false; }
  } }, [
    h('legend', { text: '新建盘存单（只填实盘数与原因，账面数/差额由系统计算）' }), requestField,
    field('库存记录 *', 'inventory_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('实盘数/吨 *', 'actual_quantity', { attrs: { required: true, pattern: '[0-9]+([.][0-9]{1,2})?', title: '非负数，最多两位小数' } }),
    field('盘存原因', 'reason', { attrs: { maxlength: 200, placeholder: '如：月度例行盘存' } }),
    h('button', { type: 'submit', class: 'btn-primary', text: '制单' })
  ]);
  if (!ctx.can('stocktake:create')) form.hidden = true;

  // 下拉选项：粮库/品种/库存。库存标签带粮库+仓房+品种，避免选错。
  let depots = [], materials = [], warehouses = [];
  try {
    [depots, materials, warehouses] = await Promise.all([
      options('/depots', 'depot_id', 'depot_name'),
      options('/materials', 'material_id', 'material_name'),
      warehouseRows().then(rows => rows.map(row => [String(row.warehouse_id), row.warehouse_name]))
    ]);
  } catch (error) { fail(ctx, error); }
  const dn = Object.fromEntries(depots), mn = Object.fromEntries(materials), wn = Object.fromEntries(warehouses);
  fillOptions(filter.elements.depot_id, depots, '全部粮库');

  async function refreshInventories() {
    if (form.hidden) return;
    try {
      const inventories = await allRows('/inventories');
      fillOptions(form.elements.inventory_id, inventories.map(inventory => [String(inventory.inventory_id),
        `${dn[inventory.depot_id] || inventory.depot_id} / ${wn[inventory.warehouse_id] || inventory.warehouse_id || '未分仓房'} / ${mn[inventory.material_id] || inventory.material_id}（账面 ${inventory.stock_quantity ?? 0} 吨）`
      ]), '请选择库存记录');
    } catch (error) { fail(ctx, error); }
  }

  async function load() {
    try {
      const v = readForm(filter);
      const q = params({
        depot_id: v.depot_id, status: v.status, keyword: v.keyword,
        page: state.page, page_size: 20
      });
      const data = await api('/stocktakes?' + q);
      const rows = data.items.map(r => ({
        ...r,
        status_text: badge(r.status),
        created_at_text: fmtTime(r.created_at),
        confirmed_at_text: fmtTime(r.confirmed_at),
        difference_text: Number(r.difference_quantity) > 0
          ? `+${r.difference_quantity}` : String(r.difference_quantity ?? 0),
        __op: h('span', { class: 'row-actions' },
          r.status === 'draft' && ctx.can('stocktake:confirm')
            ? actionButton(r.stocktake_id, 'confirm', '确认', async () => {
                if (!confirm(`确认盘存单 ${r.stocktake_id}？确认后按差额调整库存，不可撤销。`)) return;
                try {
                  const res = await api('/stocktakes/' + r.stocktake_id + '/confirm', { method: 'POST' });
                  ctx.notice(`已确认：${res.flow_id ? '差额已写入出入库流水' : '账实相符，无需调整'}`);
                  await Promise.all([load(), refreshInventories()]);
                } catch (error) { fail(ctx, error); }
              }, 'btn-primary') : h('span'),
          r.status === 'draft' && ctx.can('stocktake:create')
            ? actionButton(r.stocktake_id, 'cancel', '作废', async () => {
                const reason = prompt('作废原因（可留空）：');
                if (reason === null) return;
                try {
                  await api('/stocktakes/' + r.stocktake_id + '/cancel', { method: 'POST', body: { reason } });
                  ctx.notice('已作废，库存未变动'); await load();
                } catch (error) { fail(ctx, error); }
              }) : h('span')
        )
      }));
      listBox.replaceChildren(table([
        ['stocktake_id', '单号'], ['depot_name', '粮库'], ['warehouse_name', '仓房'],
        ['material_name', '品种'], ['book_quantity', '账面数'], ['actual_quantity', '实盘数'],
        ['difference_text', '差额'], ['status_text', '状态'], ['reason', '原因'],
        ['created_by_name', '制单人'], ['created_at_text', '制单时间（北京时间）'], ['confirmed_at_text', '确认时间（北京时间）'], ['__op', '操作']
      ], rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  await Promise.all([load(), refreshInventories()]);
}
