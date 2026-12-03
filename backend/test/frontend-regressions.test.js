import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import { fmtTime, toISO8601 } from '../../frontend/pages/master/common.js';
test('流水和单据时间以北京时间录入、显示，UTC或数据库时间只转换一次',()=>{
 assert.equal(toISO8601('2026-12-03T09:20'),'2026-12-03T09:20:00+08:00');
 assert.equal(fmtTime('2026-12-03T01:20:00.000Z'),fmtTime('2026-12-03 09:20:00'));
 assert.match(fmtTime('2026-12-03T01:20:00.000Z'),/09:20:00/);
});
class Element {
 constructor(tag){this.tagName=tag;this.nodeType=1;this.children=[];this.attributes={};}
 setAttribute(name,value){this.attributes[name]=value;}
 addEventListener(){}
 append(...children){this.children.push(...children);}
}
test('公共DOM工具保留多个操作按钮及嵌套数组子节点',async()=>{
 const saved=globalThis.document;
 globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({nodeType:3,text})};
 try{
  const {h}=await import('../../frontend/pages/master/common.js');
  const edit=h('button',{text:'编辑'}),del=h('button',{text:'删除'}),disable=h('button',{text:'停用'});
  const row=h('span',{},edit,[del,[disable]]);
  assert.deepEqual(row.children,[edit,del,disable]);
 }finally{globalThis.document=saved;}
});
test('file协议启动显示操作指引，不启动业务模块或留下可提交登录',async()=>{
 const controls=[{},{}],notice={children:[],dataset:{},replaceChildren(...nodes){this.children=nodes;},append(node){this.children.push(node);}};
 const mode={},help={};
 const document={
  getElementById:id=>({notice,mode,'login-help':help}[id]),
  querySelectorAll:()=>controls,
  createTextNode:text=>({text}),
  createElement:tag=>({tag})
 };
 const script=await readFile(new URL('../../frontend/bootstrap.js',import.meta.url),'utf8');
 vm.runInNewContext(script,{document,location:{protocol:'file:'}});
 assert.equal(mode.textContent,'本地文件预览');
 assert.ok(controls.every(control=>control.disabled));
 assert.ok(notice.children.some(node=>node.href==='http://127.0.0.1:3000/'));
});
test('公共请求可读取幂等响应头，仍保持默认data返回兼容',async()=>{
 const originalFetch=globalThis.fetch,originalStorage=globalThis.sessionStorage;
 globalThis.sessionStorage={getItem(){return null;},removeItem(){}};
 globalThis.fetch=async()=>new Response(JSON.stringify({code:0,message:'成功',data:{flow_id:'1'}}),{status:200,headers:{'Content-Type':'application/json','Idempotency-Replayed':'true'}});
 try{
  const {api}=await import('../../frontend/shared/api.js');
  assert.deepEqual(await api('/stock-flows'),{flow_id:'1'});
  const result=await api('/stock-flows',{withResponse:true});
  assert.equal(result.headers.get('Idempotency-Replayed'),'true');
  assert.equal(result.status,200);
 }finally{globalThis.fetch=originalFetch;globalThis.sessionStorage=originalStorage;}
});
test('单据动作防重复并在失败后恢复，即使期间重绘按钮',async()=>{
 const original=globalThis.document;
 globalThis.document={createElement:tag=>new Element(tag)};
 try{
  const {documentActions}=await import('../../frontend/pages/master/common.js');
  const notices=[];
  const action=documentActions({notice:message=>notices.push(message)});
  let count=0,reject;
  const task=()=>{count++;return new Promise((resolve,fail)=>{reject=fail;});};
  const first=action('1','dispatch','发运',task);
  const waiting=first.onclick();
  const replacement=action('1','dispatch','发运',task);
  assert.equal(replacement.attributes.disabled,true);
  await replacement.onclick();
  assert.equal(count,1);
  reject(new Error('连接失败'));
  await waiting;
  assert.equal(first.disabled,false);
  assert.equal(replacement.disabled,false);
  assert.deepEqual(notices,['连接失败']);
 }finally{globalThis.document=original;}
});
