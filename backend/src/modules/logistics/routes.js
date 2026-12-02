import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
import { asyncRoute, HttpError, ok } from '../../shared/http.js';
import { normalizeRow, withTransaction } from '../../data/writer.js';
import { externalTables, invalidateRouteSource } from '../risks/collector.js';

export function logisticsRoutes(repository, auth) {
  const router = Router();
  const roles = ['系统管理员','粮库管理员'];
  const saveVehicle = async task => {
    try { return await task(); }
    catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, '该车牌号已存在，请核对后修改');
      throw error;
    }
  };

  // 车辆：新增、修改、删除；删除时若已有定位引用则拒绝，避免脏数据。
  const vehicleCreate = asyncRoute(async (req,res) => {
    const record = {
      vehicle_id:repository.nextId('vehicles','vehicle_id'), plate_no:req.body.plate_no,
      vehicle_type:req.body.vehicle_type || '', capacity:req.body.capacity,
      driver_name:req.body.driver_name || '', driver_phone:req.body.driver_phone || '', status:req.body.status || '空闲'
    };
    await saveVehicle(() => repository.insertRow('vehicles',record));
    ok(res,record);
  });
  const vehicleUpdate = asyncRoute(async (req,res) => {
    const patch = {};
    for (const field of ['plate_no','vehicle_type','capacity','driver_name','driver_phone','status'])
      if (req.body[field] !== undefined) patch[field] = req.body[field];
    const row = await saveVehicle(() => repository.updateRow('vehicles','vehicle_id',req.params.id,patch));
    if (!row) throw new HttpError(404,'车辆不存在');
    ok(res,row);
  });
  const vehicleRemove = asyncRoute(async (req,res) => {
    const snapshot = await repository.getSnapshot();
    if ((snapshot.locations || []).some(item => String(item.vehicle_id) === String(req.params.id)))
      throw new HttpError(409,'该车辆存在定位记录，不能删除');
    if (!(await repository.deleteRow('vehicles','vehicle_id',req.params.id))) throw new HttpError(404,'车辆不存在');
    ok(res,null);
  });

  // 路线：新增、修改、删除；起终点粮库必须存在且不同（不同由契约校验）。
  const checkDepots = async body => {
    const snapshot = await repository.getSnapshot();
    const ids = new Set((snapshot.depots || []).map(row => String(row.depot_id)));
    if (!ids.has(String(body.start_depot_id)) || !ids.has(String(body.end_depot_id)))
      throw new HttpError(404,'起点或终点粮库不存在');
  };
  const routeCreate = asyncRoute(async (req,res) => {
    await checkDepots(req.body);
    const record = {
      route_id:repository.nextId('routes','route_id'), route_name:req.body.route_name,
      start_depot_id:String(req.body.start_depot_id), end_depot_id:String(req.body.end_depot_id),
      distance_km:req.body.distance_km, route_status:req.body.route_status || '正常', remark:req.body.remark || ''
    };
    await repository.insertRow('routes',record);
    ok(res,record);
  });
  const routeUpdate = asyncRoute(async (req,res) => {
    if (repository.pool) {
      await checkDepots(req.body);
      const row = await withTransaction(repository, async connection => {
        const [[existing]] = await connection.execute('SELECT * FROM t_route WHERE route_id=? FOR UPDATE', [req.params.id]);
        if (!existing) throw new HttpError(404, '路线不存在');
        const patch = Object.fromEntries(['route_name','start_depot_id','end_depot_id','distance_km','route_status','remark']
          .filter(key => req.body[key] !== undefined).map(key => [key, req.body[key]]));
        const merged = { ...existing, ...patch };
        if (String(merged.start_depot_id) === String(merged.end_depot_id)) throw new HttpError(400, '起点和终点不能相同');
        const [depots] = await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id IN (?,?)', [merged.start_depot_id, merged.end_depot_id]);
        if (depots.length !== 2) throw new HttpError(404, '起点或终点粮库不存在');
        const keys = Object.keys(patch);
        if (keys.length) await connection.execute(`UPDATE t_route SET ${keys.map(key => `${key}=?`).join(',')} WHERE route_id=?`,
          [...keys.map(key => patch[key]), req.params.id]);
        const endpointsChanged = ['start_depot_id', 'end_depot_id'].some(key => String(existing[key]) !== String(merged[key]));
        if (merged.route_status === '废弃' || endpointsChanged) {
          const tables = await externalTables(connection);
          const reason = merged.route_status === '废弃' ? '路线已停用，不再参与风险评估' : '路线端点已变更，原观测不再适用';
          if (tables.has('t_risk_event')) {
            const key = `traffic:route:${req.params.id}`;
            const [[risk]] = await connection.execute('SELECT risk_id,evidence FROM t_risk_event WHERE active_key=? AND status=? FOR UPDATE', [key, 'active']);
            if (risk) {
              let evidence;
              try { evidence = JSON.parse(risk.evidence); } catch { evidence = {}; }
              await connection.execute("UPDATE t_risk_event SET status='recovered',active_key=?,updated_at=NOW(),recovered_at=NULL,evidence=? WHERE risk_id=?",
                [`${key}:closed:${risk.risk_id}`, JSON.stringify({ ...evidence, archive_reason: reason }), risk.risk_id]);
            }
          }
          if (tables.has('t_external_snapshot')) await connection.execute("UPDATE t_external_snapshot SET available=0,error_message=? WHERE kind='traffic' AND route_id=? AND available=1", [reason, req.params.id]);
        }
        return normalizeRow(merged);
      });
      invalidateRouteSource(repository, req.params.id);
      return ok(res, row);
    }
    const existing = await repository.selectRow('routes','route_id',req.params.id);
    if (!existing) throw new HttpError(404,'路线不存在');
    const merged = { ...existing, ...req.body };
    await checkDepots(merged);
    const patch = {};
    for (const field of ['route_name','start_depot_id','end_depot_id','distance_km','route_status','remark'])
      if (req.body[field] !== undefined) patch[field] = ['start_depot_id','end_depot_id'].includes(field) ? String(req.body[field]) : req.body[field];
    const row = await repository.updateRow('routes','route_id',req.params.id,patch);
    ok(res,row);
  });
  const routeRemove = asyncRoute(async (req,res) => {
    if (repository.pool) {
      await withTransaction(repository, async connection => {
        const [[route]] = await connection.execute('SELECT route_id FROM t_route WHERE route_id=? FOR UPDATE', [req.params.id]);
        if (!route) throw new HttpError(404, '路线不存在');
        const tables = await externalTables(connection);
        const riskKey = `traffic:route:${req.params.id}`;
        const [risks] = tables.has('t_risk_event') ? await connection.execute('SELECT risk_id FROM t_risk_event WHERE active_key=? OR active_key LIKE ? LIMIT 1', [riskKey, `${riskKey}:%`]) : [[]];
        const [snapshots] = tables.has('t_external_snapshot') ? await connection.execute("SELECT snapshot_id FROM t_external_snapshot WHERE kind='traffic' AND route_id=? LIMIT 1", [req.params.id]) : [[]];
        if (risks.length || snapshots.length) throw new HttpError(409, '该路线已有风险或观测记录，请改为「废弃」以保留历史，不能直接删除');
        try { await connection.execute('DELETE FROM t_route WHERE route_id=?', [req.params.id]); }
        catch (error) {
          if (error.code === 'ER_ROW_IS_REFERENCED_2') throw new HttpError(409, '该路线已有业务引用，请停用而不是删除');
          throw error;
        }
      });
      invalidateRouteSource(repository, req.params.id);
      return ok(res, null);
    }
    if (!(await repository.deleteRow('routes','route_id',req.params.id))) throw new HttpError(404,'路线不存在');
    ok(res,null);
  });

  router.use('/vehicles', resourceRoutes(repository,{owner:'3号',key:'vehicles',idKey:'vehicle_id',allowRoles:auth.allowRoles,roles,create:vehicleCreate,update:vehicleUpdate,remove:vehicleRemove}));
  router.use('/routes', resourceRoutes(repository,{owner:'3号',key:'routes',idKey:'route_id',allowRoles:auth.allowRoles,roles,create:routeCreate,update:routeUpdate,remove:routeRemove}));
  return router;
}
