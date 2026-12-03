// 应用入口：登录会话、菜单生成、页面切换与统一提示。
// 业务页面按需动态导入，保持本文件精简。
import { api, setToken } from './shared/api.js';

const $ = id => document.getElementById(id);

// 菜单项：view 控制菜单可见性，页面内的写操作另有权限校验。
// 业务层级：企业 → 粮库 → 仓房 → 分品种库存。
const MENU = [
  { id: 'overview',    label: '工作台',              view: 'data:read',        file: 'overview' },
  { id: 'depots',      label: '粮库管理',            view: 'data:read',        file: 'depots' },
  { id: 'warehouses',  label: '仓房管理',            view: 'data:read',        file: 'warehouses' },
  { id: 'materials',   label: '粮食品种管理',        view: 'data:read',        file: 'materials' },
  { id: 'inventories', label: '库存管理',            view: 'data:read',        file: 'inventories' },
  { id: 'stockFlows',  label: '出入库登记与流水',    view: 'stock-flow:read',  file: 'stockFlows' },
  { id: 'stocktakes',  label: '盘存单',              view: 'stocktake:read',   file: 'stocktakes' },
  { id: 'transfers',   label: '调拨单',              view: 'transfer:read',    file: 'transfers' },
  { id: 'thresholds',  label: '最低库存与预警',      view: 'threshold:read',   file: 'thresholds' },
  { id: 'users',       label: '用户管理',            view: 'user:read',        file: 'users' }
];

// 菜单按业务分组折叠，避免条目过多；GROUP_OF 未列出的页面归入"系统与报表"。
const NAV_GROUPS = [
  { id: 'base', title: '基础与仓储' },
  { id: 'iot', title: '物联与环境监测' },
  { id: 'dispatch', title: '行情与调度运输' },
  { id: 'system', title: '系统与报表' }
];
const GROUP_OF = {
  overview:'base', depots:'base', warehouses:'base', materials:'base', inventories:'base',
  stockFlows:'base', stocktakes:'base', transfers:'base', thresholds:'base',
  'collection-iot':'iot', 'collection-weather':'iot', 'collection-monitoring':'iot',
  'collection-alarms':'iot', 'collection-prices':'dispatch', 'collection-conditions':'dispatch',
  'collection-locations':'dispatch', 'logistics-vehicles':'dispatch', 'logistics-routes':'dispatch',
  gis:'dispatch', users:'system', reports:'system', 'collection-backups':'system'
};

// 各页面栏目眉题（英文）；未登记的页面使用统一站名。
const EYEBROW = {
  overview: 'OVERVIEW · COMMAND CENTER',
  depots: 'MASTER DATA · DEPOTS',
  warehouses: 'MASTER DATA · WAREHOUSES',
  materials: 'MASTER DATA · MATERIALS',
  inventories: 'INVENTORY · CURRENT STOCK',
  stockFlows: 'STOCK FLOW · IN / OUT',
  stocktakes: 'INVENTORY · STOCKTAKE',
  transfers: 'LOGISTICS · TRANSFER',
  thresholds: 'THRESHOLD · LOW STOCK ALERT',
  users: 'USER · ACCESS CONTROL',
  'collection-iot': 'COLLECTION · GRAIN CONDITION',
  'collection-weather': 'COLLECTION · WEATHER',
  'collection-locations': 'COLLECTION · VEHICLE LOCATION',
  'collection-monitoring': 'MONITORING · TEMP & HUMIDITY',
  'collection-alarms': 'ALARM · TEMP & HUMIDITY',
  'collection-prices': 'MARKET · GRAIN PRICE ALERT',
  'collection-conditions': 'COLLECTION · WEATHER & TRAFFIC',
  'collection-backups': 'SYSTEM · BACKUP & RESTORE',
  'logistics-vehicles': 'LOGISTICS · VEHICLES',
  'logistics-routes': 'LOGISTICS · ROUTES',
  gis: 'GIS · RESERVE MAP',
  reports: 'REPORTS · ANALYTICS'
};
const EYEBROW_FALLBACK = 'GRAIN SHIELD · CONSOLE';

// 可选模块导出 pages = [{id,label,view,file}]；file 以 / 开头表示绝对路径。
// 模块缺失时忽略，不影响主菜单。
const extraPages = [];
for (const path of [
  './pages/collection/index.js',
  './pages/logistics/index.js',
  './pages/gis/index.js',
  './pages/reports/index.js'
]) {
  try {
    const mod = await import(path);
    if (Array.isArray(mod.pages)) extraPages.push(...mod.pages);
  } catch (_) {
    // 模块不存在时忽略
  }
}

