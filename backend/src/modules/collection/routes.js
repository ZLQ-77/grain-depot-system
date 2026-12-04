import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
import { asyncRoute, HttpError, ok } from '../../shared/http.js';
import { recordIotSample, recordIotBatch, validateCollectTime } from './service.js';
import { manualLocation } from '../gps/service.js';
import { hasTrackingTable } from '../transport/service.js';
import { requireGpsSchema } from '../gps/schema.js';
import { config } from '../../config.js';

export function collectionRoutes(repository, auth) {
  const router = Router();
  const roles = ['粮库管理员'];
  const allow = auth.allowRoles(...roles);

  const requireDepot = async id => {
    const snapshot = await repository.getSnapshot();
    if (!(snapshot.depots || []).some(row => String(row.depot_id) === String(id))) throw new HttpError(404,'粮库不存在');
    return snapshot;
  };

  // 粮情采集：采集记录与温湿度告警在同一事务内写入，失败全部回滚。
  const createIot = asyncRoute(async (req,res) => {
    const snapshot = await requireDepot(req.body.depot_id);
    const record = {
      iot_id:repository.nextId('iot','iot_id'), depot_id:String(req.body.depot_id),
      device_code:req.body.device_code, temperature:req.body.temperature, humidity:req.body.humidity,
      collect_time:req.body.collect_time || new Date().toISOString(), data_status:'正常'
    };
    validateCollectTime(record.collect_time);
    const saved = await recordIotSample(repository, record, { snapshot });
    ok(res, saved);
  });

  const createWeather = asyncRoute(async (req,res) => {
    const record = {
      weather_id:repository.nextId('weather','weather_id'), area_code:req.body.area_code,
      weather_type:req.body.weather_type, temperature:req.body.temperature, rainfall:req.body.rainfall,
      wind_level:req.body.wind_level || '', collect_time:req.body.collect_time || new Date().toISOString(),
      data_source:req.body.data_source || '人工录入'
    };
    validateCollectTime(record.collect_time);
    await repository.insertRow('weather',record);
    ok(res,record);
  });

  const createLocation = asyncRoute(async (req,res) => {
    const snapshot = await repository.getSnapshot();
    if (!(snapshot.vehicles || []).some(row => String(row.vehicle_id) === String(req.body.vehicle_id)))
      throw new HttpError(404,'车辆不存在');
    const record = {
      location_id:repository.nextId('locations','location_id'), vehicle_id:String(req.body.vehicle_id),
      longitude:req.body.longitude, latitude:req.body.latitude, speed:req.body.speed ?? 0,
      transport_status:req.body.transport_status, update_time:req.body.update_time || new Date().toISOString()
    };
    validateCollectTime(record.update_time, Date.now(), '定位时间');
    if(repository.pool&&await hasTrackingTable(repository.pool,'t_transport_task')){
      await requireGpsSchema(repository);
      return ok(res,await manualLocation(repository,req.user,record,config.gps));
    }
    // 老库仍可补录；006升级后由服务端标注来源，客户端不能伪装GPS设备。
    if(repository.pool){
      const [columns]=await repository.pool.execute("SELECT column_name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='t_vehicle_location' AND column_name IN ('source_type','coordinate_system','received_at')");
      const names=new Set(columns.map(row=>row.column_name??row.COLUMN_NAME));
      if(names.has('source_type'))record.source_type='MANUAL';
      if(names.has('coordinate_system'))record.coordinate_system='WGS84';
      if(names.has('received_at'))record.received_at=new Date().toISOString();
    }
    await repository.insertRow('locations',record);
    ok(res,record);
  });

  // 一键模拟采集：围绕该粮库阈值生成正常/超限交替的样本，逐条写入并评估告警。
  const simulate = asyncRoute(async (req,res) => {
    const depotId = String(req.body.depot_id);
    const snapshot = await requireDepot(depotId);
    const count = req.body.count ?? 10;
    const threshold = (snapshot.envThresholds || []).find(row => String(row.depot_id) === depotId) || null;
    const base = threshold ? {
      temperature_max:Number(threshold.temperature_max), temperature_min:Number(threshold.temperature_min),
      humidity_max:Number(threshold.humidity_max), humidity_min:Number(threshold.humidity_min)
    } : { temperature_max:28, temperature_min:10, humidity_max:70, humidity_min:40 };
    const now = Date.now();
    const records = [];
    for (let i = 0; i < count; i++) {
      const over = i % 2 === 1;
      records.push({
        iot_id:repository.nextId('iot','iot_id'), depot_id:depotId, device_code:`SIM-${depotId}`,
        temperature:Number((over ? base.temperature_max + 2.5 : (base.temperature_min + base.temperature_max)/2).toFixed(2)),
        humidity:Number((over ? base.humidity_min - 3 : (base.humidity_min + base.humidity_max)/2).toFixed(2)),
        collect_time:new Date(now - (count - 1 - i) * 1000).toISOString(), data_status:'正常'
      });
    }
    // 整批一个事务：任一条失败整批回滚，避免部分采集入库、部分告警缺失。
    const result = await recordIotBatch(repository, records, { now, snapshot });
    ok(res,{ depot_id:depotId, count:result.count, items:result.items, rollback:result.rollback, data_mode:repository.mode });
  });

  router.post('/iot/simulate',allow,simulate);
  for (const [path,key,idKey,create] of [
    ['weather','weather','weather_id',createWeather],
    ['iot','iot','iot_id',createIot],
    ['locations','locations','location_id',createLocation]
  ]) router.use('/'+path, resourceRoutes(repository,{owner:'3号',key,idKey,allowRoles:auth.allowRoles,roles:key==='locations'?[...roles,'企业管理员']:roles,appendOnly:true,create}));
  return router;
}
