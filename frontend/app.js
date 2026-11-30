import { api } from './api.js';
const $ = id => document.getElementById(id);
const modules = [
  ['GIS聚合数据','/gis/overview'],
  ['粮库管理','/depots'],['粮食物资','/materials'],['库存管理','/inventories'],
  ['粮情采集','/collections/iot'],['气象采集','/collections/weather'],
  ['车辆定位','/collections/locations'],['车辆档案','/vehicles'],['运输路线','/routes']
];
let selected = 0;
let currentMode = 'demo';
const showMessage = message => { $('notice').textContent=message; };
function setLoggedIn(value) {
  $('login-panel').hidden=value; $('workspace').hidden=!value; $('logout').hidden=!value;
}
function drawTable(rows, columns) {
  $('table').replaceChildren(); $('empty').hidden=rows.length>0;
  if (!rows.length) return;
  const table=document.createElement('table'); const head=document.createElement('tr');
  for (const [key,label] of columns) { const th=document.createElement('th'); th.textContent=label||key; head.append(th); }
  const thead=document.createElement('thead'); thead.append(head); table.append(thead);
  const tbody=document.createElement('tbody');
  for (const row of rows) {
    const tr=document.createElement('tr');
    for (const [key] of columns) { const td=document.createElement('td'); td.textContent=row[key]??'—'; tr.append(td); }
    tbody.append(tr);
  }
  table.append(tbody); $('table').append(table);
}
function metrics(summary) {
  $('metrics').replaceChildren();
  for (const [label,value] of [['粮库数量',summary.depot_count],['库存总量 / 吨',summary.stock_quantity],['可用库存 / 吨',summary.available_quantity],['车辆数量',summary.vehicle_count]]) {
    const card=document.createElement('article'); card.className='metric';
    const small=document.createElement('small'); small.textContent=label;
    const strong=document.createElement('strong'); strong.textContent=Number(value).toLocaleString('zh-CN');
    card.append(small,strong); $('metrics').append(card);
  }
}
async function load() {
  const [title,path]=modules[selected];
  $('section-title').textContent=title;
  $('filters').hidden=selected!==0;
  $('section-note').textContent=selected===0?'粮库及库存数据联调入口，正式地图由6号接入。':'当前为只读联调列表，业务管理表单待接入。';
  $('refresh').disabled=true;
  try {
    const query=selected===0?'?'+new URLSearchParams(new FormData($('filters'))):'';
    const data=await api(path+query);
    if (selected===0) {
      metrics(data.summary);
      drawTable(data.depots,[['depot_name','粮库'],['area_code','地区'],['status','运行状态'],['stock_quantity','库存 / 吨'],['available_quantity','可用 / 吨'],['longitude','经度'],['latitude','纬度']]);
    } else {
      const rows=data.items;
      drawTable(rows,rows.length?Object.keys(rows[0]).map(key=>[key,key]):[]);
    }
    $('json').textContent=JSON.stringify(data,null,2);
    document.querySelectorAll('nav button').forEach((b,i)=>b.classList.toggle('active',i===selected));
    showMessage((currentMode==='demo'?'只读演示模式 · 使用虚构样例，未连接MySQL。':'MySQL模式 · 已读取数据库。')+' 当前数据加载成功。');
  } catch(error) {
    showMessage(error.message);
    if(error.status===401) setLoggedIn(false);
  } finally { $('refresh').disabled=false; }
}
modules.forEach(([label],index)=>{
  const button=document.createElement('button'); button.textContent=label; button.type='button';
  button.onclick=()=>{selected=index;if(!$('workspace').hidden)load();}; $('nav').append(button);
});
$('login').onsubmit=async event=>{
  event.preventDefault(); const button=event.submitter; button.disabled=true;
  try {
    const data=await api('/auth/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.target)))});
    sessionStorage.setItem('grain_token',data.token); currentMode=data.data_mode;
    event.target.elements.password.value=''; setLoggedIn(true); await load();
  } catch(error){showMessage(error.message);}finally{button.disabled=false;}
};
$('logout').onclick=async()=>{
  try{await api('/auth/logout',{method:'POST'});}catch{}finally{sessionStorage.removeItem('grain_token');setLoggedIn(false);showMessage('已退出登录');}
};
$('refresh').onclick=load;
$('filters').onsubmit=event=>{event.preventDefault();load();};
try {
  const health=await api('/health'); currentMode=health.data_mode;
  $('mode').textContent=currentMode==='demo'?'只读演示模式':'MySQL模式';
  showMessage('服务已启动，请登录查看数据。');
  if(sessionStorage.getItem('grain_token')){await api('/auth/me');setLoggedIn(true);await load();}
}catch(error){showMessage(error.message);setLoggedIn(false);}
