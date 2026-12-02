import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
import { asyncRoute, HttpError, ok } from '../../shared/http.js';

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
    if (!(await repository.deleteRow('routes','route_id',req.params.id))) throw new HttpError(404,'路线不存在');
    ok(res,null);
  });

  router.use('/vehicles', resourceRoutes(repository,{owner:'3号',key:'vehicles',idKey:'vehicle_id',allowRoles:auth.allowRoles,roles,create:vehicleCreate,update:vehicleUpdate,remove:vehicleRemove}));
  router.use('/routes', resourceRoutes(repository,{owner:'3号',key:'routes',idKey:'route_id',allowRoles:auth.allowRoles,roles,create:routeCreate,update:routeUpdate,remove:routeRemove}));
  return router;
}
