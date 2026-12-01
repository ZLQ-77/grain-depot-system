import { Router } from 'express';
import { apiDefinitions } from '../../contracts/index.js';
import { notImplemented, asyncRoute, HttpError, ok } from '../../shared/http.js';
import { buildMonitoringLatest, listAlarms, findAlarm, toThresholdView } from '../monitoring/service.js';
// 路径和权限已由统一contractGuard校验；这里挂各负责人已实现的handler，其余仍由框架返回501。
export function extensionRoutes(repository) {
  const router = Router();
  const implemented = {
    'get /monitoring/thresholds': asyncRoute(async (req,res) => {
      const snapshot = await repository.getSnapshot();
      const page = Number(req.query.page || 1);
      const pageSize = Number(req.query.page_size || 20);
      let rows = snapshot.envThresholds || [];
      if (req.query.depot_id) rows = rows.filter(row => String(row.depot_id) === String(req.query.depot_id));
      const views = rows.map(toThresholdView);
      ok(res, { items:views.slice((page-1)*pageSize,page*pageSize), total:views.length, page, page_size:pageSize, data_mode:repository.mode });
    }),
    'put /monitoring/thresholds/:depot_id': asyncRoute(async (req,res) => {
      const depotId = String(req.params.depot_id);
      const snapshot = await repository.getSnapshot();
      if (!(snapshot.depots || []).some(row => String(row.depot_id) === depotId)) throw new HttpError(404,'粮库不存在');
      const body = req.body;
      const existing = (snapshot.envThresholds || []).find(row => String(row.depot_id) === depotId);
      const record = {
        threshold_id:existing ? existing.threshold_id : repository.nextId('envThresholds','threshold_id'),
        depot_id:depotId, temperature_min:body.temperature_min, temperature_max:body.temperature_max,
        humidity_min:body.humidity_min, humidity_max:body.humidity_max,
        updated_by:String(req.user.user_id), update_time:new Date().toISOString()
      };
      if (existing) await repository.updateRow('envThresholds','threshold_id',record.threshold_id,record);
      else await repository.insertRow('envThresholds',record);
      ok(res, toThresholdView(record));
    }),
    'get /monitoring/latest': asyncRoute(async (req,res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, { ...buildMonitoringLatest(snapshot,req.query), data_mode:repository.mode });
    }),
    'get /alarms': asyncRoute(async (req,res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, { ...listAlarms(snapshot,req.query), data_mode:repository.mode });
    }),
    'get /alarms/:id': asyncRoute(async (req,res) => {
      const snapshot = await repository.getSnapshot();
      ok(res, findAlarm(snapshot,req.params.id));
    })
  };
  for (const endpoint of apiDefinitions.filter(item=>item.extension)) {
    const path = endpoint.path.replace(/\{(\w+)\}/g,':$1');
    const handler = implemented[`${endpoint.method.toLowerCase()} ${path}`] || notImplemented(endpoint.owner);
    router[endpoint.method](path,handler);
  }
  return router;
}
