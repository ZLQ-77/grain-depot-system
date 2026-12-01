// 公共壳：登录/会话、按权限生成菜单、页面切换、统一错误提示。
// 业务页面一律动态 import，避免把业务代码堆在本文件里。
import { api, setToken } from './shared/api.js';

const $ = id => document.getElementById(id);

// 4号负责的菜单。view 是"能看到菜单"的权限，页面内部的写按钮再单独判断。
// 1号定稿：公共导航由4号统一维护，5/6号只提供页面入口，不各自重写侧边栏。
const MENU = [
  { id: 'overview',    label: '工作台',              view: 'data:read',        file: 'overview' },
  { id: 'depots',      label: '粮库管理',            view: 'data:read',        file: 'depots' },
  { id: 'materials',   label: '粮食品种管理',        view: 'data:read',        file: 'materials' },
  { id: 'inventories', label: '库存管理',            view: 'data:read',        file: 'inventories' },
  { id: 'stockFlows',  label: '出入库登记与流水',    view: 'stock-flow:read',  file: 'stockFlows' },
  { id: 'thresholds',  label: '最低库存与预警',      view: 'threshold:read',   file: 'thresholds' },
  { id: 'users',       label: '用户管理',            view: 'user:read',        file: 'users' }
];

// 5/6号的页面用"可选动态导入"接进来：他们把文件放好即可，不用改本文件。
// 每个模块导出 pages = [{id,label,view,file}]，file 可写 '/pages/gis/index.js' 这类以 / 开头的路径。
// 这是4号独占的挂载机制：新增 GIS/报表/监测菜单项只能由你在下面的列表里加路径。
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
    // 文件还不存在时忽略；不影响 4 号页面运行
  }
}

const state = { user: null, mode: 'demo', current: null };
let pageGeneration = 0;

function notice(message, kind = 'info') {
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
    $('user-info').textContent = `${state.user.real_name || state.user.username}（${state.user.role}）`;
  }
}

// 传给每个业务页面的上下文：拿 api、拿权限、写提示，页面里不再自己造轮子。
function ctx() {
  return {
    api,
    user: state.user,
    mode: state.mode,
    notice,
    can: perm => !!state.user?.permissions?.includes(perm)
  };
}

function renderMenu() {
  const nav = $('nav');
  nav.replaceChildren();
  const all = [...MENU, ...extraPages].filter(p => ctx().can(p.view));
  state.current = null;
  all.forEach((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = p.label;
    b.dataset.id = p.id;
    b.onclick = () => loadPage(p.id);
    nav.append(b);
    if (i === 0) state.current = p.id;
  });
  return all;
}

async function loadPage(id) {
  const all = [...MENU, ...extraPages];
  const page = all.find(p => p.id === id);
  if (!page) return;
  state.current = id;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.id === id));
  $('page-title').textContent = page.label;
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
    pageCtx.notice = (message,kind) => { if(generation === pageGeneration) notice(message,kind); };
    if(typeof mod.render !== 'function') throw new Error('页面模块没有提供入口');
    await mod.render(container, pageCtx);
    if(generation === pageGeneration && $('notice').textContent === '正在加载：' + page.label) notice(page.label + '已加载');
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
  $('mode').textContent = state.mode === 'demo' ? '只读演示模式' : 'MySQL 模式';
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