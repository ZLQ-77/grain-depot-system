import { withTransaction, toDbDateTime } from '../../data/writer.js';
import { parseTime } from '../gis/service.js';
import { clearTrafficCache, clearTrafficRouteCache, fetchWeather, fetchTraffic, weatherRiskFields } from '../external/service.js';

const cache = new WeakMap();
const DAY = 24 * 3600000;
const param = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export function evaluateObservation(kind, target, data) {
  if (data.available !== true || data.stale) return null;
  if (kind === 'weather') {
    const fields = weatherRiskFields(data);
    if (!fields) return null;
    const rain = param('WEATHER_RAIN_ALERT_MM_H', 10), wind = param('WEATHER_WIND_ALERT_KMH', 62);
    const violated = [95, 96, 99, 65, 67, 75, 82, 86].includes(fields.weather_code) || fields.rainfall >= rain || fields.wind_speed >= wind;
    return { violated, depotId: String(target.depot_id), key: `weather:depot:${target.depot_id}`, severity: 'high',
      message: '地区恶劣天气风险', advice: '核查仓房防雨措施并评估运输安排',
      evidence: { ...fields, rain_threshold: rain, wind_threshold: wind, rule_basis: '项目演示参数，非行业标准' } };
  }
  if (kind !== 'traffic' || target.route_status === '废弃') return null;
  const manual = target.route_status === '临时封闭', status = manual ? target.route_status : data.status;
  if (!manual && !['畅通', '缓行', '拥堵', '严重拥堵', '人工解除封闭'].includes(status)) return null;
  return { violated: manual || ['拥堵', '严重拥堵'].includes(status), depotId: String(target.start_depot_id),
    key: `traffic:route:${target.route_id}`, severity: manual || status === '严重拥堵' ? 'high' : 'medium',
    message: `${target.route_name}：${status}`, advice: manual ? '暂停使用该路线，核实解除后再安排发运' : '核查路况，评估替代路线与到达时间',
    evidence: { route_id: String(target.route_id), affected_depot_ids: [String(target.start_depot_id), String(target.end_depot_id)],
      manual_status: target.route_status, supplier_status: data.supplier_status ?? data.status, distance_km: data.distance_km, navigation_note: data.navigation_note } };
}

export async function externalTables(connection) {
  const [rows] = await connection.execute("SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('t_risk_event','t_external_snapshot')");
  return new Set(rows.map(row => row.table_name ?? row.TABLE_NAME));
}

const routeVersion = target => JSON.stringify([target.route_status, String(target.start_depot_id), String(target.end_depot_id)]);
const coordinates = depot => [depot?.longitude ?? null, depot?.latitude ?? null];
const stampOf = data => data.observed_at || data.collect_time || data.update_time;

function savedObservation(row) {
  if (!row) return null;
  try { return JSON.parse(row.payload); } catch { return null; }
}

function currentObservation(data, now) {
  const time = parseTime(stampOf(data));
  return Number.isFinite(time) && time <= now + 300000 && now - time <= DAY ? data
    : { ...data, available: false, stale: true, error_message: '观测时间无效或已过期，无法判断当前风险' };
}

