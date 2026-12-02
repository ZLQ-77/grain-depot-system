import {registrationReview} from './registrationReview.js';
// 用户管理（页面）：仅系统管理员可见（菜单由 permissions 控制，后端还会再校验一次）。
// /api/users 已接入MySQL；演示模式仅可查询，写入返回503。
// 停用用 PUT status='停用'，系统没有物理删除接口。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail,options } from './common.js';

const permissionNames={'data:read':'资料查询','gis:read':'地图查询','stock-flow:read':'流水查询','threshold:read':'预警查询','monitoring:read':'粮情查询','alarm:read':'告警查询','report:read':'报表查询','report:export':'报表导出','user:read':'用户查询','user:write':'账号管理','master:write':'资料维护','inventory:initialize':'库存建档','threshold:write':'阈值设置','logistics:write':'车辆路线管理','stock-flow:create':'出入库登记','collection:create':'粮情采集','warehouse:write':'仓房管理','backup:read':'备份查询','backup:create':'创建备份','backup:restore':'数据还原','stocktake:read':'盘存查询','stocktake:create':'盘存登记','stocktake:confirm':'盘存确认','transfer:read':'调拨查询','transfer:create':'创建调拨','transfer:dispatch':'调拨发运','transfer:receive':'调拨签收'};

