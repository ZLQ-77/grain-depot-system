import { Router } from 'express';
import { apiDefinitions } from '../../contracts/index.js';
import { notImplemented, asyncRoute, HttpError, ok } from '../../shared/http.js';
import { buildMonitoringLatest, listAlarms, findAlarm, toThresholdView } from '../monitoring/service.js';
import { buildWarehouseMonitoring, evaluateWarehouseSample, toWarehouseThresholdView } from '../warehouse-monitoring/service.js';
import { fetchWeather, fetchTraffic, fetchPrices, unavailable } from '../external/service.js';
import { listRisks, evaluatePriceRisk } from '../risks/service.js';
import { normalizeRow } from '../../data/writer.js';
import { reevaluateLatestSample } from '../collection/service.js';

function asId(value) { return String(value); }

function findDepot(snapshot, id) {
  return (snapshot.depots || []).find(row => asId(row.depot_id) === asId(id));
}
function findWarehouse(snapshot, id) {
  return (snapshot.warehouses || []).find(row => asId(row.warehouse_id) === asId(id));
}
function findRoute(snapshot, id) {
  return (snapshot.routes || []).find(row => asId(row.route_id) === asId(id));
}
function findMaterial(snapshot, id) {
  return (snapshot.materials || []).find(row => asId(row.material_id) === asId(id));
}

// 外部API失败降级：不伪造实时值；能读到上一次成功的缓存就带上，否则明确不可用。
function fallback(kind, key, error, snapshot) {
  const cached = (snapshot.externalSnapshots || [])
    .filter(row => row.kind === kind && (!key.depot_id || asId(row.depot_id) === asId(key.depot_id))
      && (!key.route_id || asId(row.route_id) === asId(key.route_id)))
    .sort((a, b) => Date.parse(b.update_time) - Date.parse(a.update_time))[0];
  if (cached) {
    let payload = {};
    try { payload = JSON.parse(cached.payload || '{}'); } catch { payload = {}; }
    return { ...payload, available: true, stale: true, data_source: cached.data_source, update_time: cached.update_time };
  }
  return unavailable(kind, key, error?.message || error);
}

