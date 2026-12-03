import {observeExternal,refreshRiskSources,riskSourceStatus} from '../risks/collector.js';
import {createQuote,auditQuote} from '../market-price/writer.js';
import {saveWarehouseSample,saveWarehouseThreshold} from '../warehouse-monitoring/writer.js';
import { Router } from 'express';
import { apiDefinitions } from '../../contracts/index.js';
import { notImplemented, asyncRoute, HttpError, ok } from '../../shared/http.js';
import { buildMonitoringLatest, listAlarms, findAlarm, toThresholdView } from '../monitoring/service.js';
import { buildWarehouseMonitoring, evaluateWarehouseSample, reevaluateWarehouseLatest, toWarehouseThresholdView } from '../warehouse-monitoring/service.js';
import { fetchWeather, fetchTraffic, unavailable } from '../external/service.js';
import { listRisks, evaluatePriceRisk } from '../risks/service.js';
import { normalizeRow } from '../../data/writer.js';
import { saveThresholdAndReevaluate } from '../collection/service.js';
import { validateQuote, assertNoDuplicate, approveQuote, toPriceView } from '../market-price/service.js';
import { config } from '../../config.js';
import { compareQuotes, marketOverview } from '../market-price/assessment.js';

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

function scopedPrices(snapshot, query) {
  return (snapshot.prices || []).filter(row => (!query.depot_id || row.depot_id == null || asId(row.depot_id) === query.depot_id)
    && (!query.material_id || asId(row.material_id) === query.material_id));
}

// 外部API失败降级：不伪造实时值；能读到上一次成功的缓存就带上，否则明确不可用。
function fallback(kind, key, error, snapshot) {
  const cached = (snapshot.externalSnapshots || [])
    .filter(row => row.kind === kind && Number(row.available) === 1 && (!key.depot_id || asId(row.depot_id) === asId(key.depot_id))
      && (!key.route_id || asId(row.route_id) === asId(key.route_id)))
    .sort((a, b) => Date.parse(b.update_time) - Date.parse(a.update_time))[0];
  if (cached) {
    let payload = {};
    try { payload = JSON.parse(cached.payload || '{}'); } catch { payload = {}; }
    return { ...payload, ...key, available: false, stale: true, error_message:String(error?.message||error), data_source: cached.data_source, update_time: cached.update_time };
  }
  return unavailable(kind, key, error?.message || error);
}

