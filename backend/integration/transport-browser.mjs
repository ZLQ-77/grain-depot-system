import assert from 'node:assert/strict';

export async function verifyTransportBrowser(base,username,password) {
 const {chromium}=await import(process.env.GPS_PLAYWRIGHT_MODULE);
 const browser=await chromium.launch({executablePath:process.env.GPS_CHROME_PATH||undefined,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:950}});
  const errors=[];
  const trackingRequests=[];
  const trackRequest=request=>{
   const pathname=new URL(request.url()).pathname;
   if(/^\/api\/transport-tasks\/\d+$/.test(pathname)||pathname==='/api/gps/locations')trackingRequests.push(request.url());
  };
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',trackRequest);
  await page.goto(base+'/console.html');
  await page.locator('#login [name=username]').fill(username);
  await page.locator('#login [name=password]').fill(password);
  await page.locator('#login button[type=submit]').click();
  async function openPage(id){
   const button=page.locator(`#nav [data-id="${id}"]`);
   await button.waitFor({state:'attached'});
   if(!await button.isVisible())await button.locator('xpath=../..').locator('button.nav-group-head').click();
   await button.click();
  }
  await openPage('gis');
  const directory=page.locator('.gis-directory');
  assert.equal(await directory.locator('.gis-directory-routes').evaluate(element=>element.open),false);
  await directory.getByRole('button',{name:'定位并追踪车辆'}).first().click();
  await page.getByRole('heading',{name:'在途运输详情'}).waitFor();
  const detail=page.locator('.gis-details');
  await detail.getByText('模拟定位',{exact:true}).waitFor();
  await detail.getByText('规划线路剩余',{exact:true}).waitFor();
  await detail.getByText('演示倒计时',{exact:true}).waitFor();
  await page.locator('.gis-tracked-vehicle').waitFor();
  const selectedTitle=await page.locator('.gis-tracked-vehicle').getAttribute('title');
  assert.equal(await page.locator('.gis-map .leaflet-marker-icon').evaluateAll((markers,title)=>markers.filter(marker=>marker.title===title).length,selectedTitle.replace(/^已选中：/,'')),0);
  await page.locator('.leaflet-overlay-pane path[stroke="#48baff"]').waitFor();
  await page.locator('.leaflet-overlay-pane path[stroke="#ffb953"]').waitFor();
  await directory.locator('.gis-depot-item').first().waitFor();
  await detail.getByRole('button',{name:'暂停地图跟随'}).click();
  await page.waitForRequest(request=>new URL(request.url()).searchParams.has('after_location_id'));
  await detail.getByRole('button',{name:'开启地图跟随'}).waitFor();
  await detail.getByRole('button',{name:'返回粮库详情'}).click();
  await page.getByRole('heading',{name:'粮库详情'}).waitFor();
  await directory.getByRole('button',{name:'定位并追踪车辆'}).first().click();
  await detail.getByText('模拟定位',{exact:true}).waitFor();
  await openPage('stocktakes');
  await page.locator('.gis-map').waitFor({state:'detached'});
  const count=trackingRequests.length;
  await new Promise(resolve=>setTimeout(resolve,3300));
  assert.equal(trackingRequests.length,count,'切页后不能继续轮询轨迹');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
