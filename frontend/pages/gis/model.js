// 接口使用 WGS84 [经度,纬度]，Leaflet 使用 [纬度,经度]。
export function latLng(row) {
  if (!row || row.longitude == null || row.latitude == null || row.longitude === '' || row.latitude === '') return null;
  const lng = Number(row.longitude), lat = Number(row.latitude);
  return Number.isFinite(lng) && Number.isFinite(lat) && lng >= 73 && lng <= 136 && lat >= 18 && lat <= 54 ? [lat,lng] : null;
}
export function routePoints(route) {
  const points = route.coordinates;
  if (!Array.isArray(points) || points.length < 2) return [];
  const converted = points.map(p => Array.isArray(p) ? latLng({longitude:p[0],latitude:p[1]}) : null);
  return converted.every(Boolean) ? converted : [];
}
export function depotTone(status) {
  return ({正常:'normal',维护中:'maintenance',停用:'disabled'})[status] || 'unknown';
}
export function locationState(vehicle) {
  if (!latLng(vehicle.latest_location) || vehicle.coordinate_valid === false) return '无有效定位';
  return vehicle.is_stale ? '定位已过期' : '最近定位';
}
export function number(value) {
  return value == null || value === '' || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('zh-CN',{maximumFractionDigits:2});
}
export function time(value) {
  if (!value) return '暂无记录';
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value.replace(' ','T') + '+08:00';
  const date = new Date(normalized);
  return Number.isFinite(+date) ? date.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '时间无效';
}

function finiteNonnegative(value) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0) return null;
  return Number(value);
}
// 吨数口径：当前库存 / 额定总库容。未知值不伪装成0%，超过100%保留真实比例。
export function utilization(depot) {
  const capacity=finiteNonnegative(depot?.total_capacity), stock=finiteNonnegative(depot?.stock_quantity);
  if(capacity===null || capacity===0 || stock===null || !Array.isArray(depot?.inventory) || !depot.inventory.length) return null;
  return stock/capacity*100;
}
export function overallUtilization(depots) {
  if(!depots.length || depots.some(depot=>utilization(depot)===null)) return null;
  const capacity=depots.reduce((sum,depot)=>sum+Number(depot.total_capacity),0);
  return depots.reduce((sum,depot)=>sum+Number(depot.stock_quantity),0)/capacity*100;
}
export function inventoryShares(rows) {
  const normalized=rows.map(row=>({...row, value:finiteNonnegative(row.stock_quantity)}));
  const total=normalized.reduce((sum,row)=>sum+(row.value??0),0);
  return normalized.map(({value,...row})=>({...row,share:value===null||!total?0:value/total*100}));
}
