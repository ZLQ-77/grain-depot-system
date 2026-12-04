import { HttpError } from '../../shared/http.js';
import { wgs84ToGcj02, gcj02ToWgs84 } from '../../shared/coordinates.js';

const radians = Math.PI / 180;
export const NAVIGATION_NOTE = '高德普通驾车规划，未核验货车限高限重；车辆坐标为演示模拟或人工补录。';
export const validPoint = point => Array.isArray(point) && point.length===2 && point.every(Number.isFinite) && Math.abs(point[0])<=180 && Math.abs(point[1])<=90;
export function distanceMeters(start,end) {
  const latitude=Math.sin((end[1]-start[1])*radians/2), longitude=Math.sin((end[0]-start[0])*radians/2);
  const square=latitude**2+Math.cos(start[1]*radians)*Math.cos(end[1]*radians)*longitude**2;
  return 12742000*Math.asin(Math.sqrt(Math.min(1,square)));
}
export function measurePath(points) {
  if(!Array.isArray(points)||points.length<2||!points.every(validPoint))throw new Error('道路折线无效');
  const cumulative=[0];
  for(let index=1;index<points.length;index++)cumulative.push(cumulative.at(-1)+distanceMeters(points[index-1],points[index]));
  if(!(cumulative.at(-1)>0))throw new Error('道路折线无有效长度');
  return cumulative;
}
export function pointAt(points,cumulative,fraction) {
  if(fraction<=0)return points[0];if(fraction>=1)return points.at(-1);
  const distance=cumulative.at(-1)*fraction;
  let low=1,high=cumulative.length-1;
  while(low<high){const middle=(low+high)>>1;if(cumulative[middle]<distance)low=middle+1;else high=middle;}
  const ratio=(distance-cumulative[low-1])/(cumulative[low]-cumulative[low-1]);
  return points[low-1].map((value,index)=>value+(points[low][index]-value)*ratio);
}
export function distanceFromPath(point,path) {
  const lonScale=111195*Math.cos(point[1]*radians),latScale=111195;
  let shortest=Infinity;
  for(let index=1;index<path.length;index++){
    const [ax,ay]=[(path[index-1][0]-point[0])*lonScale,(path[index-1][1]-point[1])*latScale];
    const [dx,dy]=[(path[index][0]-path[index-1][0])*lonScale,(path[index][1]-path[index-1][1])*latScale];
    const squared=dx*dx+dy*dy;
    const fraction=squared?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/squared)):0;
    shortest=Math.min(shortest,Math.hypot(ax+fraction*dx,ay+fraction*dy));
  }
  return shortest;
}

export function parseDrivingPlan(payload,from,to) {
  const path=payload?.route?.paths?.[0],distance=Number(path?.distance),duration=Number(path?.cost?.duration);
  if(String(payload?.status)!=='1'||String(payload?.infocode)!=='10000'||!(distance>=1&&distance<=1e7)||!(duration>=1&&duration<=1e7))throw new Error('道路规划未返回有效里程和耗时');
  const coordinates=[];
  for(const step of path.steps||[]){
    if(typeof step.polyline!=='string')throw new Error('道路步骤缺少折线');
    for(const pair of step.polyline.split(';')){
      const values=pair.split(',');
      const point=values.map(value=>value.trim()?Number(value):NaN);
      if(!validPoint(point))throw new Error('道路坐标无效');
      const {lng,lat}=gcj02ToWgs84(...point);
      const previous=coordinates.at(-1);
      if(!previous||previous[0]!==lng||previous[1]!==lat)coordinates.push([lng,lat]);
      if(coordinates.length>30000)throw new Error('道路折线超过项目限制');
    }
  }
  measurePath(coordinates);
  if(distanceMeters(coordinates[0],from)>3000||distanceMeters(coordinates.at(-1),to)>3000)throw new Error('道路折线与实际调拨方向不符');
  return {coordinates,distance_m:distance,duration_sec:Math.round(duration),planned_at:new Date().toISOString(),source:'高德道路规划'};
}

const cache=new Map();
let nextManualRequest=0;
export async function planDriving(from,to,{manual=false}={}) {
  if(!validPoint(from)||!validPoint(to))throw new HttpError(409,'起点或终点坐标无效');
  const apiKey=process.env.TRAFFIC_API_KEY?.trim();
  if(!apiKey)throw new HttpError(503,'未配置高德道路规划，无法计算行程');
  const base=process.env.TRAFFIC_API_BASE||'https://restapi.amap.com/v5/direction/driving';
  const cacheKey=JSON.stringify([base,from,to]);
  const now=Date.now();
  const saved=cache.get(cacheKey);
  if(saved?.expires>now)return saved.result;
  if(manual&&now<nextManualRequest)throw new HttpError(503,'道路估算限频，请稍后重试');
  if(manual)nextManualRequest=now+1000;
  for(const [key,item] of cache)if(item.expires<=now)cache.delete(key);
  if(cache.size>=128)cache.delete(cache.keys().next().value);
  const result=Promise.resolve().then(async()=>{
    try{
      const url=new URL(base);
      const encode=point=>{const {lng,lat}=wgs84ToGcj02(...point);return `${lng.toFixed(6)},${lat.toFixed(6)}`;};
      for(const [key,value] of Object.entries({key:apiKey,origin:encode(from),destination:encode(to),show_fields:'cost,polyline'}))url.searchParams.set(key,value);
      const response=await fetch(url,{signal:AbortSignal.timeout(4500)});
      if(!response.ok)throw new Error('道路规划调用失败');
      return parseDrivingPlan(await response.json(),from,to);
    }catch{
      const entry=cache.get(cacheKey);if(entry?.result===result)entry.expires=Date.now()+30000;
      throw new HttpError(503,'高德道路规划不可用或未返回有效道路折线');
    }
  });
  cache.set(cacheKey,{result,expires:now+300000});
  return result;
}