export function extensionRoutes(repository, maintenanceGate, auditOperation = async()=>{}) {
  const router = Router();
  const mayPersistObservation = req => !(config.allDepotsVisible && req.user.role === '粮库管理员');
  const tracked = handler => asyncRoute((req, res) => maintenanceGate
    ? maintenanceGate.runBackground(() => handler(req, res), { rejectDuringRestore: true }) : handler(req, res));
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
      // 阈值保存与告警重算在同一事务：任一失败整批回滚，避免"阈值已改、告警未更新"的不一致。
      // 仅用最新有效且未过期样本重算；保留原告警的触发阈值快照。接口响应结构不变。
      await saveThresholdAndReevaluate(repository, record, { existing: !!existing });
      await auditOperation('depot.threshold_changed',req.user,{depot_id:depotId,before:existing?toThresholdView(existing):null,after:toThresholdView(record)});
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
    'get /external/weather': tracked(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const depots = req.query.depot_id
        ? (snapshot.depots || []).filter(row => asId(row.depot_id) === asId(req.query.depot_id))
        : (snapshot.depots || []);
      if (!depots.length) throw new HttpError(404, '粮库不存在');
      const items = [];
      for (const depot of depots) {
        try { const observation=await fetchWeather(depot);items.push(mayPersistObservation(req)?await observeExternal(repository,'weather',depot,observation):observation); }
        catch (error) { items.push(fallback('weather', { depot_id: asId(depot.depot_id) }, error, snapshot)); }
      }
      const result = req.query.depot_id ? items[0] : { items };
      ok(res, { ...result, data_mode: repository.mode });
    }),
    'get /external/traffic': tracked(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const routes = req.query.route_id
        ? (snapshot.routes || []).filter(row => asId(row.route_id) === asId(req.query.route_id))
        : (snapshot.routes || []);
      if (!routes.length) throw new HttpError(404, '路线不存在');
      const refresh = String(req.query.refresh || '') === '1';
      const items = [];
      for (const route of routes) {
        // 内部路线编号 → 起终点粮库 → 经纬度 → 高德规划（适配层内部完成）。
        const startDepot = findDepot(snapshot, route.start_depot_id);
        const endDepot = findDepot(snapshot, route.end_depot_id);
        try { const observation=await fetchTraffic(route,{startDepot,endDepot,refresh});items.push(mayPersistObservation(req)?await observeExternal(repository,'traffic',route,observation):observation); }
        catch (error) { items.push(fallback('traffic', { route_id: asId(route.route_id) }, error, snapshot)); }
      }
      const result = req.query.route_id ? items[0] : { items };
      ok(res, { ...result, data_mode: repository.mode });
    }),
    'get /market/prices': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      let rows = scopedPrices(snapshot, req.query);
      // 默认只展示已审核的公开市场参考价；管理员可带 audit_status=all 查看待审核/驳回记录。
      // 缺 audit_status 的旧记录一律不进入默认展示，避免未审核数据被当成正式报价。
      const statusFilter = String(req.query.audit_status || '');
      if(statusFilter&&statusFilter!=='approved'&&req.user.role!=='系统管理员')throw new HttpError(403,'仅管理员可查看未审核报价');
      rows = statusFilter === 'all'
        ? rows
        : rows.filter(row => String(row.audit_status) === (statusFilter || 'approved'));
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(100, Number(req.query.page_size || 20));
      rows = rows.slice().sort(statusFilter === 'pending' ? (left, right) => compareQuotes(right, left) : compareQuotes);
      const items = rows.slice((page - 1) * pageSize, page * pageSize).map(row => toPriceView(row, findMaterial(snapshot, row.material_id)));
      ok(res, { items, total: rows.length, page, page_size: pageSize, data_mode: repository.mode });
    }),
    'get /market/overview': asyncRoute(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, { ...marketOverview(scopedPrices(snapshot, req.query), snapshot.materials || []), data_mode: repository.mode });
    }),
    // 管理员录入公开报价：待审核，保存完整出处口径。
    'post /market/prices':asyncRoute(async(req,res)=>ok(res,await createQuote(repository,req.body))),
    'put /market/prices/:id/audit':asyncRoute(async(req,res)=>ok(res,await auditQuote(repository,req.params.id,req.body,req.user))),

    // ---- 3号新接口：统一风险 ----
    'get /risks': tracked(async (req, res) => {
      const snapshot = await repository.getSnapshot();
      const persist=mayPersistObservation(req);
      if(persist)await refreshRiskSources(repository,snapshot,{external:req.query.refresh==='1'});
      const updated=persist?await repository.getSnapshot():snapshot;
      ok(res, { ...listRisks(updated, req.query),source_status:riskSourceStatus(repository,updated), data_mode: repository.mode });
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
    'put /warehouses/:id/thresholds':asyncRoute(async(req,res)=>{
      let before;
      const after=await saveWarehouseThreshold(repository,req.params.id,req.body,req.user,{onChange:old=>{before=old;}});
      await auditOperation('warehouse.threshold_changed',req.user,{warehouse_id:req.params.id,reason:req.body.reason.trim(),before,after});
      ok(res,after);
    }),
    'post /warehouses/:id/iot':asyncRoute(async(req,res)=>ok(res,await saveWarehouseSample(repository,req.params.id,req.body)))
  };
  for (const endpoint of apiDefinitions.filter(item => item.extension)) {
    const path = endpoint.path.replace(/\{(\w+)\}/g, ':$1');
    const handler = implemented[`${endpoint.method.toLowerCase()} ${path}`] || notImplemented(endpoint.owner);
    router[endpoint.method](path, handler);
  }
  return router;
}
