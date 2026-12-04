// 业务页面共用的前端工具：DOM 构造、表格、分页、表单与错误处理。
import { api, setToken } from '../../shared/api.js';

// 轻量 DOM 构造器：h(tag, attrs, ...children)
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    // 忽略空子节点，避免条件渲染时把 "null" 显示成文字。
    if (child === null || child === undefined || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

// 表单项：label + input/select。options 传入 [[value, label], ...] 时渲染 select。
export function field(label, name, opts = {}) {
  const attrs = { name, ...(opts.attrs || {}) };
  const tag = opts.tag || 'input';
  const labelText = String(label || '').replace(/\s*\*\s*$/, '').trim();
  // 文本输入框自动补占位提示。
  if (tag === 'input' && attrs.type !== 'datetime-local' && !attrs.placeholder && labelText) {
    attrs.placeholder = '请输入' + labelText;
  }
  const control = h(tag, attrs);
  for (const [value, text] of opts.options || []) {
    control.append(h('option', { value, text }));
  }
  if (attrs.type === 'datetime-local') {
    const sync = () => { control.dataset.empty = String(!control.value); if(control.value) delete control.dataset.editing; };
    sync();
    control.addEventListener('input', sync);
    control.addEventListener('change', sync);
    control.addEventListener('blur', () => {delete control.dataset.editing;sync();});
    control.addEventListener('click', () => {try {control.showPicker?.();} catch (_) {}});
    control.addEventListener('keydown', event => {
      if(event.key === 'Enter' && control.showPicker) {event.preventDefault();try {control.showPicker();} catch (_) {}}
      else if (/^[0-9]$/.test(event.key)) control.dataset.editing='true';
    });
    queueMicrotask(() => {
      sync();
      control.form?.addEventListener('reset', () => queueMicrotask(sync));
    });
    // 占位文字去掉括号内的补充说明，避免过长压到日历图标；label 保留完整含义。
    const placeholderText = '请选择' + labelText.replace(/（[^）]*）/g, '').trim();
    return h('label', {text:label}, h('span',{class:'date-control'},control,h('span',{class:'date-placeholder','aria-hidden':'true'},placeholderText)));
  }
  return h('label', { text: label }, control);
}

export function readForm(form) {
  return Object.fromEntries(new FormData(form));
}

// 拼查询串：空值自动丢弃，避免把 page= 这种空参数发给后端触发 400
export function params(obj) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v !== '' && v !== null && v !== undefined) p.set(k, v);
  }
  return p.toString();
}

// 状态列胶囊配色：先判否定词，避免"不可用"被"可用"抢先匹配。
function statusClass(text) {
  if (/无效|异常|告警|报警|超阈|故障|严重/.test(text)) return 'status-alarm';
  if (/过期|延迟|在途|运输中|处理中|待处理|预警|偏高|偏低|维护中/.test(text)) return 'status-in_transit';
  if (/不可用|草稿|已作废|已取消|停用|离线/.test(text)) return 'status-draft';
  if (/有效|正常|已确认|已收货|已恢复|可用|已更新|在线|空闲|已通过/.test(text)) return 'status-confirmed';
  return 'status-draft';
}

// columns: [['depot_name','粮库名称'], ...]；rows 里可以放 DOM 节点作为单元格
export function table(columns, rows) {
  const t = h('table');
  const thead = h('thead');
  const tr = h('tr');
  for (const [, label] of columns) tr.append(h('th', { text: label }));
  thead.append(tr);
  t.append(thead);
  const tbody = h('tbody');
  if (!rows.length) {
    tbody.append(h('tr', {}, h('td', { colspan: columns.length, text: '暂无数据' })));
  }
  for (const row of rows) {
    const line = h('tr');
    if (row.is_low === true) line.className = 'low';
    for (const [key, label] of columns) {
      const value = row[key];
      if (value && value.nodeType) { line.append(h('td', {}, value)); continue; }
      const text = value ?? '—';
      // 状态列用胶囊徽章，温度/湿度等测值加粗突出。
      const isStatus = /(状态|有效性)$/.test(String(label)) && typeof text === 'string' && text !== '—';
      const isMeasure = /^(温度|湿度)/.test(String(label));
      line.append(h('td', { class: isMeasure ? 'num-measure' : '' },
        isStatus ? h('span', { class: 'status-badge ' + statusClass(text), text }) : text));
    }
    tbody.append(line);
  }
  t.append(tbody);
  return t;
}

export function pager(data, onPage) {
  const box = h('div', { class: 'pager' });
  const page = data.page ?? 1;
  const size = data.page_size ?? 20;
  const pages = Math.max(1, Math.ceil((data.total ?? 0) / size));
  box.append(h('span', { text: `共 ${data.total ?? 0} 条 · 第 ${page}/${pages} 页` }));
  // 翻页箭头始终显示，到边界时禁用。
  box.append(h('button', {
    type: 'button', class: 'pager-arrow', title: '上一页', 'aria-label': '上一页',
    text: '‹', disabled: page <= 1, onclick: () => onPage(page - 1)
  }));
  box.append(h('button', {
    type: 'button', class: 'pager-arrow', title: '下一页', 'aria-label': '下一页',
    text: '›', disabled: page >= pages, onclick: () => onPage(page + 1)
  }));
  return box;
}

