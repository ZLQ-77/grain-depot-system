// 粮库管理：对应老师 PPT「基础资料管理」中的粮库维护（报告里的"仓房"映射为 depot）。
// 写权限 master:write 只有系统管理员有；keeper/dispatcher 只能查询。
// 注意 PUT /depots/{id} 是全量替换：6 个必填项必须全部传，不能只传改动的字段。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail, options } from './common.js';

export async function render(root, ctx) {
  root.replaceChildren();
  const state = { page: 1 };

  // 查询条件：area_code 后端约定是 6 位数字，不能传前缀
  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('关键词', 'keyword', { attrs: { placeholder: '名称或编码' } }),
    field('地区编码（6位）', 'area_code', { attrs: { pattern: '[0-9]{6}', placeholder: '如 420100' } }),
    field('运行状态', 'status', { tag: 'select', options: [['', '全部'], ['正常', '正常'], ['维护中', '维护中'], ['停用', '停用']] }),
    h('button', { type: 'submit', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  // 新增/编辑共用一个表单；隐藏字段有值就是编辑
  const idField = h('input', { type: 'hidden', name: 'depot_id' });
  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    const v = readForm(form);
    const body = {
      // 全量替换：depot_code/depot_name/area_code/longitude/latitude/total_capacity
      // 这 6 个必填项编辑时也必须全传，下面的表单都有对应字段，不能只提交改动项。
      depot_code: v.depot_code,
      depot_name: v.depot_name,
      depot_type: v.depot_type,
      area_code: v.area_code,
      address: v.address,
      longitude: v.longitude === '' ? undefined : Number(v.longitude),
      latitude: v.latitude === '' ? undefined : Number(v.latitude),
      total_capacity: v.total_capacity,
      status: v.status
    };
    try {
      if (v.depot_id) await api('/depots/' + v.depot_id, { method: 'PUT', body: JSON.stringify(body) });
      else await api('/depots', { method: 'POST', body: JSON.stringify(body) });
      form.reset();
      idField.value = '';
      ctx.notice('保存成功');
      await load();
    } catch (error) { fail(ctx, error); }
  } }, [
    h('legend', { text: '新增 / 编辑粮库' }), idField,
    field('粮库编码 *', 'depot_code', { attrs: { required: true, maxlength: 30 } }),
    field('粮库名称 *', 'depot_name', { attrs: { required: true, maxlength: 100 } }),
    field('类型', 'depot_type', { attrs: { maxlength: 30 } }),
    field('地区编码 *（6位）', 'area_code', { attrs: { required: true, pattern: '[0-9]{6}', title: '必须是6位数字' } }),
    field('详细地址', 'address', { attrs: { maxlength: 200 } }),
    field('经度 *', 'longitude', { attrs: { required: true, type: 'number', step: 'any', min: -180, max: 180 } }),
    field('纬度 *', 'latitude', { attrs: { required: true, type: 'number', step: 'any', min: -90, max: 90 } }),
    field('总库容/吨 *', 'total_capacity', { attrs: { required: true, pattern: '[0-9]+([.][0-9]{1,2})?', title: '最多两位小数' } }),
    field('状态', 'status', { tag: 'select', options: [['正常', '正常'], ['维护中', '维护中'], ['停用', '停用']] }),
    h('button', { type: 'submit', text: '保存' })
  ]);
  if (!ctx.can('master:write')) form.hidden = true;

  async function load() {
    try {
      const q = params({ ...readForm(filter), page: state.page, page_size: 20 });
      const data = await api('/depots?' + q);
      const rows = data.items.map(r => ({
        ...r,
        __op: h('span', { class: 'row-actions' },
          ctx.can('master:write') ? h('button', { type: 'button', text: '编辑', onclick: () => {
            for (const k of ['depot_id', 'depot_code', 'depot_name', 'depot_type', 'area_code', 'address', 'longitude', 'latitude', 'total_capacity', 'status']) {
              const el = form.elements[k];
              if (el) el.value = r[k] ?? '';
            }
            form.scrollIntoView({ behavior: 'smooth' });
          } }) : h('span', { text: '—' }),
          ctx.can('master:write') ? h('button', { type: 'button', text: '删除', onclick: async () => {
            if (!confirm(`确定删除粮库「${r.depot_name}」？`)) return;
            try { await api('/depots/' + r.depot_id, { method: 'DELETE' }); ctx.notice('已删除'); await load(); }
            catch (error) { fail(ctx, error); }
          } }) : h('span')
        )
      }));
      listBox.replaceChildren(table([
        ['depot_code', '编码'], ['depot_name', '粮库名称'], ['depot_type', '类型'],
        ['area_code', '地区编码'], ['address', '地址'], ['total_capacity', '总库容/吨'],
        ['status', '状态'], ['update_time', '更新时间'], ['__op', '操作']
      ], rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  // 顺手给出品种下拉的数据来源提示（后面出入库页面要用）
  try { await options('/depots', 'depot_id', 'depot_name'); } catch (_) {}
  await load();
}