const state = { user: null, mode: 'demo', current: null };
let pageGeneration = 0;

function notice(message, kind = 'info') {
  $('notice').hidden = !message;
  $('notice').textContent = message;
  $('notice').dataset.kind = kind;
}

async function sessionUser(user) {
  if(Array.isArray(user?.permissions)) return user;
  try {
    const access=await api('/meta/permissions');
    if(access.role===user?.role && Array.isArray(access.permissions)) return {...user,permissions:access.permissions};
  } catch (_) {}
  throw new Error('当前后端仍是旧版本，请在原终端按Ctrl+C停止，再运行npm.cmd start后重新登录。');
}
function setLoggedIn(value) {
  $('login-panel').hidden = value;
  $('workspace').hidden = !value;
  $('logout').hidden = !value;
  $('user-info').hidden = !value;
  if (value && state.user) {
    // 姓名与角色相同则只显示一次
    const displayName = state.user.real_name || state.user.username || '';
    const displayRole = state.user.role || '';
    $('user-info').textContent = displayName && displayRole && displayName !== displayRole
      ? `${displayName} · ${displayRole}` : (displayName || displayRole);
  }
}

// 传给页面模块的上下文：接口、权限判断和提示方法。
function ctx() {
  return {
    api,
    user: state.user,
    mode: state.mode,
    notice,
    can: perm => !!state.user?.permissions?.includes(perm)
  };
}

function navButton(p) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = p.label;
  b.dataset.id = p.id;
  b.onclick = () => loadPage(p.id);
  const icon=document.createElement('span');icon.className='nav-icon command-nav-icon';icon.setAttribute('aria-hidden','true');
  // 按业务语义为每个菜单项配置线性图标。
  const paths = {
    overview:"M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h7v7h-7Z",
    depots:"M3 9 12 3l9 6v12H3Z M8 21V11h8v10",
    warehouses:"M3 21V8l9-5 9 5v13 M3 21h18 M9 21v-6h6v6",
    materials:"M12 22V2 M12 9C5 9 4 3 4 3s8 0 8 6Zm0 6c7 0 8-6 8-6s-8 0-8 6Z",
    inventories:"m3 7 9-4 9 4-9 4Z M3 12l9 4 9-4 M3 17l9 4 9-4",
    stockFlows:"M3 7h17m-4-4 4 4-4 4 M21 17H4m4-4-4 4 4 4",
    stocktakes:"M9 3h6l1 3h4v15H4V6h4Z M8 12h8 M8 16h8 M8 8h5",
    transfers:"M3 7h13m-4-4 4 4-4 4 M21 17H8m4-4-4 4 4 4",
    thresholds:"m12 3 10 18H2Z M12 9v5 M12 17h.01",
    users:"M20 21v-3a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v3 M16 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    'collection-iot':"M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0Z M12 9v6",
    'collection-weather':"M6 16a4 4 0 0 1 .6-8A5 5 0 0 1 16 9a3.5 3.5 0 0 1 .5 7Z M6 20h12",
    'collection-locations':"M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11Z M12 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
    'collection-monitoring':"M3 12h4l3-7 4 14 3-7h4",
    'collection-alarms':"M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
    'collection-prices':"M3 17l6-6 4 4 8-8 M15 7h6v6",
    'collection-conditions':"M7 15a3.5 3.5 0 0 1 .5-7A4.5 4.5 0 0 1 16 9a3 3 0 0 1 .5 6Z M8 21l2-6 M16 21l-2-6",
    'collection-backups':"M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3Z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
    'logistics-vehicles':"M3 6h11v10H3Z M14 9h4l3 3v4h-7Z M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
    'logistics-routes':"M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M8 17c5 0 3-8 8-8",
    gis:"M19 10c0 6-7 11-7 11S5 16 5 10a7 7 0 1 1 14 0Z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    reports:"M4 20V10 M10 20V4 M16 20v-7 M22 21H2"
  };
  icon.innerHTML='<svg viewBox="0 0 24 24"><path d="'+(paths[p.id]||paths.overview)+'"/></svg>';
  b.prepend(icon);
  return b;
}

