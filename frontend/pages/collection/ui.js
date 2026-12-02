import { h, field, table, pager, params, fail } from '../master/common.js';
import { hasWarehouseDirectory, supplemental } from './capabilities.js';

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23'
});

export const displayTime = value => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : timeFormat.format(date);
};

export const text = (name, label, maxlength, required = false) => ({ name, label, attrs: { maxlength, required } });
export const number = (name, label, min, max, required = true, step = 'any') => ({
  name, label, attrs: { type: 'number', min, max, required, step }
});
export const choice = (name, label, options, required = false, empty = '全部') => ({ name, label, options, required, empty });
export const choices = values => values.map(value => [value, value]);
// 组长意见：标签精简为单行，"（北京时间）"统一放占位提示，避免"结束时间（不含）（北京时间）"折行错位。
export const time = (name, label) => ({ name, label, attrs: { type: 'datetime-local' } });
export const timeFilters = [time('start_time', '开始时间'), time('end_time', '结束时间（不含）')];
export const cities = [['420100', '武汉'], ['420500', '宜昌'], ['420600', '襄阳']];
export const temperature = (name = 'temperature', label = '温度（℃）') => number(name, label, -60, 100);
export const humidity = (name = 'humidity', label = '湿度（%）') => number(name, label, 0, 100);
export const canWrite = (ctx, permission) => ctx.mode === 'mysql' && ctx.can(permission);

export async function lookupRows(ctx, path) {
  const rows = [];
  for (let page = 1; ; page++) {
    const data = await ctx.api(`${path}${path.includes('?') ? '&' : '?'}page=${page}&page_size=100`);
    rows.push(...data.items);
    if (!data.items.length || page * data.page_size >= data.total) return rows;
  }
}

export async function lookup(ctx, path, key, label) {
  return (await lookupRows(ctx, path)).map(row => [String(row[key]), row[label] || String(row[key])]);
}

export const depotLookup = ctx => lookup(ctx, '/depots', 'depot_id', 'depot_name');
export const vehicleLookup = ctx => lookup(ctx, '/vehicles', 'vehicle_id', 'plate_no');
export async function warehouseDirectory(ctx, contract, depots) {
  if (ctx.mode !== 'mysql' || !hasWarehouseDirectory(contract)) return null;
  const allowed = new Set(depots.map(([id]) => id));
  try {
    const rows = await lookupRows(ctx, supplemental.warehouses);
    return new Map(rows.filter(row => row.warehouse_id != null && allowed.has(String(row.depot_id)))
      .map(row => [String(row.warehouse_id), { depotId: String(row.depot_id), name: row.warehouse_name ?? String(row.warehouse_id) }]));
  } catch (error) {
    if (error.details?.reason === 'UPGRADE_REQUIRED') return null;
    throw error;
  }
}

export const warehouseOptions = (directory, depotId) => [...directory]
  .filter(([, item]) => item.depotId === depotId).map(([id, item]) => [id, item.name]);

export function initialSelection(ctx, depots, directory) {
  const requested = String(ctx.filters?.depot_id ?? ctx.user?.depot_id ?? '');
  const depot_id = depots.some(([id]) => id === requested) ? requested : depots.length === 1 ? depots[0][0] : '';
  const warehouse_id = String(ctx.filters?.warehouse_id ?? '');
  return { depot_id, ...(depot_id && directory?.get(warehouse_id)?.depotId === depot_id ? { warehouse_id } : {}) };
}

export function linkWarehouse(form, directory, { required = true, initial = {}, onChange = () => {} } = {}) {
  const depot = form.elements.namedItem('depot_id');
  const warehouse = form.elements.namedItem('warehouse_id');
  const sync = (selected = '') => {
    const options = warehouseOptions(directory, depot.value);
    warehouse.replaceChildren(h('option', { value: '', text: !depot.value ? '请先选择粮库' : !options.length ? '该粮库没有可选仓房' : required ? '请选择仓房' : '该库全部仓房' }),
      ...options.map(([value, label]) => h('option', { value, text: label })));
    warehouse.disabled = !options.length && !required;
    if (options.some(([id]) => id === selected)) warehouse.value = selected;
  };
  depot.value = initial.depot_id ?? '';
  sync(initial.warehouse_id);
  depot.addEventListener('change', () => { sync(); onChange(); });
  warehouse.addEventListener('change', onChange);
  return sync;
}

export function values(form, fields, keepEmpty = false) {
  const result = {};
  const formData = new FormData(form);
  for (const { name, attrs, required } of fields) {
    const value = String(formData.get(name) ?? '').trim();
    if (!value) {
      if (required || attrs?.required) throw new Error('请填写全部必填项');
      if (keepEmpty && !attrs?.type) result[name] = '';
      continue;
    }
    if (attrs?.type === 'number') result[name] = Number(value);
    else if (attrs?.type === 'datetime-local') result[name] = `${value.length === 16 ? `${value}:00` : value}+08:00`;
    else result[name] = value;
  }
  if (result.start_time && result.end_time && Date.parse(result.start_time) >= Date.parse(result.end_time)) {
    throw new Error('结束时间必须晚于开始时间');
  }
  return result;
}

function control(definition) {
  const { name, label, attrs = {}, options, required, empty } = definition;
  const mandatory = required || attrs.required;
  return field(mandatory ? `${label} *` : label, name, options ? {
    tag: 'select', attrs: { required: mandatory }, options: [['', mandatory ? '请选择' : empty], ...options]
  } : { attrs });
}