export async function observeExternal(repository, kind, target, data) {
  if (repository.mode !== 'mysql' || !repository.pool) return data;
  const stamp = stampOf(data), time = parseTime(stamp), now = Date.now();
  const event = evaluateObservation(kind, target, data);
  if (!event) return data;
  if (!Number.isFinite(time) || time > now + 300000) return currentObservation(data, now);

  return withTransaction(repository, async connection => {
    const tables = await externalTables(connection);
    if (tables.size !== 2) return currentObservation(data, now);
    const routeId = kind === 'traffic' ? String(target.route_id) : null;
    if (routeId) {
      const [[currentRoute]] = await connection.execute('SELECT route_status,start_depot_id,end_depot_id FROM t_route WHERE route_id=? FOR UPDATE', [routeId]);
      if (!currentRoute || routeVersion(currentRoute) !== routeVersion(target)) {
        return { ...data, available: false, stale: true, error_message: '路线已变更，请刷新后重试' };
      }
    } else {
      const [[depot]] = await connection.execute('SELECT depot_id,longitude,latitude FROM t_grain_depot WHERE depot_id=? FOR UPDATE', [event.depotId]);
      if (!depot || (target.longitude != null && (Number(target.longitude) !== Number(depot.longitude) || Number(target.latitude) !== Number(depot.latitude)))) {
        return { ...data, available: false, stale: true, error_message: '粮库点位已变更，请刷新后重试' };
      }
    }
    const objectSql = routeId ? 'kind=? AND route_id=?' : 'kind=? AND depot_id=? AND route_id IS NULL';
    const objectArgs = [kind, routeId ?? event.depotId];
    const [[current]] = await connection.execute(`SELECT payload,update_time FROM t_external_snapshot WHERE ${objectSql} AND available=1 ORDER BY update_time DESC,snapshot_id DESC LIMIT 1 FOR UPDATE`, objectArgs);
    const [[active]] = await connection.execute('SELECT * FROM t_risk_event WHERE active_key=? FOR UPDATE', [event.key]);
    if (data.status === '人工解除封闭' && active?.source !== '人工维护') return data;
    const [[previous]] = await connection.execute('SELECT updated_at FROM t_risk_event WHERE active_key LIKE ? ORDER BY updated_at DESC LIMIT 1 FOR UPDATE', [`${event.key}:closed:%`]);
    const currentData = savedObservation(current);
    const currentTime = parseTime(currentData ? stampOf(currentData) : current?.update_time);
    const latestEventTime = Math.max(parseTime(active?.updated_at) || -Infinity, parseTime(previous?.updated_at) || -Infinity);
    const source = data.source || data.data_source || 'external_api', payload = JSON.stringify(data), dbTime = toDbDateTime(new Date(time).toISOString());
    const insert = available => connection.execute(
      'INSERT INTO t_external_snapshot(kind,depot_id,route_id,payload,data_source,available,update_time) VALUES(?,?,?,?,?,?,?)',
      [kind, event.depotId, routeId, payload, source, available, dbTime]);
    if (time === currentTime) return currentObservation(currentData ?? data, now);
    if (time < currentTime || time < latestEventTime || now - time > DAY) {
      const [[archived]] = await connection.execute(`SELECT snapshot_id FROM t_external_snapshot WHERE ${objectSql} AND available=0 AND update_time=? AND payload=? LIMIT 1`, [...objectArgs, dbTime, payload]);
      if (!archived) await insert(0);
      return currentData ? currentObservation(currentData, now) : { ...data, available: false, stale: true, error_message: '仅收到历史观测，当前状态无法判断' };
    }

    await connection.execute(`DELETE FROM t_external_snapshot WHERE ${objectSql} AND available=1`, objectArgs);
    await insert(1);
    const evidence = JSON.stringify({ ...event.evidence, collect_time: stamp });
    if (event.violated) {
      if (active) await connection.execute('UPDATE t_risk_event SET severity=?,message=?,advice=?,evidence=?,source=?,updated_at=? WHERE risk_id=?',
        [event.severity, event.message, event.advice, evidence, source, dbTime, active.risk_id]);
      else await connection.execute("INSERT INTO t_risk_event(kind,depot_id,severity,status,message,advice,evidence,source,active_key,triggered_at,updated_at) VALUES(?,?,?,'active',?,?,?,?,?,?,?)",
        [kind, event.depotId, event.severity, event.message, event.advice, evidence, source, event.key, dbTime, dbTime]);
    } else if (active) {
      await connection.execute("UPDATE t_risk_event SET status='recovered',recovered_at=?,updated_at=?,active_key=? WHERE risk_id=?",
        [dbTime, dbTime, `${event.key}:closed:${active.risk_id}`, active.risk_id]);
    }
    return data;
  });
}

const sourceKey = (kind, id) => `${kind}:${id}`;
const weatherVersion = depot => JSON.stringify(coordinates(depot));
const trafficCoordinates = (route, depots) => {
  const start = depots.get(String(route.start_depot_id)), end = depots.get(String(route.end_depot_id));
  return start && end ? JSON.stringify([coordinates(start), coordinates(end)]) : null;
};
const matchesTrafficSource = (entry, route, depots) => {
  const currentCoordinates = trafficCoordinates(route, depots);
  return entry.version === routeVersion(route)
    && (route.route_status === '临时封闭' || !currentCoordinates || entry.coordinates === currentCoordinates);
};

export function resetRiskSources(repository) {
  cache.delete(repository);
  clearTrafficCache();
}

export function invalidateRouteSource(repository, routeId) {
  cache.get(repository)?.delete(sourceKey('traffic', routeId));
  clearTrafficRouteCache(routeId);
}

