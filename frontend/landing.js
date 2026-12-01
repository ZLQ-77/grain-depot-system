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
  register.reset();confirmation.setCustomValidity('');password.dispatchEvent(new Event('input'));
  document.querySelectorAll('#register .password-control input').forEach(input=>input.type='password');
  document.querySelectorAll('#register .password-toggle').forEach(button=>{button.textContent='显示';button.setAttribute('aria-pressed','false');});
  switchTab('login');$('login').elements.username.value=body.username;$('login').elements.password.value='';
  message('注册成功，请登录。');$('login').elements.password.focus();
 });
};
if(location.protocol==='file:'){
 message('请通过系统服务网址访问，直接打开HTML文件无法登录或注册。','error');
 document.querySelectorAll('form button[type=submit]').forEach(button=>button.disabled=true);
 $('service-state').textContent='请启动服务';$('service-state').dataset.kind='error';
} else {
 try {
  const health=await api('/health');mode=health.data_mode;
  $('service-state').textContent=mode==='demo'?'只读演示':'服务已连接';
  $('mode-help').textContent=mode==='demo'?'演示账号：admin / keeper / dispatcher，密码 GrainDemo123!。':'';
  $('register-submit').disabled=mode==='demo';
  if(sessionStorage.getItem('grain_token')) {
   try {const user=await api('/auth/me');$('session-shortcut').hidden=false;$('session-name').textContent='已登录：'+(user.real_name||user.username);}catch(_){}
  }
 } catch(error) {$('service-state').textContent='服务未连接';$('service-state').dataset.kind='error';message('服务未连接，请稍后重试。','error');}
}
const svg=$('network-map'),NS='http://www.w3.org/2000/svg';
function shape(tag,attrs={},text) {const el=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,v);if(text)el.textContent=text;return el;}
function renderNetwork(geo){
 const project=([lng,lat])=>[(lng-108.2)*78+30,(33.8-lat)*76+15];
 const features=geo.features.filter(f=>['湖北省','湖南省','河南省','安徽省','江西省','重庆市','陕西省'].includes(f.properties.name));
 for(const feature of features) {
  const polys=feature.geometry.type==='MultiPolygon'?feature.geometry.coordinates:[feature.geometry.coordinates];
  const d=polys.map(poly=>poly.map(ring=>ring.map((c,i)=>{const p=project(c);return (i?'L':'M')+p[0].toFixed(1)+','+p[1].toFixed(1);}).join(' ')+' Z').join(' ')).join(' ');
  const selected=feature.properties.name==='湖北省';
  svg.append(shape('path',{d,fill:selected?'#12414d':'#102633',stroke:selected?'#3db5b4':'#264655','stroke-width':selected?'1.5':'.7','fill-opacity':selected?'.8':'.6'}));
 }
 const cities=[['荆州',112.239741,30.335165],['孝感',113.916902,30.924568],['武汉',114.305393,30.593099],['黄冈',114.872316,30.453906]];
 for(const [a,b]of [[0,1],[1,2]]){const start=project(cities[a].slice(1)),end=project(cities[b].slice(1));svg.append(shape('path',{d:'M'+start+' L'+end,stroke:'#54e5d1','stroke-width':'2','stroke-dasharray':'5 6',fill:'none'}));}
 svg.append(shape('text',{x:180,y:150,fill:'#80b0b7',stroke:'none','font-size':18,'letter-spacing':5},'湖北省'));
 for(const [i,[name,lng,lat]]of cities.entries()){
  const [x,y]=project([lng,lat]),tone=i===3?'#e6bf78':'#59e4bf';
  svg.append(shape('circle',{cx:x,cy:y,r:16,fill:tone,'fill-opacity':'.1',stroke:tone,'stroke-opacity':'.25'}),shape('circle',{cx:x,cy:y,r:8,fill:'#102d36',stroke:tone,'stroke-width':'1.5'}),shape('circle',{cx:x,cy:y,r:2.5,fill:tone,stroke:'none'}),shape('text',{x:x+(i===1?-10:i===3?22:0),y:y+(i===1?-25:i===3?49:28),'text-anchor':'middle',fill:'#c3dedf',stroke:'none','font-size':12},name+'示范粮库'));
 }
}
fetch('/pages/gis/regions.geojson').then(r=>{if(!r.ok)throw Error();return r.json();}).then(renderNetwork).catch(()=>{svg.append(shape('text',{x:350,y:195,'text-anchor':'middle',fill:'#8eb9bd',stroke:'none','font-size':16},'登录后查看粮库分布与运输联系'));});