// 分组折叠状态记在 sessionStorage，刷新后保持用户上次的展开/收起选择。
const collapsedGroups = new Set();
function renderMenu() {
  const nav = $('nav');
  nav.replaceChildren();
  // view 支持写成数组，满足其中任一权限即可打开。
  const all = [...MENU, ...extraPages].filter(canOpenPage);
  state.current = all[0]?.id ?? null;
  for (const group of NAV_GROUPS) {
    const items = all.filter(p => (GROUP_OF[p.id] || 'system') === group.id);
    if (!items.length) continue;
    const box = document.createElement('div');
    box.className = 'nav-group';
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'nav-group-head';
    head.setAttribute('aria-expanded', String(!collapsedGroups.has(group.id)));
    head.append(document.createTextNode(group.title));
    const arrow = document.createElement('span');
    arrow.className = 'nav-group-arrow';
    arrow.textContent = '▾';
    head.append(arrow);
    const list = document.createElement('div');
    list.className = 'nav-group-items';
    if (collapsedGroups.has(group.id)) box.classList.add('collapsed');
    for (const p of items) list.append(navButton(p));
    head.onclick = () => {
      const collapsed = box.classList.toggle('collapsed');
      head.setAttribute('aria-expanded', String(!collapsed));
      if (collapsed) collapsedGroups.add(group.id); else collapsedGroups.delete(group.id);
    };
    box.append(head, list);
    nav.append(box);
  }
  return all;
}

function canOpenPage(page) {
  const { can } = ctx();
  return (Array.isArray(page.view) ? page.view : [page.view]).some(can);
}

async function loadPage(id, filters = {}) {
  const all = [...MENU, ...extraPages];
  const page = all.find(p => p.id === id);
  if (!page || !canOpenPage(page)) return;
  state.current = id;
  document.querySelectorAll('#nav button').forEach(b => {const active=b.dataset.id===id;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  $('page-title').textContent = page.label;
  const eyebrow = $('page-eyebrow');
  if (eyebrow) eyebrow.textContent = EYEBROW[page.id] || EYEBROW_FALLBACK;
  notice('正在加载：' + page.label);
  const target = $('page');
  const generation = ++pageGeneration;
  const container = document.createElement('section');
  container.className = 'panel page-content';
  target.replaceChildren(container);
  try {
    const file = page.file.startsWith('/') ? page.file : './pages/master/' + page.file + '.js';
    const mod = await import(file);
    if(generation !== pageGeneration) return;
    const pageCtx = ctx();
    pageCtx.filters = filters;
    pageCtx.openPage = (next, scope) => { if (generation === pageGeneration) return loadPage(next, scope); };
    pageCtx.notice = (message,kind) => { if(generation === pageGeneration) notice(message,kind); };
    if(typeof mod.render !== 'function') throw new Error('页面模块没有提供入口');
    await mod.render(container, pageCtx);
    if(generation === pageGeneration && $('notice').textContent === '正在加载：' + page.label) notice('');
  } catch (error) {
    if(generation === pageGeneration) notice('页面加载失败：' + error.message, 'error');
  }
}

$('login').onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: Object.fromEntries(new FormData(event.target))
    });
    setToken(data.token);
    state.user = await sessionUser(data.user);
    state.mode = data.data_mode;
    event.target.elements.password.value = '';
    renderMenu();
    setLoggedIn(true);
    await loadPage(state.current);
  } catch (error) {
    if(!state.user) setToken(null);
    notice(error.message, 'error');
  } finally {
    button.disabled = false;
  }
};

$('logout').onclick = async () => {
  try { await api('/auth/logout', { method: 'POST' }); } catch (_) {}
  setToken(null);
  state.user = null;
  pageGeneration++;
  setLoggedIn(false);
  $('page').replaceChildren();
  location.assign('/');
};

// 页面加载时：先看健康状态，再尝试用已有 token 恢复登录
try {
  const health = await api('/health');
  state.mode = health.data_mode;
  $('login-help').textContent = state.mode === 'demo' ? '只读演示账号：admin / keeper / dispatcher；密码 GrainDemo123!。保存业务数据请使用MySQL模式。' : '已连接数据库。请使用组内分配的账号和系统登录密码。';
  $('mode').textContent = state.mode === 'demo' ? '只读演示' : '业务服务已连接';
  if (sessionStorage.getItem('grain_token')) {
    state.user = await sessionUser(await api('/auth/me'));
    renderMenu();
    setLoggedIn(true);
    await loadPage(state.current);
  } else {
    notice('服务已启动，请登录查看数据。');
  }
} catch (error) {
  $('mode').textContent = '服务未连接';
  notice('无法连接系统服务，请使用一键启动入口并检查后端：' + error.message, 'error');
  setLoggedIn(false);
}
