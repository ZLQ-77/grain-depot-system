// 3号：外部数据接入（组长2026-12-02调研口径）。
// 天气：Open-Meteo 公开API，无需key，真实坐标请求。
// 路况：高德路径规划2.0（v5/direction/driving），内部路线→起终点粮库坐标→真实规划+分段路况→统一字段。
//       百度道路实时路况为备选（仅留适配位，未取得AK前不接入）。
//       关键约束：普通驾车规划≠货车导航（未考虑限高限重）；失败不默认畅通；不覆盖人工临时封闭。
// 粮价：本轮不接实时API，采用"公开报价＋审核录入"，字段与来源在 market-price/service.js。
// 统一约定：返回来源、更新时间、可用/失败状态；失败时available=false，绝不伪造实时值。
import { HttpError } from '../../shared/http.js';
import { convertPointString, gcj02ToWgs84, wgs84ToGcj02 } from '../../shared/coordinates.js';

const REQUEST_TIMEOUT_MS = 4000;
const TRAFFIC_CACHE_MS = 5 * 60 * 1000; // 组长建议：每条路线缓存5分钟
const REFRESH_MIN_INTERVAL_MS = 30 * 1000; // 强制刷新最小间隔，避免绕过缓存耗尽 Key 额度

// 内存缓存：route_id -> { value, cachedAt }。仅缓存在进程内，重启失效。
const trafficCache = new Map();
// 强制刷新限频：route_id -> 上次强刷时间戳。
const lastRefreshAt = new Map();

function env(name, fallback = '') {
  return (process.env[name] ?? fallback).trim();
}

function isoNow() {
  return new Date().toISOString();
}

