// 3号：外部数据接入（组长2026-12-02调研口径）。
// 天气：Open-Meteo 公开API，无需key，真实坐标请求。
// 路况：高德路径规划2.0（v5/direction/driving），内部路线→起终点粮库坐标→真实规划+分段路况→统一字段。
//       百度道路实时路况为备选（仅留适配位，未取得AK前不接入）。
//       关键约束：普通驾车规划≠货车导航（未考虑限高限重）；失败不默认畅通；不覆盖人工临时封闭。
// 粮价：本轮不接实时API，采用"公开报价＋审核录入"，字段与来源在 market-price/service.js。
// 统一约定：返回来源、更新时间、可用/失败状态；失败时available=false，绝不伪造实时值。
import { HttpError } from '../../shared/http.js';

const REQUEST_TIMEOUT_MS = 4000;
const TRAFFIC_CACHE_MS = 5 * 60 * 1000; // 组长建议：每条路线缓存5分钟

// 内存缓存：route_id -> { value, cachedAt }。仅缓存在进程内，重启失效。
const trafficCache = new Map();

function env(name, fallback = '') {
  return (process.env[name] ?? fallback).trim();
}

function isoNow() {
  return new Date().toISOString();
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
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
  return {
    depot_id: String(depot.depot_id),
    area_code: String(depot.area_code || ''),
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

function coordinate(depot, label) {
  const lng = Number(depot?.longitude);
  const lat = Number(depot?.latitude);
  if (!Number.isFinite(lng) || !Number.isFinite(lat))
    throw new HttpError(422, label + '缺少有效经纬度，无法请求路况规划');
  return lng.toFixed(6) + ',' + lat.toFixed(6);
}

// 高德返回 -> 系统统一字段。普通驾车规划结果，明确标注未考虑货车限高限重。
export function normalizeTraffic(data, { route, startDepot, endDepot, now = isoNow() } = {}) {
  const path = data?.route || {};
  const segments = (Array.isArray(path.tmcs) ? path.tmcs : []).map(segment => ({
    status: String(segment.status || '未知'),
    direction: String(segment.direction || ''),
    distance_m: toNumber(segment.distance)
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
    congestion_index: segments.length
      ? Number((segments.reduce((sum, s) => sum + (SEGMENT_SEVERITY[s.status] ?? 0), 0) / (segments.length * 4)).toFixed(4))
      : null,
    distance_km: distanceM === null ? null : Number((distanceM / 1000).toFixed(2)),
    duration_min: durationS === null ? null : Number((durationS / 60).toFixed(2)),
    segments,
    description: segments.length ? segments.map(s => s.status).filter((v, i, a) => a.indexOf(v) === i).join('、') : '无分段路况数据',
    data_source: '高德路径规划2.0',
    navigation_note: '普通驾车规划结果，未考虑货车限高限重',
    available: true,
    update_time: now
  };
}

// 人工临时封闭：这是人工维护状态，外部API不得覆盖；返回为可用但来源标注"人工维护"。
export function manualTraffic(route) {
  return {
    route_id: String(route.route_id),
    start_depot_id: String(route.start_depot_id ?? ''),
    end_depot_id: String(route.end_depot_id ?? ''),
    status: '临时封闭',
    congestion_index: null,
    distance_km: toNumber(route.distance_km),
    duration_min: null,
    segments: [],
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

// 供测试清理缓存。
export function clearTrafficCache() { trafficCache.clear(); }

// 路况主入口：route 需含 start/end_depot_id；startDepot/endDepot 由调用方从快照查好传入（含经纬度）。
// refresh=true 时跳过缓存强制请求，用于管理员手动刷新。
export async function fetchTraffic(route, { startDepot, endDepot, nowMs = Date.now(), refresh = false } = {}) {
  // 人工临时封闭优先：不请求外部API，避免覆盖人工状态。
  if (String(route.route_status || '') === '临时封闭') return manualTraffic(route);
  const cacheKey = String(route.route_id);
  if (!refresh) {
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
  const value = normalizeTraffic(data, { route, startDepot, endDepot, now: isoNow() });
  cachePut(cacheKey, value, nowMs);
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
    data_source: 'unavailable',
    update_time: now
  };
}
