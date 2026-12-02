// 3号：天气/路况/粮价真实数据接入。
// 约定（1号交接文档）：返回来源、更新时间、可用/失败状态；失败时保留上一次成功快照，绝不把模拟值标成实时。
import { HttpError } from '../../shared/http.js';

const REQUEST_TIMEOUT_MS = 4000;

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
// 只用真实的经纬度请求，返回真实天气；失败时available=false，不编造数值。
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

// 路况来源：可配置的高德/百度等真实API；未配置时明确标记不可用。
// 外部路况API契约各异，这里按统一适配器约定：TRAFFIC_API_BASE + ?route_id=... 返回JSON。
export async function fetchTraffic(route, { now = Date.now() } = {}) {
  const base = env('TRAFFIC_API_BASE');
  if (!base) {
    const error = new Error('未配置 TRAFFIC_API_BASE，无法获取实时路况');
    error.external = true;
    throw error;
  }
  const url = base + (base.includes('?') ? '&' : '?') + 'route_id=' + encodeURIComponent(route.route_id);
  const data = await fetchJson(url, { headers: { Authorization: env('TRAFFIC_API_TOKEN') ? 'Bearer ' + env('TRAFFIC_API_TOKEN') : '' } });
  return {
    route_id: String(route.route_id),
    status: String(data.status ?? data.traffic_status ?? '未知'),
    congestion_index: toNumber(data.congestion_index ?? data.congestion),
    description: String(data.description ?? data.message ?? ''),
    data_source: String(data.data_source || '外部路况API'),
    available: true,
    update_time: String(data.update_time || isoNow())
  };
}

// 粮价来源：可配置的真实行情API；未配置时明确标记不可用。
export async function fetchPrices(depot, material, { now = Date.now() } = {}) {
  const base = env('PRICE_API_BASE');
  if (!base) {
    const error = new Error('未配置 PRICE_API_BASE，无法获取实时粮价');
    error.external = true;
    throw error;
  }
  const url = base + (base.includes('?') ? '&' : '?')
    + 'depot_id=' + encodeURIComponent(depot.depot_id)
    + '&material_id=' + encodeURIComponent(material.material_id);
  const data = await fetchJson(url, { headers: { Authorization: env('PRICE_API_TOKEN') ? 'Bearer ' + env('PRICE_API_TOKEN') : '' } });
  const price = toNumber(data.price ?? data.current_price);
  if (price === null) throw new Error('行情接口未返回有效价格');
  const baseline = toNumber(data.baseline_price ?? data.previous_price ?? price);
  return {
    depot_id: String(depot.depot_id),
    material_id: String(material.material_id),
    price,
    baseline_price: baseline,
    change_rate: toNumber(data.change_rate) ?? (baseline ? (price - baseline) / baseline : 0),
    unit: String(data.unit || '元/吨'),
    data_source: String(data.data_source || '外部行情API'),
    collect_time: String(data.collect_time || isoNow()),
    available: true
  };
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
