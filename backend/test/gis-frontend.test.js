import test from 'node:test';
import assert from 'node:assert/strict';
import {latLng,routePoints,locationState,time,utilization,overallUtilization,inventoryShares} from '../../frontend/pages/gis/model.js';
import {buildOverview} from '../src/modules/gis/service.js';
import {demoSnapshot} from '../src/data/demo.js';

test('GIS界面消费真实聚合结构，正确交换经纬度并保持路线端点一致',()=>{
 const overview=buildOverview(structuredClone(demoSnapshot),{status:'全部'});
 for(const depot of overview.depots) {
  assert.deepEqual(latLng(depot),[Number(depot.latitude),Number(depot.longitude)]);
 }
 for(const route of overview.routes) {
  const start=overview.depots.find(d=>d.depot_id===route.start_depot_id);
  const end=overview.depots.find(d=>d.depot_id===route.end_depot_id);
  assert.deepEqual(routePoints(route),[latLng(start),latLng(end)]);
 }
});

test('GIS不将缺失坐标变为零点，也不绘制不完整路线，过期位置保留明确标记',()=>{
 for(const point of [null,{}, {longitude:null,latitude:30},{longitude:'',latitude:30},{longitude:114,latitude:'bad'},{longitude:30,latitude:114}])
  assert.equal(latLng(point),null);
 assert.deepEqual(routePoints({coordinates:[[114,30],[]]}),[]);
 assert.deepEqual(routePoints({coordinates:[]}),[]);
 assert.equal(locationState({latest_location:null}),'无有效定位');
 assert.equal(locationState({latest_location:{longitude:114,latitude:30},is_stale:true}),'定位已过期');
 assert.equal(locationState({latest_location:{longitude:114,latitude:30},is_stale:false}),'最近定位');
});

test('GIS时间对MySQL无时区值与等价ISO时间采用一致北京时间显示',()=>{
 assert.equal(time('2026-11-30 08:00:00'),time('2026-11-30T00:00:00Z'));
 assert.equal(time(null),'暂无记录');
});

test('库容利用率保留未知与超容状态，汇总按容量加权而不是百分比平均',()=>{
 const depot=(stock,capacity)=>({stock_quantity:stock,total_capacity:capacity,inventory:[{}]});
 assert.equal(utilization(depot(0,100)),0);
 assert.equal(utilization(depot(120,100)),120);
 assert.equal(utilization(depot(10,0)),null);
 assert.equal(utilization({...depot(10,100),inventory:[]}),null);
 assert.equal(utilization(depot(null,100)),null);
 assert.equal(overallUtilization([depot(50,100),depot(0,300)]),12.5);
 assert.equal(overallUtilization([]),null);
 assert.equal(overallUtilization([depot(10,100),depot(10,null)]),null);
});
test('库存结构为真实库存占比，零库存不产生NaN',()=>{
 assert.deepEqual(inventoryShares([{stock_quantity:30},{stock_quantity:70}]).map(row=>row.share),[30,70]);
 assert.deepEqual(inventoryShares([{stock_quantity:0}]).map(row=>row.share),[0]);
});
