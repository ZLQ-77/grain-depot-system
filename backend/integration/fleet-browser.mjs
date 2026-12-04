import assert from 'node:assert/strict';
export async function verifyFleetBrowser(base,token,{stage='form',transferId}={}){
 const {chromium}=await import(process.env.FLEET_PLAYWRIGHT_MODULE);
 const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(token=>sessionStorage.setItem('grain_token',token),token);await page.goto(base+'/console.html');
  await page.locator('#nav button[data-id=transfers]').waitFor({state:'attached'});await page.locator('#nav button[data-id=transfers]').evaluate(b=>b.click());
  const row=page.locator('#page .table-wrap tbody tr').filter({has:page.locator('td:first-child').filter({hasText:new RegExp('^'+transferId+'$')})});
  if(stage==='form'||stage==='create'){
   await row.getByRole('button',{name:'安排车型与数量'}).click();const form=page.locator('form').filter({has:page.getByRole('button',{name:'确认安排车辆'})});
   await form.locator('select[name=route_id]').selectOption('1');if(stage==='form'){await form.locator('input[name=count]').fill('12');assert.equal(await form.getByRole('button',{name:'确认安排车辆'}).isDisabled(),true);
   await form.locator('input[name=count]').fill('13');assert.equal(await form.getByRole('button',{name:'确认安排车辆'}).isEnabled(),true);
   assert.match(await form.locator('.fleet-allocation-summary').innerText(),/520.00/);
   await page.screenshot({path:process.env.TEMP+'/grain-fleet-form.png',fullPage:true});
   }else{const response=page.waitForResponse(r=>r.url().endsWith('/api/transport-plans')&&r.request().method()==='POST');await form.getByRole('button',{name:'确认安排车辆'}).click();const saved=await response;assert.equal(saved.status(),200);assert.equal((await saved.json()).data.vehicle_count,2);await page.getByRole('heading',{name:/已安排 2 辆车/}).waitFor();}
  }else{
   await row.getByRole('button',{name:'查看车队（13辆）'}).click();assert.equal(await page.getByRole('button',{name:'定位并追踪该车',exact:true}).count(),13);
   await page.screenshot({path:process.env.TEMP+'/grain-fleet-assigned.png',fullPage:true});
  }
  assert.equal((await page.locator('#page').innerText()).includes('nullnull'),false);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
