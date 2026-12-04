import { HttpError } from '../../shared/http.js';
export function parseTime(value) {
  if (!value) return NaN;
  return Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value.replace(' ', 'T') + '+08:00');
}
export function validCoordinate(row) {
  return row.longitude !== null && row.latitude !== null && row.longitude !== '' && row.latitude !== '' &&
    Number.isFinite(Number(row.longitude)) && Number.isFinite(Number(row.latitude)) &&
    Number(row.longitude) >= 73 && Number(row.longitude) <= 136 &&
    Number(row.latitude) >= 18 && Number(row.latitude) <= 54;
}
function latest(rows, groupKey, timeKey, idKey) {
  const result = new Map();
  for (const row of rows) {
    if (!Number.isFinite(parseTime(row[timeKey]))) continue;
    const previous = result.get(String(row[groupKey]));
    if (!previous || parseTime(row[timeKey]) > parseTime(previous[timeKey]) ||
      (parseTime(row[timeKey]) === parseTime(previous[timeKey]) && BigInt(row[idKey]) > BigInt(previous[idKey])))
      result.set(String(row[groupKey]), row);
  }
  return result;
}
export function buildOverview(snapshot, query = {}, now = Date.now()) {
  if (query.status !== undefined && typeof query.status !== 'string') throw new HttpError(400, 'status 必须为单个字符串');
  if (query.area_code !== undefined && typeof query.area_code !== 'string') throw new HttpError(400, 'area_code 必须为单个字符串');
  const status = query.status || '正常';
  if (!['全部','正常','维护中','停用'].includes(status)) throw new HttpError(400, 'status 必须为 全部/正常/维护中/停用');
  if (query.area_code && !/^\d{2,6}$/.test(query.area_code)) throw new HttpError(400, 'area_code 必须为2至6位地区编码前缀');
  const iot = latest(snapshot.iot.filter(row => row.data_status !== '关联异常'), 'depot_id','collect_time','iot_id');
  const weather = latest(snapshot.weather,'area_code','collect_time','weather_id');
  for(const item of snapshot.externalSnapshots||[]){if(item.kind!=='weather'||Number(item.available)!==1)continue;try{const data=typeof item.payload==='string'?JSON.parse(item.payload):item.payload;const depot=snapshot.depots.find(d=>String(d.depot_id)===String(item.depot_id));if(depot&&data?.available===true)weather.set(String(depot.area_code),{...data,collect_time:data.observed_at||item.update_time});}catch{}}
  const materials = new Map(snapshot.materials.map(row => [row.material_id,row]));
  const depots = snapshot.depots.filter(row => (status === '全部' || row.status === status) &&
    (!query.area_code || row.area_code.startsWith(query.area_code))).map(row => {
      const inventory = snapshot.inventories.filter(item => item.depot_id === row.depot_id).map(item => ({
        ...item, material_name:materials.get(item.material_id)?.material_name || '未知物资', unit:materials.get(item.material_id)?.unit || '吨'
      }));
      return { ...row, coordinate_valid:validCoordinate(row), inventory,
        warehouses:(snapshot.warehouses||[]).filter(w=>w.depot_id===row.depot_id).map(w=>({...w,stock_quantity:inventory.filter(i=>i.warehouse_id===w.warehouse_id).reduce((n,i)=>n+Number(i.stock_quantity),0)})),
        stock_quantity:inventory.reduce((sum,item) => sum + Number(item.stock_quantity),0),
        available_quantity:inventory.reduce((sum,item) => sum + Number(item.available_quantity),0),
        latest_iot:iot.get(row.depot_id) || null, latest_weather:weather.get(row.area_code) || null,
        inventory_message:inventory.length ? null : '暂无库存数据' };
    });
  const selectedIds = new Set(depots.map(row => row.depot_id));
  const coordinates = new Map(snapshot.depots.map(row => [row.depot_id,row]));
  const positions = latest(snapshot.locations,'vehicle_id','update_time','location_id');
  const vehicles = snapshot.vehicles.map(vehicle => {
    const location = positions.get(vehicle.vehicle_id) || null;
    const stale = !location || now - parseTime(location.update_time) > 24 * 3600000;
    return { ...vehicle, latest_location:location, is_stale:stale,
      coordinate_valid:!!location && validCoordinate(location), location_message:!location ? '暂无定位数据' : stale ? '定位已超过24小时' : '最近定位' };
  });
  // 基础联系网络独立于运输任务；已登记路线（含反向及封闭状态）优先。
  const networkRoutes = snapshot.routes.filter(row => selectedIds.has(row.start_depot_id) && selectedIds.has(row.end_depot_id));
  const pairKey = (a,b) => JSON.stringify([String(a),String(b)].sort());
  const registeredPairs = new Set(networkRoutes.map(row => pairKey(row.start_depot_id,row.end_depot_id)));
  for (let i=0;i<depots.length;i++) {
    for (let j=i+1;j<depots.length;j++) {
      const start=depots[i],end=depots[j],key=pairKey(start.depot_id,end.depot_id);
      if (registeredPairs.has(key)) continue;
      networkRoutes.push({route_id:'schematic:'+key,
        route_name:start.depot_name+'—'+end.depot_name,
        start_depot_id:start.depot_id,end_depot_id:end.depot_id,
        route_status:'待登记',distance_km:null,is_schematic_connection:true,
        remark:'粮库间示意连接，运输路线及道路里程待登记'});
      registeredPairs.add(key);
    }
  }
  const routes = networkRoutes.map(row => {
    const start = coordinates.get(row.start_depot_id);
    const end = coordinates.get(row.end_depot_id);
    return { ...row, geometry_type:'schematic', coordinates:start && end && validCoordinate(start) && validCoordinate(end)
      ? [[Number(start.longitude),Number(start.latitude)],[Number(end.longitude),Number(end.latitude)]] : [] };
  });
  return {
    generated_at:new Date(now).toISOString(), coordinate_system:'WGS84',
    summary:{ depot_count:depots.length, stock_quantity:depots.reduce((sum,row) => sum + row.stock_quantity,0),
      available_quantity:depots.reduce((sum,row) => sum + row.available_quantity,0), vehicle_count:vehicles.length, route_count:routes.length },
    depots, vehicles, routes,
    warnings:depots.filter(row => !row.coordinate_valid).map(row => ({ depot_id:row.depot_id, message:'坐标异常，无法定位' })),
    notes:['粮库按地区及状态筛选；车辆未建立区域归属，返回全局车辆。','坐标校验使用中国大陆近似包围框，非精确行政边界。','路线为起终点示意连线，不是导航规划。']
  };
}