export async function render(root, ctx) {
  root.classList.add('users-page');
  root.replaceChildren();
  const state = { page: 1 };
  const depots=await options('/depots','depot_id','depot_name');
  const depotName=Object.fromEntries(depots);

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('关键词', 'keyword', { attrs: { placeholder: '用户名/姓名' } }),
    field('角色', 'role', { tag: 'select', options: [['', '全部'], ['系统管理员', '系统管理员'], ['粮库管理员', '粮库管理员'], ['调度员', '调度员']] }),
    field('状态', 'status', { tag: 'select', options: [['', '全部'], ['正常', '正常'], ['停用', '停用'], ['待审核','待审核']] }),
    h('button', { type: 'submit', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');

  const idField = h('input', { type: 'hidden', name: 'user_id' });
  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    const v = readForm(form);
    const body = {
      username: v.username, password: v.password, real_name: v.real_name,
      role: v.role, phone: v.phone, status: v.status
    };
    // 编辑时密码留空就不传，避免把空密码提交上去触发 400
    if (v.user_id && !v.password) delete body.password;
    if (!v.user_id && !v.password) { ctx.notice('新增用户必须填密码', 'error'); return; }
    if (v.user_id) delete body.username;
    const submit=e.submitter; if(submit) submit.disabled=true;
    try {
      if (v.user_id) await api('/users/' + v.user_id, { method: 'PUT', body: JSON.stringify(body) });
      else await api('/users', { method: 'POST', body: JSON.stringify(body) });
      form.reset(); idField.value = ''; form.elements.username.disabled = false;
      ctx.notice('保存成功'); await load();
    } catch (error) { fail(ctx, error); } finally { if(submit) submit.disabled=false; }
  } }, [
    h('legend', { text: '新增 / 编辑用户（停用请改状态，不提供删除）' }), idField,
    field('用户名 *', 'username', { attrs: { required: true, pattern: '(?:[A-Za-z0-9_]|-){3,50}' } }),
    field('密码（新增必填，编辑可留空）', 'password', { attrs: { type: 'password', minlength: 8, maxlength: 128 } }),
    field('姓名', 'real_name', { attrs: { maxlength: 50 } }),
    field('角色 *', 'role', { tag: 'select', options: [['调度员', '调度员'], ['粮库管理员', '粮库管理员'], ['系统管理员', '系统管理员']], attrs: { required: true } }),
    field('电话', 'phone', { attrs: { maxlength: 30 } }),
    field('状态', 'status', { tag: 'select', options: [['正常', '正常'], ['停用', '停用'], ['待审核','待审核']] }),
    h('button', { type: 'submit', text: '保存', disabled:ctx.mode==='demo' }),
    h('button', { type:'button', text:'取消编辑 / 新增', onclick:()=>{form.reset();idField.value='';form.elements.username.disabled=false;} })
  ]);

  async function load() {
    try {
      const data = await api('/users?' + params({ ...readForm(filter), page: state.page, page_size: 20 }));
      const rows = data.items.map(r => ({
        ...r,
        requested_text:r.registration?(r.registration.requested_role+(r.registration.requested_depot_name?' / '+r.registration.requested_depot_name:'')):'管理员建档／历史账号',
        review_text:r.registration?({pending:'待审核',approved:'已批准',rejected:'已驳回'}[r.registration.review_status]||'—')+(r.registration.reviewer_name?' / '+r.registration.reviewer_name:'')+(r.registration.reviewed_at?' / '+r.registration.reviewed_at:'')+(r.registration.review_note?'：'+r.registration.review_note:''):'—',
        depot_text:r.role==='粮库管理员'?(depotName[String(r.depot_id)]||'待分配'):r.role==='调度员'?(r.dispatch_enabled?'已开通调拨':'只读，未开通调拨'):'全库管理',
        permissions_text: h('div',{class:'permission-tags'},(r.permissions || []).filter(p=>permissionNames[p]).map(p=>h('span',{},permissionNames[p]))),
        __op: h('span', { class: 'row-actions' },
          registrationReview(r,depots,ctx,load),
          ...(r.role==='粮库管理员'?[h('select',{'aria-label':'分配 '+r.username+' 所属粮库',onchange:async event=>{const id=event.target.value;if(!id)return;try{await api('/users/'+r.user_id+'/depot-access',{method:'PUT',body:{depot_id:id}});ctx.notice('所属粮库已更新');await load();}catch(error){fail(ctx,error);}}},h('option',{value:'',text:'分配所属粮库'}),...depots.map(([value,text])=>h('option',{value,text})))]:[]),
          ...(r.role==='调度员'?[h('button',{type:'button',disabled:ctx.mode==='demo',text:r.dispatch_enabled?'收回调拨权限':'开通调拨权限',onclick:async()=>{try{await api('/users/'+r.user_id+'/dispatch-access',{method:'PUT',body:{enabled:!r.dispatch_enabled}});await load();}catch(error){fail(ctx,error);}}})]:[]),
          h('button', { type: 'button', text: '编辑', onclick: () => {
            for (const k of ['user_id', 'username', 'real_name', 'role', 'phone', 'status']) {
              const el = form.elements[k]; if (el) el.value = r[k] ?? '';
            }
            form.elements.password.value = '';
            form.elements.username.disabled = true;
            form.scrollIntoView({ behavior: 'smooth' });
          } }),
          h('button', { type: 'button', text: r.status === '正常' ? '停用' : r.status==='待审核'?'审核通过':'启用', disabled:ctx.mode==='demo' || (r.status==='待审核'&&r.registration?.review_status==='pending') || String(r.user_id)===String(ctx.user.user_id), onclick: async () => {
            const next = r.status === '正常' ? '停用' : '正常';
            if (!confirm(`确定把「${r.username}」改为${next}？`)) return;
            try { await api('/users/' + r.user_id, { method: 'PUT', body: JSON.stringify({ status: next }) }); ctx.notice('状态已更新'); await load(); }
            catch (error) { fail(ctx, error); }
          } })
        )
      }));
      listBox.replaceChildren(table([
        ['user_id', '编号'], ['username', '用户名'], ['real_name', '姓名'], ['role', '角色'],
        ['requested_text','申请岗位／粮库'], ['review_text','申请审核'], ['depot_text','实际岗位范围'], ['permissions_text', '权限'], ['status', '状态'], ['__op', '操作']
      ], rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  root.append(filter, form, listBox, pagerBox);
  await load();
}
