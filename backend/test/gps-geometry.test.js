import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceFromPath, measurePath, parseDrivingPlan, pointAt } from '../src/modules/gps/geometry.js';
import { wgs84ToGcj02 } from '../src/shared/coordinates.js';

test('沿折线按累计距离插值，而不是按坐标序号移动',()=>{
 const path=[[114,30],[114.001,30],[114.01,30]];
 const cumulative=measurePath(path);
 assert.ok(cumulative[1]<cumulative[2]/2);
 const [longitude,latitude]=pointAt(path,cumulative,0.5);
 assert.ok(Math.abs(longitude-114.005)<0.000001);assert.equal(latitude,30);
 assert.ok(distanceFromPath([114.005,30.02],path)>2000);
});

test('道路快照要求完整折线、正确方向和实际里程耗时',()=>{
 const from=[114,30],to=[113,30];
 const points=[from,[113.5,30.02],to].map(point=>{
  const {lng,lat}=wgs84ToGcj02(...point);return `${lng},${lat}`;
 });
 const response=polyline=>({status:'1',infocode:'10000',route:{paths:[{distance:'120000',cost:{duration:'7200'},steps:[{polyline}]}]}});
 const plan=parseDrivingPlan(response(points.join(';')),from,to);
 assert.equal(plan.distance_m,120000);assert.equal(plan.duration_sec,7200);
 assert.ok(Math.abs(plan.coordinates[0][0]-from[0])<0.0001);
 assert.throws(()=>parseDrivingPlan(response([...points].reverse().join(';')),from,to),/方向/);
 assert.throws(()=>parseDrivingPlan(response(null),from,to),/缺少折线/);
 assert.throws(()=>parseDrivingPlan(response(`${points[0]};,;${points[2]}`),from,to),/坐标/);
});