// 业务表单的 datetime-local 按北京时间录入。
export function toISO8601(localValue) {
  if (!localValue) return '';
  return `${localValue}${localValue.length === 16 ? ':00' : ''}+08:00`;
}

export function nowLocal() {
  const d = new Date(Date.now() + 8 * 3600000);
  return d.toISOString().slice(0, 16);
}

// 幂等请求号（8-64 位）：失败重试沿用同一个，提交成功后再换新。
export function newRequestId() {
  return `flow-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// 时间展示：后端返回带时区的 ISO8601（如 ...Z），转成北京时间字符串再显示
export function fmtTime(value) {
  if (!value) return '—';
  const stamp = typeof value === 'string' && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d)?$/.test(value)
    ? toISO8601(value.replace(' ', 'T')) : value;
  const d = new Date(stamp);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23' });
}

// 流水业务类型：盘盈盘亏、内部调拨都不是真实采购/销售出入库，
// 按后端带出的 t_business_flow_ref 关联区分显示；无关联时退回出入库。
const FLOW_TYPE_LABEL = {
  adjust_in: '盘盈调整', adjust_out: '盘亏调整',
  transfer_in: '调拨入库', transfer_out: '调拨出库',
  external_in: '入库', external_out: '出库'
};
export function flowTypeLabel(row) {
  const type = row && row.business_type;
  let key;
  if (type === 'stocktake') key = row.flow_type === 'in' ? 'adjust_in' : 'adjust_out';
  else if (type === 'transfer') key = (row.business_phase === 'receipt' || row.flow_type === 'in') ? 'transfer_in' : 'transfer_out';
  else key = row.flow_type === 'in' ? 'external_in' : 'external_out';
  return FLOW_TYPE_LABEL[key] || (row && row.flow_type === 'in' ? '入库' : '出库');
}

// 统一错误提示：把状态码翻译成可展示的中文。
export function fail(ctx, error) {
  if (error.status === 409) {
    // 409 的 message 已经是可直接展示的中文（库存不足/编码重复/超库容/重复请求）
    ctx.notice(error.message || '业务冲突，请检查输入', 'error');
    return;
  }
  const map = {
    400: '提交内容有错，请检查必填项和格式（详见后端 data.fields）',
    401: '登录已过期，请重新登录',
    403: '当前角色无权执行此操作，请切换账号',
    404: '关联数据不存在（粮库/品种/库存编号可能不对）',
    422: '导出结果超过上限',
    501: '后端接口尚未实现，请联系对应成员',
    503: error.details?.reason === 'DEMO_READ_ONLY' ? '演示模式只读，请切换到 MySQL 模式后再试' : '服务暂不可用，请检查后端或稍后重试'
  };
  const labels={depot_code:'粮库编码',depot_name:'粮库名称',material_code:'品种编码',material_name:'品种名称',area_code:'地区编码',longitude:'经度',latitude:'纬度',total_capacity:'总库容',quantity:'数量',operation_time:'业务时间',min_quantity:'最低库存',username:'用户名',password:'密码'};
  const details=error.details?.fields;
  const detailText=details ? Object.entries(details).map(([key,value])=>(labels[key]||key)+'：'+value).join('；') : '';
  ctx.notice(detailText || map[error.status] || error.message || '请求失败', 'error');
  if (error.status === 401) {
    setToken(null);
    location.reload();
  }
}

// 拉取下拉选项：返回 [[value, label], ...]
export async function allRows(path){
 const rows=[];
 for(let page=1;;page++){const url=new URL(path,location.origin);url.searchParams.set('page',page);url.searchParams.set('page_size',100);const data=await api(url.pathname+url.search);if(!Array.isArray(data.items))throw new Error('列表接口格式不正确');rows.push(...data.items);if(!data.items.length||rows.length>=data.total)return rows;}
}
export async function warehouseRows(){try{return await allRows('/warehouses');}catch(error){if(error.status===503&&/升级|演示|只读/.test(error.message))return [];throw error;}}
export async function options(path, valueKey, labelKey) {
  const rows = await allRows(path);
  return rows.map(r => [String(r[valueKey]), String(r[labelKey] ?? r[valueKey])]);
}

export function fillOptions(select, values, placeholder, selected = select.value) {
  select.replaceChildren(h('option', { value: '', text: placeholder }),
    ...values.map(([value, text]) => h('option', { value, text })));
  select.value = values.some(([value]) => String(value) === selected) ? selected : '';
}

export function documentActions(ctx) {
  const pending = new Map();
  return (documentId, action, label, task, className) => {
    const key = `${documentId}:${action}`;
    const button = h('button', { type: 'button', text: label, class: className, disabled: pending.has(key) });
    if (pending.has(key)) pending.get(key).add(button);
    button.onclick = async () => {
      if (pending.has(key)) return;
      const buttons = new Set([button]);
      pending.set(key, buttons);
      button.disabled = true;
      try { await task(); }
      catch (error) { fail(ctx, error); }
      finally {
        pending.delete(key);
        for (const control of buttons) control.disabled = false;
      }
    };
    return button;
  };
}
