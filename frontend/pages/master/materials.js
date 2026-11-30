// 粮食品种管理：对应老师 PPT「基础资料管理」中的品种维护。
// 2号约束：PUT /materials/{id} 是全量替换，material_code/material_name 两个必填项必须都传；
// unit 只能填"吨"，编辑时表单字段也要全部提交，不能只传改动项。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail } from './common.js';

export async function render(root, ctx) {
  root.replaceChildren();
  const state = { page: 1 };

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('关键词', 'keyword', { attrs: { placeholder: '品种名称或编码' } }),
    field('粮食类别', 'grain_type', { attrs: { placeholder: '如 稻谷' } }),
    h('button', { type: 'submit', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  const idField = h('input', { type: 'hidden', name: 'material_id' });
  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    const v = readForm(form);
    const body = {
      material_code: v.material_code,
      material_name: v.material_name,
      grain_type: v.grain_type,
      grade: v.grade,
      unit: v.unit,
      moisture_standard: v.moisture_standard === '' ? undefined : Number(v.moisture_standard),
      remark: v.remark
    };
    try {
      if (v.material_id) await api('/materials/' + v.material_id, { method: 'PUT', body: JSON.stringify(body) });
      else await api('/materials', { method: 'POST', body: JSON.stringify(body) });
      form.reset(); idField.value = '';
      ctx.notice('保存成功'); await load();
    } catch (error) { fail(ctx, error); }
  } }, [
    h('legend', { text: '新增 / 编辑粮食品种' }), idField,
    field('品种编码 *', 'material_code', { attrs: { required: true, maxlength: 30 } }),
    field('品种名称 *', 'material_name', { attrs: { required: true, maxlength: 80 } }),
    field('粮食类别', 'grain_type', { attrs: { maxlength: 50 } }),
    field('等级', 'grade', { attrs: { maxlength: 30 } }),
    field('单位', 'unit', { tag: 'select', options: [['吨', '吨']] }),
    field('水分标准', 'moisture_standard', { attrs: { type: 'number', min: 0, max: 100, step: 'any' } }),
    field('备注', 'remark', { attrs: { maxlength: 200 } }),
    h('button', { type: 'submit', text: '保存' })
  ]);
  if (!ctx.can('master:write')) form.hidden = true;

  async function load() {
    try {
      const data = await api('/materials?' + params({ ...readForm(filter), page: state.page, page_size: 20 }));
      const rows = data.items.map(r => ({
        ...r,
        __op: h('span', { class: 'row-actions' },
          ctx.can('master:write') ? h('button', { type: 'button', text: '编辑', onclick: () => {
            for (const k of ['material_id', 'material_code', 'material_name', 'grain_type', 'grade', 'unit', 'moisture_standard', 'remark']) {
              const el = form.elements[k]; if (el) el.value = r[k] ?? '';
            }
            form.scrollIntoView({ behavior: 'smooth' });
          } }) : h('span', { text: '—' }),
          ctx.can('master:write') ? h('button', { type: 'button', text: '删除', onclick: async () => {
            if (!confirm(`确定删除品种「${r.material_name}」？`)) return;
            try { await api('/materials/' + r.material_id, { method: 'DELETE' }); ctx.notice('已删除'); await load(); }
            catch (error) { fail(ctx, error); }
          } }) : h('span')
        )
      }));
      listBox.replaceChildren(table([
        ['material_code', '编码'], ['material_name', '品种名称'], ['grain_type', '粮食类别'],
        ['grade', '等级'], ['unit', '单位'], ['moisture_standard', '水分标准'],
        ['remark', '备注'], ['__op', '操作']
      ], rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  await load();
}
