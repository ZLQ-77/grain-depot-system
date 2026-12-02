import {api,setToken} from './shared/api.js';
const $=id=>document.getElementById(id);
const message=(text,kind='info')=>{const box=$('auth-message');box.hidden=!text;box.textContent=text;box.dataset.kind=kind;};
let mode=null;
function switchTab(name,focus=false) {
  $('access-title').textContent=name==='register'?'注册账号':'登录管理系统';
  for(const tab of ['login','register']) {
    const active=tab===name;
    $('tab-'+tab).setAttribute('aria-selected',String(active));
    $('tab-'+tab).tabIndex=active?0:-1;
    $(tab+'-panel').hidden=!active;
  }
  message('');
  if(name==='register' && mode==='demo') message('当前为只读演示模式，暂不支持注册；请切换到账号登录。','error');
  if(focus) {$('access').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});$(name).elements.username.focus({preventScroll:true});}
}
document.querySelectorAll('[data-access]').forEach(button=>button.addEventListener('click',()=>switchTab(button.dataset.access,true)));
for(const tab of ['login','register']) {
 $('tab-'+tab).onclick=()=>switchTab(tab);
 $('tab-'+tab).onkeydown=event=>{
  if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
   event.preventDefault();const next=event.key==='Home'?'login':event.key==='End'?'register':tab==='login'?'register':'login';
   switchTab(next);$('tab-'+next).focus();
  }
 };
}
document.querySelectorAll('.password-toggle').forEach(button=>button.onclick=()=>{
 const input=button.previousElementSibling,visible=input.type==='password';input.type=visible?'text':'password';
 button.textContent=visible?'隐藏':'显示';button.setAttribute('aria-pressed',String(visible));
 button.setAttribute('aria-label',(visible?'隐藏':'显示')+(input.name==='confirm_password'?'确认密码':'密码'));
});
for(const input of document.querySelectorAll('input[type=password]')) {
 input.addEventListener('keydown',event=>{input.form.querySelector('.caps-warning').hidden=!event.getModifierState?.('CapsLock');});
 input.addEventListener('blur',()=>{input.form.querySelector('.caps-warning').hidden=true;});
}
const register=$('register'),password=register.elements.password,confirmation=register.elements.confirm_password;
function syncRequestedRole(){const warehouse=register.elements.requested_role.value==='粮库管理员';$('registration-depot').hidden=!warehouse;const depot=register.elements.requested_depot_id;depot.disabled=!warehouse;depot.required=warehouse;if(!warehouse)depot.value='';}
register.elements.requested_role.addEventListener('change',syncRequestedRole);syncRequestedRole();
function matching() {confirmation.setCustomValidity(confirmation.value && confirmation.value!==password.value?'两次输入的密码不一致':'');}
password.addEventListener('input',()=>{
 matching();
 const value=password.value;const score=(value.length>=8?1:0)+(/[a-z]/.test(value)&&/[A-Z]/.test(value)?1:0)+(/\d/.test(value)?1:0)+(/[^A-Za-z0-9]/.test(value)?1:0);
 const meter=$('password-strength');meter.querySelector('i').style.width=value?Math.max(10,score*25)+'%':'0';
 meter.querySelector('i').style.background=score>=3?'#48d8b2':'#dfb76b';
 meter.querySelector('small').textContent=!value?'请使用字母与数字组合，建议加入符号':value.length<8?'至少需要8位字符':!/[A-Za-z]/.test(value)||!/[0-9]/.test(value)?'需要同时包含字母和数字':score>=3?'密码强度：较强':'满足基本要求，建议加入大小写字母或符号';
});
confirmation.addEventListener('input',matching);
const recovery=$('recovery-dialog');
$('forgot-password').onclick=()=>recovery.showModal();
recovery.querySelectorAll('.dialog-close').forEach(button=>button.onclick=()=>recovery.close());
recovery.onclick=event=>{if(event.target===recovery){const r=recovery.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)recovery.close();}};
try {const name=localStorage.getItem('grain_saved_username');if(name){$('login').elements.username.value=name;$('remember-name').checked=true;}} catch(_){}
async function submit(form,task) {
 const button=form.querySelector('[type=submit]');if(button.disabled)return;
 const label=button.textContent;button.disabled=true;button.textContent='正在处理…';message('');
 try {await task();} catch(error) {message(error.message,'error');}
 finally {button.disabled=form===register && mode==='demo';button.textContent=label;}
}
$('login').onsubmit=event=>{
 event.preventDefault();
 submit(event.currentTarget,async()=>{
  const username=$('login').elements.username.value.trim();
  const result=await api('/auth/login',{method:'POST',body:{username,password:$('login').elements.password.value}});
  setToken(result.token);
  try {if($('remember-name').checked)localStorage.setItem('grain_saved_username',username);else localStorage.removeItem('grain_saved_username');} catch(_){}
  $('login').elements.password.value='';location.assign('/console.html');
 });
};
register.onsubmit=event=>{
 event.preventDefault();matching();if(!register.reportValidity())return;
 submit(register,async()=>{
  const body=Object.fromEntries(new FormData(register));body.username=body.username.trim();body.real_name=body.real_name.trim();body.phone=body.phone.trim();
  if(!body.real_name)throw new Error('请输入姓名，不能只输入空格。');
  await api('/auth/register',{method:'POST',body});
  register.reset();syncRequestedRole();confirmation.setCustomValidity('');password.dispatchEvent(new Event('input'));
  document.querySelectorAll('#register .password-control input').forEach(input=>input.type='password');
  document.querySelectorAll('#register .password-toggle').forEach(button=>{button.textContent='显示';button.setAttribute('aria-pressed','false');});
  switchTab('login');$('login').elements.username.value=body.username;$('login').elements.password.value='';
  message('注册申请已提交，请等待管理员审核通过后登录。');$('login').elements.password.focus();
 });
};
if(location.protocol==='file:'){
 message('请通过系统服务网址访问，直接打开HTML文件无法登录或注册。','error');
 document.querySelectorAll('form button[type=submit]').forEach(button=>button.disabled=true);
 $('service-state').textContent='请启动服务';$('service-state').dataset.kind='error';
} else {
 try {
  const health=await api('/health');mode=health.data_mode;
  $('service-state').textContent=mode==='demo'?'只读演示':'账号服务可用';
  $('mode-help').textContent=mode==='demo'?'演示账号：admin / keeper / dispatcher，密码 GrainDemo123!。':'';
  $('register-submit').disabled=mode==='demo';
  if(sessionStorage.getItem('grain_token')) {
   try {const user=await api('/auth/me');$('session-shortcut').hidden=false;$('session-name').textContent='已登录：'+(user.real_name||user.username);}catch(_){}
  }
 } catch(error) {$('service-state').textContent='服务未连接';$('service-state').dataset.kind='error';message('服务未连接，请稍后重试。','error');}
}
const svg=$('network-map'),NS='http://www.w3.org/2000/svg';
function shape(tag,attrs={},text) {const el=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,v);if(text)el.textContent=text;return el;}