export async function refreshRiskSources(repository, snapshot, { external = false, fullSnapshot = false } = {}) {
  if (repository.mode !== 'mysql') return;
  const tasks = [];
  const depots = new Map((snapshot.depots ?? []).map(depot => [String(depot.depot_id), depot]));
  const seen = new Set();
  let entries = cache.get(repository);
  if (!entries) { entries = new Map(); cache.set(repository, entries); }
  const run = (kind, id, version, target, load, trafficPoints = null) => {
    const key = sourceKey(kind, id);
    const saved = entries.get(key);
    if (saved?.version === version && saved.until > Date.now()) return saved.pending;
    const entry = { kind, target_id: id, version, coordinates: trafficPoints, until: Date.now() + 300000 };
    entries.set(key, entry);
    entry.pending = (async () => {
      try {
        const data = await load();
        if (entries.get(key) !== entry) return;
        const current = await observeExternal(repository, kind, target, data);
        const available = current?.available === true && !current.stale && Boolean(evaluateObservation(kind, target, current));
        Object.assign(entry, { available, observed_at: current && stampOf(current),
          message: available ? null : '观测不完整或不可用，不能据此认定无风险', until: Date.now() + (available ? 300000 : 30000) });
      } catch {
        Object.assign(entry, { available: false, message: '数据源暂不可用，不能据此认定无风险', until: Date.now() + 30000 });
      } finally { delete entry.pending; }
    })();
    return entry.pending;
  };
  for (const route of snapshot.routes ?? []) {
    const id = String(route.route_id), key = sourceKey('traffic', id);
    if (route.route_status === '废弃') { entries.delete(key); continue; }
    seen.add(key);
    const version = routeVersion(route);
    if (entries.has(key) && !matchesTrafficSource(entries.get(key), route, depots)) entries.delete(key);
    const manual = route.route_status === '临时封闭';
    const previousManual = (snapshot.risks ?? []).some(risk => risk.active_key === `traffic:route:${id}` && risk.source === '人工维护' && risk.status === 'active');
    const startDepot = depots.get(String(route.start_depot_id)), endDepot = depots.get(String(route.end_depot_id));
    const collect = () => run('traffic', id, version, route, () => fetchTraffic(route, { startDepot, endDepot }), trafficCoordinates(route, depots));
    const canCollect = manual ? (startDepot || endDepot) : (external && startDepot && endDepot);
    if (!manual && previousManual) {
      tasks.push(observeExternal(repository, 'traffic', route,
        { available: true, status: '人工解除封闭', source: '人工维护', observed_at: new Date().toISOString() })
        .then(() => canCollect ? collect() : undefined));
    } else if (canCollect) tasks.push(collect());
  }
  for (const [id, depot] of depots) {
    seen.add(sourceKey('weather', id));
    if (external) tasks.push(run('weather', id, weatherVersion(depot), depot, () => fetchWeather(depot)));
  }
  if (fullSnapshot) for (const key of entries.keys()) if (!seen.has(key)) entries.delete(key);
  const results = await Promise.allSettled(tasks);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

export function riskSourceStatus(repository, snapshot) {
  const entries = cache.get(repository);
  if (!entries) return [];
  const depots = new Map((snapshot.depots ?? []).map(depot => [String(depot.depot_id), depot]));
  const routes = new Map((snapshot.routes ?? []).filter(route => route.route_status !== '废弃').map(route => [String(route.route_id), route]));
  const now = Date.now();
  return [...entries.values()].filter(row => row.kind === 'weather'
    ? depots.has(row.target_id) && weatherVersion(depots.get(row.target_id)) === row.version
    : routes.has(row.target_id) && matchesTrafficSource(row, routes.get(row.target_id), depots))
    .map(({ kind, target_id, available, observed_at, message, until }) => ({ kind, target_id, available: available === true && until > now,
      observed_at: observed_at || null, message: until > now ? message || null : '观测缓存已到期，等待重新采集' }));
}

export function startRiskPolling(repository, { maintenanceGate, intervalMs = 300000, onError = () => {} } = {}) {
  if (repository.mode !== 'mysql' || process.env.EXTERNAL_POLL_ENABLED === 'false') return () => {};
  let busy = false, stopped = false;
  const run = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      await maintenanceGate.runBackground(async () => refreshRiskSources(repository, await repository.getSnapshot(), { external: true, fullSnapshot: true }));
    } catch (error) { onError(error); }
    finally { busy = false; }
  };
  const timer = setInterval(run, Math.max(60000, intervalMs));
  timer.unref();
  void run();
  return () => { stopped = true; clearInterval(timer); };
}
