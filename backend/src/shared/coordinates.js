// 坐标系转换：系统内部统一 WGS84；高德 Web 服务使用 GCJ-02（火星坐标）。
// 请求高德前 WGS84 -> GCJ02；把高德返回的坐标叠加到系统 WGS84 地图前 GCJ02 -> WGS84。
// 算法为业界通用近似实现（迭代反解），满足项目路线点位展示精度，不是测绘级变换。

const PI = Math.PI;
const A = 6378245.0;          // 克拉索夫斯基椭球长半轴
const EE = 0.00669342162296594323; // 椭球偏心率平方

function outOfChina(lng, lat) {
  return lng < 73.66 || lng > 135.05 || lat < 3.86 || lat > 53.55;
}

function transformLat(x, y) {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  ret += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  ret += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return ret;
}

function transformLng(x, y) {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  ret += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  ret += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return ret;
}

function delta(lng, lat) {
  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);
  const radLat = lat / 180 * PI;
  let magic = 1 - EE * Math.sin(radLat) * Math.sin(radLat);
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
  dLng = (dLng * 180) / (A / sqrtMagic * Math.cos(radLat) * PI);
  return { dLat, dLng };
}

// WGS84 -> GCJ02（请求高德前使用）。
export function wgs84ToGcj02(lng, lat) {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return { lng, lat };
  if (outOfChina(lng, lat)) return { lng, lat };
  const { dLat, dLng } = delta(lng, lat);
  return { lng: lng + dLng, lat: lat + dLat };
}

// GCJ02 -> WGS84（高德坐标叠加系统地图前使用，迭代反解）。
export function gcj02ToWgs84(lng, lat) {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return { lng, lat };
  if (outOfChina(lng, lat)) return { lng, lat };
  let wLng = lng, wLat = lat;
  for (let i = 0; i < 5; i++) {
    const { dLat, dLng } = delta(wLng, wLat);
    wLng = lng - dLng;
    wLat = lat - dLat;
  }
  return { lng: wLng, lat: wLat };
}

// 解析 "lng,lat" 字符串 → 转换后的 "lng,lat"（保留6位小数）。
export function convertPointString(value, convert) {
  const parts = String(value || '').split(',').map(Number);
  if (parts.length !== 2 || parts.some(n => !Number.isFinite(n))) return null;
  const point = convert(parts[0], parts[1]);
  return point.lng.toFixed(6) + ',' + point.lat.toFixed(6);
}
