// 兼容双击HTML时的诊断页；系统业务必须通过Node HTTP服务运行。
(function () {
  'use strict';
  const notice = document.getElementById('notice');
  const mode = document.getElementById('mode');
  function showError(message) {
    if (notice) { notice.textContent = message; notice.dataset.kind = 'error'; }
    if (mode) mode.textContent = '连接异常';
  }
  if (location.protocol === 'file:') {
    if (mode) mode.textContent = '本地文件预览';
    if (notice) {
      notice.dataset.kind = 'error';
      notice.replaceChildren(document.createTextNode('当前直接打开了HTML文件，业务系统尚未连接。请双击项目根目录的“启动粮库系统.cmd”，或启动后端后使用下方地址。 '));
      const link = document.createElement('a');
      link.href = 'http://127.0.0.1:3000/';
      link.textContent = '打开粮库系统';
      notice.append(link);
    }
    document.querySelectorAll('#login input, #login button').forEach(control => { control.disabled = true; });
    const help = document.getElementById('login-help');
    if (help) help.textContent = '此页面仅作预览，不能登录或保存。请通过系统启动地址访问。';
    return;
  }
  window.addEventListener('error', event => {
    if (event.target instanceof HTMLLinkElement) showError('页面样式未能加载，请确认后端已启动并刷新页面。');
  }, true);
  import('./app.js').catch(error => {
    console.error('Grain Shield startup failed', error);
    showError('页面程序未能加载。请通过系统启动地址访问，更新代码后按Ctrl+F5刷新。');
  });
})();