export function writeForm(ctx, { title, fields, submit, onSuccess, validate, defaults = {}, cancel, keepEmpty, onError }) {
  let pending = false;
  const heading = h('h2', { text: title });
  const save = h('button', { type: 'submit', text: title });
  const reset = cancel && h('button', { type: 'button', text: '取消编辑', onclick: () => cancel(), hidden: true });
  const fieldset = h('fieldset', { style: 'display:contents' }, fields.map(control), save, reset || null);
  const form = h('form', { class: 'edit-form', 'aria-label': title }, fieldset);
  function fill(row = defaults, editing = false) {
    for (const { name, attrs } of fields) {
      const input = form.elements.namedItem(name);
      input.value = row[name] ?? '';
      if (attrs?.type === 'datetime-local') input.dispatchEvent(new Event('input'));
    }
    heading.textContent = editing ? '编辑现有记录' : title;
    form.setAttribute('aria-label', heading.textContent);
    save.textContent = editing ? '保存修改' : title;
    if (reset) reset.hidden = !editing;
  }
  fill();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    try {
      const body = values(form, fields, keepEmpty);
      validate?.(body);
      pending = true;
      fieldset.disabled = true;
      const result = await submit(body);
      await onSuccess(result, body);
    } catch (error) { (onError ?? fail)(ctx, error); }
    finally { pending = false; fieldset.disabled = false; }
  });
  return { node: h('section', {}, heading, form), pending: () => pending, form, fill };
}

export function listView(root, ctx, config) {
  let currentPage = 1;
  let applied = { ...config.defaultFilters };
  let generation = 0;
  const container = h('div', { class: 'table-wrap', tabindex: 0, role: 'region', 'aria-label': '记录表格' });
  const navigation = h('div');
  const feedback = h('p', { role: 'status' });
  const filters = h('form', { class: 'filters', 'aria-label': '筛选记录' },
    config.filters.map(control), h('button', { type: 'submit', text: '查询' }),
    h('button', { type: 'button', text: '重置', onclick: () => {
      filters.reset();
      applyDefaults();
      void load(1);
    } }));
  function applyDefaults() {
    applied = { ...config.defaultFilters };
    for (const [name, value] of Object.entries(applied)) filters.elements.namedItem(name).value = value;
    syncWarehouse?.(applied.warehouse_id);
  }
  const syncWarehouse = config.warehouses ? linkWarehouse(filters, config.warehouses, { required: false, initial: applied }) : null;
  applyDefaults();
  const editor = h('div');
  // 注意：DOM 的 replaceChildren 不像 h() 会跳过 null，条件节点必须过滤掉，否则会渲染出 "null" 文字。
  root.replaceChildren(...[h('p', { class: 'hint', text: config.description }),
    ctx.mode === 'demo' ? h('p', { class: 'hint', text: '当前为只读演示模式。写入操作需在 MySQL 测试环境中使用有权限的账号。' }) : null,
    filters, editor, feedback, container, navigation].filter(Boolean));

  async function load(page = currentPage, { fallback = false } = {}) {
    const request = ++generation;
    feedback.textContent = '正在加载记录…';
    container.replaceChildren();
    navigation.replaceChildren();
    try {
      const result = await (config.fetchPage ? config.fetchPage(applied, page, 20) : ctx.api(`${config.path}?${params({ ...applied, page, page_size: 20 })}`));
      if (request !== generation) return;
      if (fallback && !result.items.length && page > 1) return load(page - 1);
      currentPage = result.page;
      container.replaceChildren(table(config.columns, result.items.map(config.row ?? (row => row))));
      navigation.replaceChildren(pager(result, next => void load(next)));
      feedback.textContent = config.describeResult?.(result) ?? '';
    } catch (error) {
      if (request !== generation) return;
      feedback.textContent = '记录加载失败，可点击「查询」重试。';
      fail(ctx, error);
    }
  }

  filters.addEventListener('submit', event => {
    event.preventDefault();
    try {
      applied = values(filters, config.filters);
      void load(1);
    } catch (error) { fail(ctx, error); }
  });

  return { editor, load };
}

export function pendingPanel(root, title, message, detail) {
  root.replaceChildren(h('h2', { text: title }), h('p', { role: 'status', text: message }),
    h('p', { class: 'hint', text: detail }));
}

export function dataSections(root, ctx, sections) {
  const content = h('section');
  let generation = 0;
  async function show(index) {
    const request = ++generation;
    buttons.forEach((button, position) => button.setAttribute('aria-pressed', String(position === index)));
    const panel = h('section', {}, h('p', { role: 'status', text: '正在加载…' }));
    content.replaceChildren(panel);
    try {
      await sections[index].render(panel);
    } catch (error) {
      if (request !== generation) return;
      panel.replaceChildren(h('p', { role: 'status', text: '页面加载失败，请重新选择栏目重试。' }));
      fail(ctx, error);
    }
  }
  const buttons = sections.map(({ label }, index) => h('button', { type: 'button', text: label,
    onclick: () => void show(index) }));
  root.replaceChildren(h('div', { class: 'pager', role: 'group', 'aria-label': '切换栏目', style: 'flex-wrap:wrap' }, buttons), content);
  return show(0);
}