export function extensionRoutes(repository) {
  const router = Router();
  const implemented = {
    // ---- 旧粮库级接口（兼容，1号明确不作为仓房级配置）----
    'get /monitoring/thresholds': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const page = Number(req.query.page || 1);
      const pageSize = Number(req.query.page_size || 20);
      let rows = snapshot.envThresholds || [];
      if (req.query.depot_id) rows = rows.filter(row => asId(row.depot_id) === asId(req.query.depot_id));
      const views = rows.map(toThresholdView);
      ok(res, { items: views.slice((page - 1) * pageSize, page * pageSize), total: views.length, page, page_size: pageSize, data_mode: repository.mode });
    }),
    'put /monitoring/thresholds/:depot_id': asyncRoute(async (req, res) => {
      const depotId = asId(req.params.depot_id);
      const snapshot = await repository.getSnapshot();
      if (!findDepot(snapshot, depotId)) throw new HttpError(404, '粮库不存在');
      const body = req.body;
      const existing = (snapshot.envThresholds || []).find(row => asId(row.depot_id) === depotId);
      const record = {
        threshold_id: existing ? existing.threshold_id : repository.nextId('envThresholds', 'threshold_id'),
        depot_id: depotId, temperature_min: body.temperature_min, temperature_max: body.temperature_max,
        humidity_min: body.humidity_min, humidity_max: body.humidity_max,
        updated_by: asId(req.user.user_id), update_time: new Date().toISOString()
      };
      if (existing) await repository.updateRow('envThresholds', 'threshold_id', record.threshold_id, record);
      else await repository.insertRow('envThresholds', record);
      // 保存阈值后用最新有效样本重新评估，避免监测状态与活跃告警暂时矛盾。
      // 规则：持续越界只更新最新值、保留原告警的触发阈值快照；放宽阈值后由最新样本恢复。
      // 重新评估作为副作用执行，不改变本接口的契约响应结构（EnvironmentThreshold）。
      await reevaluateLatestSample(repository, depotId);
      ok(res, toThresholdView(record));
    }),
    'get /monitoring/latest': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, { ...buildMonitoringLatest(snapshot, req.query), data_mode: repository.mode });
    }),
    'get /alarms': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, { ...listAlarms(snapshot, req.query), data_mode: repository.mode });
    }),
    'get /alarms/:id': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, findAlarm(snapshot, req.params.id));
    }),

    // ---- 3号新接口：外部真实数据 ----
    'get /external/weather': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const depots = req.query.depot_id
        ? (snapshot.depots || []).filter(row => asId(row.depot_id) === asId(req.query.depot_id))
        : (snapshot.depots || []);
      if (!depots.length) throw new HttpError(404, '粮库不存在');
      const items = [];
      for (const depot of depots) {
        try { items.push(await fetchWeather(depot)); }
        catch (error) { items.push(fallback('weather', { depot_id: asId(depot.depot_id) }, error, snapshot)); }
      }
      const result = req.query.depot_id ? items[0] : { items };
      ok(res, { ...result, data_mode: repository.mode });
    }),
    'get /external/traffic': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const routes = req.query.route_id
        ? (snapshot.routes || []).filter(row => asId(row.route_id) === asId(req.query.route_id))
        : (snapshot.routes || []);
      if (!routes.length) throw new HttpError(404, '路线不存在');
      const items = [];
      for (const route of routes) {
        try { items.push(await fetchTraffic(route)); }
        catch (error) { items.push(fallback('traffic', { route_id: asId(route.route_id) }, error, snapshot)); }
      }
      const result = req.query.route_id ? items[0] : { items };
      ok(res, { ...result, data_mode: repository.mode });
    }),
    'get /market/prices': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      let rows = snapshot.prices || [];
      if (req.query.depot_id) rows = rows.filter(row => asId(row.depot_id) === asId(req.query.depot_id));
      if (req.query.material_id) rows = rows.filter(row => asId(row.material_id) === asId(req.query.material_id));
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(100, Number(req.query.page_size || 20));
      ok(res, { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, page_size: pageSize, data_mode: repository.mode });
    }),

    // ---- 3号新接口：统一风险 ----
    'get /risks': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, { ...listRisks(snapshot, req.query), data_mode: repository.mode });
    }),

    // ---- 3号新接口：仓房级粮情监测 ----
    'get /warehouses/:id/monitoring': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const warehouse = findWarehouse(snapshot, req.params.id);
      if (!warehouse) throw new HttpError(404, '仓房不存在');
      const threshold = (snapshot.warehouseThresholds || []).find(row => asId(row.warehouse_id) === asId(warehouse.warehouse_id));
      ok(res, buildWarehouseMonitoring({ warehouse, threshold, snapshot }));
    }),
    'get /warehouses/:id/thresholds': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const warehouse = findWarehouse(snapshot, req.params.id);
      if (!warehouse) throw new HttpError(404, '仓房不存在');
      const threshold = (snapshot.warehouseThresholds || []).find(row => asId(row.warehouse_id) === asId(warehouse.warehouse_id));
      ok(res, threshold ? toWarehouseThresholdView(threshold) : { configured: false, warehouse_id: asId(warehouse.warehouse_id) });
    }),
    'put /warehouses/:id/thresholds': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const warehouse = findWarehouse(snapshot, req.params.id);
      if (!warehouse) throw new HttpError(404, '仓房不存在');
      const body = req.body;
      const existing = (snapshot.warehouseThresholds || []).find(row => asId(row.warehouse_id) === asId(warehouse.warehouse_id));
      const record = {
        threshold_id: existing ? existing.threshold_id : repository.nextId('warehouseThresholds', 'threshold_id'),
        warehouse_id: asId(warehouse.warehouse_id),
        temperature_min: body.temperature_min, temperature_max: body.temperature_max,
        humidity_min: body.humidity_min, humidity_max: body.humidity_max,
        updated_by: asId(req.user.user_id), update_time: new Date().toISOString()
      };
      if (existing) await repository.updateRow('warehouseThresholds', 'threshold_id', record.threshold_id, record);
      else await repository.insertRow('warehouseThresholds', record);
      ok(res, toWarehouseThresholdView(record));
    }),
    'post /warehouses/:id/iot': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const warehouse = findWarehouse(snapshot, req.params.id);
      if (!warehouse) throw new HttpError(404, '仓房不存在');
      const threshold = (snapshot.warehouseThresholds || []).find(row => asId(row.warehouse_id) === asId(warehouse.warehouse_id));
      if (!threshold) throw new HttpError(409, '该仓房尚未配置温湿度阈值');
      const sample = {
        ...req.body,
        warehouse_id: asId(warehouse.warehouse_id),
        depot_id: asId(warehouse.depot_id),
        data_source: req.body.data_source || 'warehouse_iot',
        collect_time: req.body.collect_time || new Date().toISOString()
      };
      const inserted = await repository.insertRow('iot', { ...sample, iot_id: repository.nextId('iot', 'iot_id') });
      const evaluation = evaluateWarehouseSample({
        alarms: snapshot.alarms || [], threshold, sample: inserted,
        warehouseId: asId(warehouse.warehouse_id), depotId: asId(warehouse.depot_id),
        nextId: (key, idKey) => repository.nextId(key, idKey)
      });
      for (const alarm of [...evaluation.created, ...evaluation.updated]) {
        const exists = (snapshot.alarms || []).some(row => asId(row.alarm_id) === asId(alarm.alarm_id));
        if (exists) await repository.updateRow('alarms', 'alarm_id', alarm.alarm_id, alarm);
        else await repository.insertRow('alarms', alarm);
      }
      ok(res, { ...inserted, alarms: evaluation.created });
    })
  };
  for (const endpoint of apiDefinitions.filter(item => item.extension)) {
    const path = endpoint.path.replace(/\{(\w+)\}/g, ':$1');
    const handler = implemented[`${endpoint.method.toLowerCase()} ${path}`] || notImplemented(endpoint.owner);
    router[endpoint.method](path, handler);
  }
  return router;
}
