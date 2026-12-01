import { setToken } from '../../shared/api.js';
import { field, h, table } from '../master/common.js';
import { serverContract, supports } from './capabilities.js';
import { displayTime, pendingPanel } from './ui.js';

const backups = '/system/backups';
const operations = '/system/operations';
const backupIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const recordPath = (id, action) => `${backups}/${encodeURIComponent(id)}/${action}`;

export function backupCapabilities(ctx, contract) {
  const hasRead = ctx.can('backup:read') && supports(contract, 'get', backups, { permission: 'backup:read' });
  const active = hasRead && ctx.mode === 'mysql';
  return {
    read: hasRead,
    create: active && ctx.can('backup:create') && supports(contract, 'post', backups, { permission: 'backup:create' }),
    download: active && supports(contract, 'get', `${backups}/{backup_id}/download`, { permission: 'backup:read' }),
    restore: active && ctx.can('backup:restore') && supports(contract, 'post', `${backups}/{backup_id}/restore`, {
      permission: 'backup:restore', body: ['password', 'confirm_database']
    }),
    operations: active && supports(contract, 'get', operations, { permission: 'backup:read' })
  };
}

const size = bytes => !Number.isInteger(bytes) || bytes < 0 ? '—' : bytes < 1024 ? `${bytes} B`
  : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
const reasons = new Map([['manual', '手动'], ['before_restore', '还原前自动备份']]);
const events = new Map([['backup.created', '创建备份'], ['backup.restored', '完成还原'], ['backup.restore_failed', '还原失败']]);

