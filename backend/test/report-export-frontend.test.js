import test from 'node:test';
import assert from 'node:assert/strict';
import {csvExportPath,downloadCsv,warehouseFilterStatus} from '../../frontend/pages/reports/index.js';
test('仓房筛选区分空列表、演示、未升级、权限与连接失败',()=>{
 const failure=(status,reason)=>warehouseFilterStatus({status:'rejected',reason:{status,details:{reason}}});
 assert.equal(warehouseFilterStatus({status:'fulfilled',value:[]}).placeholder,'暂无仓房');
 assert.match(failure(403).message,/无权/);
 assert.match(failure(503,'DEMO_READ_ONLY').message,/演示/);
 assert.match(failure(503,'UPGRADE_REQUIRED').message,/升级/);
 assert.match(failure(503).message,/暂不可用/);
 assert.match(failure(undefined).message,/连接/);
});
test('报表地址和完整导出地址都只生成一次export，包括在途明细',()=>{for(const path of ['/reports/inventory','/reports/in-transit','/reports/stock-flows','/reports/alarms']){assert.equal(csvExportPath(path),path+'/export');assert.equal(csvExportPath(path+'/export'),path+'/export');assert.equal(csvExportPath(path+'/export/'),path+'/export');}});
test('导出失败显示就近提示，恢复按钮并保留筛选与鉴权',async()=>{const previousFetch=globalThis.fetch,previousStorage=globalThis.sessionStorage;let requested,headers;globalThis.sessionStorage={getItem:()=> 'test-token'};globalThis.fetch=async(url,options)=>{requested=url;headers=options.headers;return new Response(JSON.stringify({code:422,message:'请缩小筛选范围'}),{status:422,headers:{'Content-Type':'application/json'}});};const button={disabled:false,textContent:'导出在途明细 CSV',setAttribute(){},removeAttribute(){}};const feedback={textContent:'',dataset:{}};const notices=[];try{await downloadCsv({notice:(message,kind)=>notices.push({message,kind})},'/reports/in-transit/export',{depot_id:'2',material_id:'1',page:3,page_size:20},button,feedback);assert.equal(requested,'/api/reports/in-transit/export?depot_id=2&material_id=1');assert.equal(headers.Authorization,'Bearer test-token');assert.match(feedback.textContent,/缩小筛选/);assert.equal(feedback.dataset.kind,'error');assert.equal(button.disabled,false);assert.equal(button.textContent,'导出在途明细 CSV');}finally{globalThis.fetch=previousFetch;globalThis.sessionStorage=previousStorage;}});
