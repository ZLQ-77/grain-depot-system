// 仓房管理：企业→粮库→仓房→分品种库存 中的"仓房"层。
// 接口 /warehouses 由1号平台模块提供，读写都需要 MySQL 且完成多库多仓升级；
// demo 模式会返回 503（只读样例），属于正常现象，页面用 fail() 给出提示。
// 写权限 warehouse:write 只有系统管理员有。
// 注意：PUT /warehouses/{id} 不允许改所属粮库（后端会拒绝历史仓房迁移）， depot_id 只在新建时提交。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail, options } from './common.js';
const statuses = [['正常','正常'], ['维护中','维护中'], ['停止入库','停止入库（保留监测、盘存和出库）'], ['停用','停用（退出使用）']];

export async function render(root, ctx) {
  root.classList.add('warehouse-page');
  root.replaceChildren();
  const state = { page: 1 };

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('粮库', 'depot_id', { tag: 'select', options: [['', '全部']] }),
    field('关键词', 'keyword', { attrs: { placeholder: '仓房名称 / 编码' } }),
    field('状态', 'status', { tag: 'select', options: [['', '全部'], ...statuses] }),
    h('button', { type: 'submit', class: 'btn-primary', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  const idField = h('input', { type: 'hidden', name: 'warehouse_id' });
  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    const v = readForm(form);
    const body = {
      warehouse_code: v.warehouse_code,
      warehouse_name: v.warehouse_name,
      total_capacity: v.total_capacity,
      status: v.status,
      remark: v.remark
    };
    const submit = e.submitter; if (submit) submit.disabled = true;
    try {
      if (v.warehouse_id) {
        // 编辑：不传 depot_id，后端禁止历史仓房跨库迁移
        await api('/warehouses/' + v.warehouse_id, { method: 'PUT', body: JSON.stringify(body) });
      } else {
        // 新建：必须带所属粮库
        await api('/warehouses', { method: 'POST', body: JSON.stringify({ ...body, depot_id: v.depot_id }) });
      }
      form.reset(); idField.value = ''; form.elements.depot_id.disabled = false;
      ctx.notice('保存成功'); await load();
    } catch (error) { fail(ctx, error); } finally { if (submit) submit.disabled = false; }
  } }, [
    h('legend', { text: '新增 / 编辑仓房（编辑时不能改所属粮库，容量不能小于已有库存）' }), idField,
    field('所属粮库 *', 'depot_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('仓房编码 *', 'warehouse_code', { attrs: { required: true, maxlength: 30, placeholder: '如 WH-01' } }),
    field('仓房名称 *', 'warehouse_name', { attrs: { required: true, maxlength: 100 } }),
    field('总库容/吨 *', 'total_capacity', { attrs: { required: true, pattern: '[0-9]+([.][0-9]{1,2})?', title: '最多两位小数' } }),
    field('状态', 'status', { tag: 'select', options: statuses }),
    field('备注', 'remark', { attrs: { maxlength: 200 } }),
    h('button', { type: 'submit', class: 'btn-primary', text: '保存', disabled: ctx.mode === 'demo' }),
    h('button', { type: 'button', text: '取消编辑 / 新增', onclick: () => {
      form.reset(); idField.value = ''; form.elements.depot_id.disabled = false;
    } })
  ]);
  if (!ctx.can('warehouse:write')) form.hidden = true;

  let depots = [];
  try { depots = await options('/depots', 'depot_id', 'depot_name'); } catch (error) { fail(ctx, error); }
  const dn = Object.fromEntries(depots);
  const fill = (select, list, label) => select.replaceChildren(
    h('option', { value: '', text: label }), ...list.map(([v, t]) => h('option', { value: v, text: t })));
  fill(filter.elements.depot_id, depots, '全部粮库');
  fill(form.elements.depot_id, depots.slice(), '请选择粮库');

  async function load() {
    try {
      const data = await api('/warehouses?' + params({ ...readForm(filter), page: state.page, page_size: 20 }));
      const rows = data.items.map(r => ({
        ...r,
        monitoring: r.monitoring_state==='not_ready' ? `监测未就绪：${(r.monitoring_reasons||[]).join('、')}`
          : r.monitoring_state==='ready' ? '监测已就绪（不代表无告警）' : r.monitoring_state==='not_required' ? '已退出且无库存' : '未返回监测状态',
        status_display: r.status==='停用'&&Number(r.stock_quantity)>0 ? '历史停用，仍有库存（请核查）' : r.status,
        depot_name: dn[String(r.depot_id)] || r.depot_id,
        __op: h('span', { class: 'row-actions' },
          ctx.can('warehouse:write') ? h('button', { type: 'button', text: '编辑', onclick: () => {
            for (const k of ['warehouse_id', 'depot_id', 'warehouse_code', 'warehouse_name', 'total_capacity', 'status', 'remark']) {
              const el = form.elements[k]; if (el) el.value = r[k] ?? '';
            }
            form.elements.depot_id.disabled = true;  // 编辑时锁定粮库
            form.scrollIntoView({ behavior: 'smooth' });
          } }) : h('span', { text: '—' }),
          ctx.can('warehouse:write') ? h('button', { type: 'button', text: '删除', onclick: async () => {
            if (!confirm(`确定删除仓房「${r.warehouse_name}」？被库存/粮情/业务引用时无法删除。`)) return;
            try { await api('/warehouses/' + r.warehouse_id, { method: 'DELETE' }); ctx.notice('已删除'); await load(); }
            catch (error) { fail(ctx, error); }
          } }) : h('span')
        )
      }));
      listBox.replaceChildren(table([
        ['warehouse_code', '编码'], ['warehouse_name', '仓房名称'], ['depot_name', '所属粮库'],
        ['total_capacity', '总库容/吨'], ['stock_quantity', '现存/吨'], ['status_display', '仓房状态'], ['monitoring', '监测状态'], ['remark', '备注'],
        ['update_time', '更新时间'], ['__op', '操作']
      ], rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  await load();
}
