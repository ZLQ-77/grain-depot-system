import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOverview, parseTime } from '../src/modules/gis/service.js';
import { demoSnapshot } from '../src/data/demo.js';
const snapshot=()=>structuredClone(demoSnapshot);
test('默认正常粮库与库存汇总，维护中粮库不计入',()=>{
  const data=buildOverview(snapshot());
  assert.equal(data.summary.depot_count,3);
  assert.equal(data.summary.stock_quantity,27000);
  assert.equal(data.summary.available_quantity,25600);
  assert.equal(data.routes.length,2);
});
test('地区筛选影响粮库及路线，不误筛全局车辆',()=>{
  const data=buildOverview(snapshot(),{area_code:'4201'});
  assert.equal(data.depots.length,1); assert.equal(data.routes.length,0); assert.equal(data.vehicles.length,2);
});
test('异常坐标保留列表并给出warning；无库存、无粮情返回空值',()=>{
  const input=snapshot(); input.depots[3].longitude=null;
  const data=buildOverview(input,{status:'全部'});
  const row=data.depots.find(row=>row.depot_id==='4');
  assert.equal(row.coordinate_valid,false); assert.deepEqual(row.inventory,[]); assert.equal(row.latest_iot,null);
  assert.equal(data.warnings.length,1);
});
test('同一车辆多个定位仅取最新；同时间取最大ID，定位过期判断',()=>{
  const input=snapshot();
  input.locations.push({...input.locations[0],location_id:'3',longitude:115});
  const data=buildOverview(input);
  assert.equal(data.vehicles[0].latest_location.location_id,'3');
  assert.equal(data.vehicles[0].is_stale,false); assert.equal(data.vehicles[1].is_stale,true);
});
test('无定位车辆保留且标记过期；关联异常粮情不进入最新值',()=>{
  const input=snapshot(); input.locations=[];
  input.iot[0].data_status='关联异常';
  const data=buildOverview(input);
  assert.equal(data.vehicles[0].latest_location,null); assert.equal(data.vehicles[0].is_stale,true);
  assert.equal(data.depots[0].latest_iot,null);
});
test('MySQL无时区时间明确按北京时间解析；非法筛选返回400',()=>{
  assert.equal(parseTime('2026-11-30 08:00:00'),Date.parse('2026-11-30T00:00:00Z'));
  assert.throws(()=>buildOverview(snapshot(),{status:'非法'}),error=>error.status===400);
  assert.throws(()=>buildOverview(snapshot(),{area_code:'abc'}),error=>error.status===400);
});