function renderNetwork(geo,snapshot,districts){
 const project=([lng,lat])=>[(lng-108.2)*78+30,(33.8-lat)*76+15];
 const pathOf=geometry=>{const polys=geometry.type==='MultiPolygon'?geometry.coordinates:[geometry.coordinates];return polys.map(poly=>poly.map(ring=>ring.map((c,i)=>{const p=project(c);return(i?'L':'M')+p[0].toFixed(1)+','+p[1].toFixed(1);}).join(' ')+' Z').join(' ')).join(' ');};
 const defs=shape('defs');const clip=shape('clipPath',{id:'portal-hubei-clip'});const province=geo.features.find(f=>f.properties.name==='湖北省');if(province)clip.append(shape('path',{d:pathOf(province.geometry)}));defs.append(clip);svg.append(defs);
 for(const f of geo.features.filter(f=>['湖北省','湖南省','河南省','安徽省','江西省','重庆市','陕西省'].includes(f.properties.name))){const selected=f.properties.name==='湖北省';svg.append(shape('path',{d:pathOf(f.geometry),class:selected?'preview-province':'preview-neighbor',fill:selected?'#12414d':'#102633',stroke:selected?'#51e6cd':'#264655','stroke-width':selected?'1.7':'.7','fill-opacity':selected?'.85':'.5'}));}
 const boundaries=shape('g',{'clip-path':'url(#portal-hubei-clip)','aria-hidden':'true'});for(const f of districts?.features||[])boundaries.append(shape('path',{d:pathOf(f.geometry),fill:'none',stroke:'#3e8a9255','stroke-width':'.45'}));svg.append(boundaries);
 const cities=[['宜昌',111.286471,30.691967],['襄阳',112.122426,32.009016],['武汉',114.305393,30.593099]];
 for(const [a,b]of [[0,1],[0,2]]){const start=project(cities[a].slice(1)),end=project(cities[b].slice(1));const d='M'+start+' L'+end;svg.append(shape('path',{d,stroke:'#277377','stroke-width':'5',opacity:'.35',fill:'none'}),shape('path',{d,class:'preview-flow',stroke:'#72f0d9','stroke-width':'2','stroke-dasharray':'4 9',fill:'none'}));const x=(start[0]+end[0])/2,y=(start[1]+end[1])/2+(b===1?-4:16);const label=shape('g',{'aria-hidden':'true'});label.append(shape('rect',{x:x-42,y:y-12,width:84,height:22,rx:5,fill:'#082331',stroke:'#317575','stroke-width':'.6'}),shape('text',{x,y:y+2,'text-anchor':'middle',fill:'#a2d7d5',stroke:'none','font-size':9},b===1?'宜襄联系 · 示意':'宜汉联系 · 示意'));svg.append(label);}
 svg.append(shape('text',{x:170,y:145,fill:'#8bc6c6',stroke:'none','font-size':17,'letter-spacing':5},'湖北省'));
 const card=$('network-tooltip');card.hidden=false;card.setAttribute('aria-live','polite');
 const fmt=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:1});
 const text=(tag,value,cls)=>{const e=document.createElement(tag);e.textContent=value;if(cls)e.className=cls;return e;};
 const choose=(name,group)=>{svg.querySelectorAll('.preview-depot').forEach(g=>{g.classList.toggle('selected',g===group);g.setAttribute('aria-pressed',String(g===group));});card.replaceChildren();const d=snapshot?.depots?.find(d=>d.name===name+'粮库');const head=text('div','', 'preview-hud-head');head.append(text('strong',name+'粮库'),text('span',d?.status||'资料预览','preview-status'));card.append(head);
 if(d){const stats=text('div','','preview-hud-stats');for(const [label,value]of [['在库 / 吨',fmt(d.stock)],['利用率',d.capacity>0?(d.stock/d.capacity*100).toFixed(1)+'%':'待核实'],['仓内温度',d.temperature==null?'未采集':fmt(d.temperature)+'℃']]){const cell=text('div','');cell.append(text('small',label),text('b',value));stats.append(cell);}card.append(stats);
 const total=d.inventory.reduce((n,i)=>n+i.quantity,0);const bars=text('div','','preview-mini-bars');for(const item of d.inventory){const row=text('div','');row.append(text('span',item.name));const track=text('i','');const fill=text('i','');fill.style.width=(total?item.quantity/total*100:0)+'%';track.append(fill);row.append(track);bars.append(row);}card.append(bars);card.append(text('small','展示快照 · '+new Date(snapshot.captured_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}),'preview-snapshot-time'));if(d.collected_at)card.append(text('small','仓温采集：'+new Date(d.collected_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}),'preview-snapshot-time'));
 }else card.append(text('small','业务数据登录后查看'));};
 for(const [i,[name,lng,lat]]of cities.entries()){const[x,y]=project([lng,lat]);const group=shape('g',{class:'preview-depot',tabindex:'0',role:'button','aria-label':name+'粮库，切换展示快照','aria-pressed':'false'});group.append(shape('circle',{class:'preview-node-ring',cx:x,cy:y,r:18,fill:'#59e4bf','fill-opacity':'.08',stroke:'#59e4bf','stroke-opacity':'.45'}),shape('circle',{cx:x,cy:y,r:9,fill:'#102d36',stroke:'#7cf0cc','stroke-width':'1.7'}),shape('circle',{cx:x,cy:y,r:3,fill:'#a2ffe0',stroke:'none'}),shape('text',{x,y:y+(i===1?-28:30),'text-anchor':'middle',fill:'#d1efec',stroke:'none','font-size':12},name+'粮库'));svg.append(group);const show=()=>choose(name,group);group.addEventListener('mouseenter',show);group.addEventListener('focus',show);group.addEventListener('click',show);group.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show();}});if(name==='武汉')show();}
 if(snapshot){const capacities=snapshot.depots.reduce((n,d)=>n+d.capacity,0);$('network-scale').textContent=(capacities/10000).toFixed(1)+' 万吨';}
}
const readJson=async url=>{const r=await fetch(url);if(!r.ok)throw Error('预览资源未加载');return r.json();};
Promise.all([readJson('/pages/gis/regions.geojson'),readJson('/assets/portal-snapshot.json').catch(()=>null),readJson('/pages/gis/hubei-districts.geojson').catch(()=>null)]).then(([geo,snapshot,districts])=>renderNetwork(geo,snapshot,districts)).catch(()=>{svg.append(shape('text',{x:350,y:195,'text-anchor':'middle',fill:'#8eb9bd',stroke:'none','font-size':16},'登录后查看粮库分布与运输联系'));});
