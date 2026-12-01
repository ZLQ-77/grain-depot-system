import { h } from '../master/common.js';
import { serverContract, supplemental, supports } from './capabilities.js';
import { canWrite, displayTime, listView, pendingPanel, text, writeForm } from './ui.js';

const readPermission = 'backup:read';
const createPermission = 'backup:create';
const restorePermission = 'backup:restore';

export async function render(root, ctx) {
  if (!ctx.can('user:read')) {
    root.replaceChildren(h('p', { role: 'status', text: '当前账号不能查看备份还原页面。' }));
    return;
  }
  const { backups, restore } = supplemental;
  const contract = await serverContract(ctx);
  if (!supports(contract, 'get', backups, { query: ['page', 'page_size'], permission: readPermission })) {
    pendingPanel(root, '备份还原', '待联调：当前版本未开放网页备份及还原接口。', '请勿上传或分享现有备份文件。');
    return;
  }
  if (!ctx.can(readPermission)) {
    pendingPanel(root, '备份还原', '当前账号没有查看备份的权限。', '请由项目管理员操作。');
    return;
  }
  const allowCreate = canWrite(ctx, createPermission) && supports(contract, 'post', backups, { body: ['description'], permission: createPermission });
  const allowRestore = canWrite(ctx, restorePermission) && supports(contract, 'post', restore,
    { body: ['target', 'confirmation'], fixed: { target: 'isolated_test' }, permission: restorePermission });
  const selection = h('div');
  const columns = [['backup_name', '备份名称'], ['created', '创建时间'], ['status', '状态'], ['description', '备注']];
  const list = listView(root, ctx, {
    path: backups, description: '查看备份任务。还原验证只允许使用隔离测试库，不从网页覆盖正式数据。',
    filters: [], columns: allowRestore ? [...columns, ['actions', '操作']] : columns,
    row: record => ({ ...record, created: displayTime(record.created_at), actions: allowRestore && record.status === 'ready' && record.backup_id != null
      ? h('button', { type: 'button', text: '选择还原验证', onclick: () => showRestore(record) }) : null })
  });
  function showRestore(record) {
    if (selection.querySelector('fieldset:disabled')) return;
    const name = String(record.backup_name ?? record.backup_id);
    const form = writeForm(ctx, {
      title: '提交隔离还原验证', fields: [text('confirmation', '输入所选备份的名称以确认', 150, true)],
      validate: body => { if (body.confirmation !== name) throw new Error('备份名称不一致，未提交还原请求'); },
      submit: body => ctx.api(restore.replace('{backup_id}', encodeURIComponent(record.backup_id)), {
        method: 'POST', body: { ...body, target: 'isolated_test' }
      }),
      onSuccess: async result => {
        selection.replaceChildren();
        ctx.notice(`已提交隔离还原验证请求${result?.job_id ? `（任务 ${result.job_id}）` : ''}，不代表已还原。`, 'success');
        await list.load();
      }
    });
    selection.replaceChildren(h('p', { text: `所选备份：${name}` }), form.node,
      h('button', { type: 'button', text: '取消还原验证', onclick: () => { if (!form.pending()) selection.replaceChildren(); } }));
    form.form.elements.namedItem('confirmation').focus();
  }
  if (allowCreate) {
    const form = writeForm(ctx, {
      title: '创建备份', fields: [text('description', '备份备注', 200)],
      submit: body => ctx.api(backups, { method: 'POST', body }),
      onSuccess: async result => {
        form.fill();
        ctx.notice(`已提交备份请求${result?.job_id ? `（任务 ${result.job_id}）` : ''}。请在列表查看状态。`, 'success');
        await list.load(1);
      }
    });
    list.editor.append(form.node);
  }
  list.editor.append(selection);
  await list.load();
}