function toNumber(value) {
  if(value===null||value===undefined||value==='')return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const weatherCodes = new Set([0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]);

export function weatherRiskFields(data) {
  const read = value => typeof value === 'number' || (typeof value === 'string' && value.trim()) ? toNumber(value) : null;
  const weather_code = read(data.raw?.weather_code ?? data.weather_type);
  const rainfall = read(data.rainfall), wind_speed = read(data.wind_speed);
  if (!weatherCodes.has(weather_code) || rainfall == null || rainfall < 0 || wind_speed == null || wind_speed < 0) return null;
  return { weather_code, rainfall, wind_speed };
}

async function fetchJson(url, { timeout = REQUEST_TIMEOUT_MS, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal: controller.signal, headers });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

// 天气来源：Open-Meteo（公开、无需key，坐标来自三点位粮库）。
export async function fetchWeather(depot, { now = Date.now() } = {}) {
  const base = env('WEATHER_API_BASE', 'https://api.open-meteo.com/v1/forecast');
  const latitude = Number(depot.latitude);
  const longitude = Number(depot.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
    throw new HttpError(422, '粮库缺少有效的经纬度，无法获取天气');
  const url = base + '?latitude=' + encodeURIComponent(latitude) + '&longitude=' + encodeURIComponent(longitude)
    + '&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code'
    + '&timezone=Asia%2FShanghai';
  const data = await fetchJson(url);
  const current = data?.current || {};
  if(toNumber(current.temperature_2m)===null||!current.time)throw new Error('天气服务未返回有效采样');
  if (!weatherRiskFields({ raw: { weather_code: current.weather_code }, rainfall: current.precipitation, wind_speed: current.wind_speed_10m })) {
    throw new Error('天气观测缺少有效的天气代码、降雨量或风速，无法判断风险');
  }
  return {
    depot_id: String(depot.depot_id),
    area_code: String(depot.area_code || ''),
    condition:({0:'晴',1:'大致晴朗',2:'多云',3:'阴'})[current.weather_code]||'天气代码 '+String(current.weather_code??'未知'),source:'Open-Meteo',observed_at:current.time?new Date(current.time+'+08:00').toISOString():null,status:'fresh',
    weather_type: String(current.weather_code ?? ''),
    temperature: toNumber(current.temperature_2m),
    humidity: toNumber(current.relative_humidity_2m),
    rainfall: toNumber(current.precipitation),
    wind_speed: toNumber(current.wind_speed_10m),
    collect_time: current.time ? new Date(current.time + '+08:00').toISOString() : isoNow(),
    data_source: 'Open-Meteo',
    available: true,
    update_time: isoNow(),
    raw: { weather_code: current.weather_code ?? null }
  };
}

// ---------- 路况：高德路径规划2.0 适配层 ----------
// 高德 tmcs.status 为阶段路况描述；综合状态取最严重的一段。
const SEGMENT_SEVERITY = { '严重拥堵': 4, '拥堵': 3, '缓行': 2, '畅通': 1, '未知': 0 };
const SEVERITY_ORDER = ['未知', '畅通', '缓行', '拥堵', '严重拥堵'];

// 系统坐标为 WGS84，高德 Web 服务要求 GCJ02：请求前转换，避免路线偏移。
function coordinate(depot, label) {
  const lng = Number(depot?.longitude);
  const lat = Number(depot?.latitude);
  if (!Number.isFinite(lng) || !Number.isFinite(lat))
    throw new HttpError(422, label + '缺少有效经纬度，无法请求路况规划');
  const gcj = wgs84ToGcj02(lng, lat);
  return gcj.lng.toFixed(6) + ',' + gcj.lat.toFixed(6);
}

// 高德返回 -> 系统统一字段。普通驾车规划结果，明确标注未考虑货车限高限重。
export function normalizeTraffic(data, { route, startDepot, endDepot, now = isoNow() } = {}) {
  const path = data?.route?.paths?.[0] || data?.route || {};
  const segments = (Array.isArray(path.steps)?path.steps.flatMap(step=>Array.isArray(step.tmcs)?step.tmcs:step.tmcs?[step.tmcs]:[]):Array.isArray(path.tmcs)?path.tmcs:[]).map(segment => ({
    status: String(segment.tmc_status || segment.status || '未知'),
    direction: String(segment.direction || ''),
    distance_m: toNumber(segment.tmc_distance ?? segment.distance),
    // 高德 polyline 为 GCJ02，转回系统 WGS84 后再给前端叠加地图。
    polyline_wgs84: segment.polyline ? parseAmapPolyline(segment.polyline) : null
  }));
  let worst = 0;
  for (const segment of segments) worst = Math.max(worst, SEGMENT_SEVERITY[segment.status] ?? 0);
  const status = segments.length ? SEVERITY_ORDER[worst] : '未知';
  const distanceM = toNumber(path.distance);
  const durationS = toNumber(path.cost?.duration);
  return {
    route_id: String(route.route_id),
    start_depot_id: String(route.start_depot_id ?? startDepot?.depot_id ?? ''),
    end_depot_id: String(route.end_depot_id ?? endDepot?.depot_id ?? ''),
    status,
    // 人工状态与供应商状态分别保留，方便解释两者差异；本条为供应商数据。
    manual_status: null,
    manual_reason: null,
    supplier_status: status,condition:status,source:'高德路径规划2.0',observed_at:now,
    congestion_index: null,
    distance_km: distanceM === null ? null : Number((distanceM / 1000).toFixed(2)),
    duration_min: durationS === null ? null : Number((durationS / 60).toFixed(2)),
    segments,
    // 坐标统一为系统 WGS84：高德返回的坐标转回后再叠加地图，避免路线偏移。
    origin_wgs84: depotPoint(startDepot),
    destination_wgs84: depotPoint(endDepot),
    coordinate_system: 'WGS84',
    description: segments.length ? segments.map(s => s.status).filter((v, i, a) => a.indexOf(v) === i).join('、') : '无分段路况数据',
    data_source: '高德路径规划2.0',
    navigation_note: '普通驾车规划结果，未考虑货车限高限重',
    available: true,
    update_time: now
  };
}

// 粮库坐标本身即系统 WGS84，直接输出供地图叠加；高德返回的 GCJ02 点位若需叠加，
// 必须先经 gcj02ToWgs84 转回（见 parseAmapPolyline），切勿把 WGS84 粮库点再反解一次。
function depotPoint(depot) {
  if (!depot) return null;
  const lng = Number(depot.longitude), lat = Number(depot.latitude);
  return Number.isFinite(lng) && Number.isFinite(lat) ? { longitude: lng, latitude: lat } : null;
}

// 高德分段返回的 GCJ02 折线点位串 → 系统 WGS84，避免路线叠加偏移。
export function parseAmapPolyline(value) {
  if (!value) return null;
  return String(value).split(';').map(point => {
    const converted = convertPointString(point, gcj02ToWgs84);
    if (!converted) return null;
    const [lng, lat] = converted.split(',').map(Number);
    return { longitude: lng, latitude: lat };
  }).filter(Boolean);
}

// 人工临时封闭：这是人工维护状态，外部API不得覆盖；返回为可用但来源标注"人工维护"。
export function manualTraffic(route) {
  return {
    route_id: String(route.route_id),
    start_depot_id: String(route.start_depot_id ?? ''),
    end_depot_id: String(route.end_depot_id ?? ''),
    status:'临时封闭',condition:'临时封闭',source:'人工维护',observed_at:isoNow(),
    // 人工状态与供应商状态分别保留：本条只有人工结论，供应商状态为空。
    manual_status: '临时封闭',
    manual_reason: String(route.remark || '人工维护的临时封闭状态'),
    supplier_status: null,
    congestion_index: null,
    distance_km: toNumber(route.distance_km),
    duration_min: null,
    segments: [],
    origin_wgs84: depotPoint({ longitude: route.start_longitude, latitude: route.start_latitude }),
    destination_wgs84: depotPoint({ longitude: route.end_longitude, latitude: route.end_latitude }),
    coordinate_system: 'WGS84',
    description: String(route.remark || '人工维护的临时封闭状态'),
    data_source: '人工维护',
    navigation_note: '人工临时封闭，未请求外部路况',
    available: true,
    update_time: isoNow()
  };
}

function cacheGet(routeId, now) {
  const entry = trafficCache.get(String(routeId));
  if (!entry) return null;
  if (now - entry.cachedAt > TRAFFIC_CACHE_MS) { trafficCache.delete(String(routeId)); return null; }
  return entry.value;
}

function cachePut(routeId, value, now) {
  trafficCache.set(String(routeId), { value, cachedAt: now });
}

// 供测试清理缓存与限频记录。
export function clearTrafficCache() { trafficCache.clear(); lastRefreshAt.clear(); }

export function clearTrafficRouteCache(routeId) {
  for (const entries of [trafficCache, lastRefreshAt]) {
    for (const key of entries.keys()) if (key.startsWith(`${routeId}|`)) entries.delete(key);
  }
}

// 路况主入口：route 需含 start/end_depot_id；startDepot/endDepot 由调用方从快照查好传入（含经纬度）。
// refresh=true 时跳过缓存强制请求，但受最小间隔限频保护，避免绕过缓存耗尽 Key 额度。
export async function fetchTraffic(route, { startDepot, endDepot, nowMs = Date.now(), refresh = false } = {}) {
  // 人工临时封闭优先：不请求外部API，避免覆盖人工状态。
  if (route.route_status === '废弃') return unavailable('traffic', { route_id: String(route.route_id) }, '路线已废弃，不再采集路况');
  if (route.route_status === '临时封闭') return manualTraffic(route);
  const cacheKey = [route.route_id,startDepot?.longitude,startDepot?.latitude,endDepot?.longitude,endDepot?.latitude,env('TRAFFIC_API_BASE')].join('|');
  if (refresh) {
    const last = lastRefreshAt.get(cacheKey);
    if (Number.isFinite(last) && nowMs - last < REFRESH_MIN_INTERVAL_MS) {
      const cached = cacheGet(cacheKey, nowMs);
      if (cached) return { ...cached, cached: true, refresh_throttled: true };
      // 无缓存且强刷过频：不发起外部请求，明确返回限频降级，绝不伪造路况。
      const error = new Error('强制刷新过于频繁，请间隔 ' + (REFRESH_MIN_INTERVAL_MS / 1000) + ' 秒后重试');
      error.throttled = true;
      throw error;
    }
  } else {
    const cached = cacheGet(cacheKey, nowMs);
    if (cached) return { ...cached, cached: true };
  }
  const base = env('TRAFFIC_API_BASE', 'https://restapi.amap.com/v5/direction/driving');
  const key = env('TRAFFIC_API_KEY');
  if (!key) {
    const error = new Error('未配置 TRAFFIC_API_KEY，无法请求高德路径规划2.0');
    error.external = true;
    throw error;
  }
  const origin = coordinate(startDepot, '起点粮库');
  const destination = coordinate(endDepot, '终点粮库');
  const query = new URLSearchParams();
  query.set('key', key);
  query.set('origin', origin);
  query.set('destination', destination);
  query.set('show_fields', 'cost,tmcs');
  const url = base + (base.includes('?') ? '&' : '?') + query.toString();
  const data = await fetchJson(url);
  // 高德业务状态码：status=1 且 infocode=10000 才算成功。
  if (String(data.status) !== '1' || String(data.infocode) !== '10000')
    throw new Error('高德路径规划返回失败：' + String(data.info || data.infocode || '未知错误'));
  const paths=data?.route?.paths;
  if(!Array.isArray(paths)||!paths.length||!(Number(paths[0].distance)>0)||!(Number(paths[0].cost?.duration)>0))throw new Error('高德未返回有效规划路径');
  const value = normalizeTraffic(data, { route, startDepot, endDepot, now: isoNow() });
  cachePut(cacheKey, value, nowMs);
  if (refresh) lastRefreshAt.set(cacheKey, nowMs);
  return { ...value, cached: false };
}

// 百度道路实时路况：备选方案，未取得服务端AK前不接入。保留导出以便后续扩展。
export async function fetchTrafficBaidu() {
  const error = new Error('百度道路实时路况为备选方案，尚未取得服务端AK，未接入');
  error.external = true;
  throw error;
}

// 粮价：本轮按组长口径改为"公开报价＋审核录入"，不再请求实时API。
// 保留导出仅为兼容旧 import；调用即抛出明确不可用，避免任何伪装实时数据。
export async function fetchPrices() {
  const error = new Error('粮价本轮采用公开报价审核录入，不再调用实时API；请使用录入/审核接口');
  error.external = true;
  throw error;
}

// 失败降级：返回不可用快照，绝不伪造实时值。
export function unavailable(kind, key, message, { now = isoNow() } = {}) {
  return {
    ...key,
    available: false,
    error_message: String(message || '外部数据源不可用').slice(0, 200),
    data_source:'unavailable',source:'unavailable',status:'unavailable',condition:'暂无观测',observed_at:null,
    update_time: now
  };
}