export async function render(root, ctx) {
  if (!ctx.can('backup:read')) {
    pendingPanel(root, '备份还原', '当前账号没有查看备份的权限。', '请由系统管理员操作。');
    return;
  }
  const access = backupCapabilities(ctx, await serverContract(ctx));
  if (!access.read) {
    pendingPanel(root, '备份还原', '当前版本未开放备份接口。', '请使用已集成平台后端的版本。');
    return;
  }
  if (ctx.mode !== 'mysql') {
    pendingPanel(root, '备份还原', '当前是只读演示模式。', '备份、下载和还原需要已完成多库多仓升级的 MySQL 环境。');
    return;
  }

  const status = h('p', { role: 'status' });
  const records = h('div', { class: 'table-wrap', role: 'region', 'aria-label': '备份列表', tabindex: 0 });
  const audit = h('div', { class: 'table-wrap', role: 'region', 'aria-label': '操作记录', tabindex: 0 });
  const editor = h('div');
  const refresh = h('button', { type: 'button', text: '刷新列表', onclick: () => run(load) });
  const create = access.create ? h('button', { type: 'button', text: '创建备份', onclick: () => run(async () => {
    const record = await ctx.api(backups, { method: 'POST' });
    ctx.notice(`备份已创建：${record.backup_id}`, 'success');
    await load();
  }) }) : null;
  let busy = false;

  root.replaceChildren(h('p', { class: 'hint', text: '备份包含账号和业务数据，请妥善保管，不要公开分享或上传 GitHub。' }),
    h('div', { class: 'pager' }, refresh, create), editor, status, records,
    access.operations ? h('section', {}, h('h2', { text: '最近操作记录' }), audit) : null);

  function syncControls() {
    root.querySelectorAll('button, input').forEach(control => { control.disabled = busy; });
    root.setAttribute('aria-busy', String(busy));
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    syncControls();
    try { await action(); }
    catch (error) {
      if (error.status === 401) {
        setToken(null);
        window.location.assign('/');
      } else ctx.notice(error.message || '备份操作失败，请稍后重试。', 'error');
    } finally {
      busy = false;
      syncControls();
    }
  }

  async function load() {
    status.textContent = '正在读取备份列表…';
    let items;
    try { ({ items } = await ctx.api(backups)); }
    catch (error) {
      records.replaceChildren();
      audit.replaceChildren();
      editor.replaceChildren();
      status.textContent = '无法读取备份列表，请检查提示后刷新。';
      throw error;
    }
    const columns = [['backup_id', '备份编号'], ['database', '来源数据库'], ['created', '创建时间（北京时间）'],
      ['reasonText', '备份类型'], ['fileSize', '文件大小'], ['table_count', '表数'], ['row_count', '行数']];
    if (access.download || access.restore) columns.push(['actions', '操作']);
    records.replaceChildren(table(columns, items.map(record => {
      const valid = backupIdPattern.test(record.backup_id);
      return { ...record, created: displayTime(record.created_at), reasonText: reasons.get(record.reason) ?? record.reason,
        fileSize: size(record.bytes), actions: valid ? h('div', { class: 'row-actions' },
          access.download ? h('button', { type: 'button', text: '下载', onclick: () => run(() => download(record.backup_id)) }) : null,
          access.restore ? h('button', { type: 'button', text: '还原…', onclick: () => showRestore(record) }) : null) : null };
    })));
    status.textContent = items.length ? `共 ${items.length} 份备份。` : '暂无备份。';
    if (access.operations) {
      try {
        const history = await ctx.api(operations);
        audit.replaceChildren(table([['atText', '时间（北京时间）'], ['eventText', '操作'], ['actor', '操作人'],
          ['backup_id', '备份编号'], ['before_restore_id', '回退备份编号'], ['code', '错误码']], history.items.map(row => ({
          ...row, atText: displayTime(row.at), eventText: events.get(row.event) ?? row.event
        }))));
      } catch (error) {
        if (error.status === 401) throw error;
        audit.replaceChildren(h('p', { text: '操作记录暂不可用，可刷新重试。' }));
      }
    }
  }

  async function download(id) {
    const file = await ctx.api(recordPath(id, 'download'), { asBlob: true });
    if (!/^application\/json\b/i.test(file.type)) throw new Error('服务器没有返回有效的 JSON 备份文件。');
    const url = URL.createObjectURL(file);
    const link = h('a', { href: url, download: `grain-backup-${id}.json` });
    document.body.append(link);
    try { link.click(); }
    finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
  }

  function showRestore(record) {
    if (busy || !access.restore || !backupIdPattern.test(record.backup_id)) return;
    const database = field('输入当前系统连接的数据库名', 'confirm_database', {
      attrs: { required: true, maxlength: 64, autocomplete: 'off' }
    });
    const password = field('输入当前管理员的系统密码', 'password', {
      attrs: { type: 'password', required: true, maxlength: 256, autocomplete: 'current-password' }
    });
    const form = h('form', { class: 'edit-form', 'aria-label': '确认数据库还原' }, database, password,
      h('button', { type: 'submit', text: '确认覆盖并还原' }),
      h('button', { type: 'button', text: '取消', onclick: () => editor.replaceChildren() }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (busy) return;
      const passwordInput = form.elements.namedItem('password');
      const confirmation = String(form.elements.namedItem('confirm_database').value).trim();
      if (!confirmation) return;
      const secret = passwordInput.value;
      passwordInput.value = '';
      void run(async () => {
        let result;
        try {
          result = await ctx.api(recordPath(record.backup_id, 'restore'), {
            method: 'POST', body: { password: secret, confirm_database: confirmation }
          });
        } catch (error) {
          if (!error.status || error.status >= 500) {
            throw new Error('无法确认还原结果。请先查看操作记录或联系管理员，不要直接重复提交。');
          }
          throw error;
        }
        if (result.restored !== true) throw new Error('服务器未确认还原成功，请先检查操作记录，不要直接重试。');
        editor.replaceChildren();
        const message = `还原完成。回退备份编号：${result.before_restore_id}${result.audit_warning ? `\n${result.audit_warning}` : ''}`;
        if (result.relogin_required) {
          setToken(null);
          window.alert(`${message}\n请使用备份时有效的系统账号和密码重新登录。`);
          window.location.assign('/');
        } else {
          ctx.notice(message, 'success');
          await load();
        }
      });
    });
    editor.replaceChildren(h('section', { class: 'notice' }, h('h2', { text: '确认覆盖还原' }),
      h('p', { text: `所选备份：${record.backup_id}（来源：${record.database}）` }),
      h('p', { text: '将覆盖当前服务器连接的数据库，包括业务数据、账号及权限。系统先创建回退备份；成功后用备份时有效的账号和密码重新登录。请先在独立测试库验证。' }), form));
    form.elements.namedItem('confirm_database').focus();
  }

  await run(load);
}
