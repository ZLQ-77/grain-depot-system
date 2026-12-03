import { hashPassword } from '../shared/password.js';
const now = new Date();
const recent = new Date(now.getTime() - 10 * 60000).toISOString();
const old = new Date(now.getTime() - 30 * 3600000).toISOString();
// 城市附近的 WGS84 示例点位，不代表真实粮库位置、库存或人员。
export const demoSnapshot = {
  depots: [
    { depot_id:'1', depot_code:'HB-WH-001', depot_name:'武汉示范粮库', depot_type:'示范库', area_code:'420100', address:'武汉市示例点位', longitude:114.305393, latitude:30.593099, total_capacity:20000, status:'正常', update_time:recent },
    { depot_id:'2', depot_code:'HB-XG-002', depot_name:'孝感示范粮库', depot_type:'示范库', area_code:'420900', address:'孝感市示例点位', longitude:113.916902, latitude:30.924568, total_capacity:15000, status:'正常', update_time:recent },
    { depot_id:'3', depot_code:'HB-JZ-003', depot_name:'荆州示范粮库', depot_type:'示范库', area_code:'421000', address:'荆州市示例点位', longitude:112.239741, latitude:30.335165, total_capacity:18000, status:'正常', update_time:recent },
    { depot_id:'4', depot_code:'HB-HG-004', depot_name:'黄冈示范粮库', depot_type:'示范库', area_code:'421100', address:'黄冈市示例点位', longitude:114.872316, latitude:30.453906, total_capacity:10000, status:'维护中', update_time:recent }
  ],
  materials: [
    { material_id:'1', material_code:'WHEAT-01', material_name:'一级小麦', grain_type:'小麦', grade:'一级', unit:'吨', moisture_standard:12.5 },
    { material_id:'2', material_code:'RICE-01', material_name:'一级稻谷', grain_type:'稻谷', grade:'一级', unit:'吨', moisture_standard:13.5 }
  ],
  inventories: [
    { inventory_id:'1', depot_id:'1', material_id:'1', stock_quantity:8000, available_quantity:7600, storage_capacity:8000, update_time:recent },
    { inventory_id:'2', depot_id:'1', material_id:'2', stock_quantity:4000, available_quantity:3800, storage_capacity:4000, update_time:recent },
    { inventory_id:'3', depot_id:'2', material_id:'1', stock_quantity:6000, available_quantity:5700, storage_capacity:6000, update_time:recent },
    { inventory_id:'4', depot_id:'3', material_id:'2', stock_quantity:9000, available_quantity:8500, storage_capacity:9000, update_time:recent }
  ],
  weather: [
    { weather_id:'1', area_code:'420100', weather_type:'多云', temperature:18.2, rainfall:0, wind_level:'2级', collect_time:recent, data_source:'模拟数据' }
  ],
  iot: [
    { iot_id:'1', depot_id:'1', warehouse_id:'1', device_code:'S-WH-01', temperature:21.6, humidity:56.3, collect_time:recent, data_status:'正常' },
    { iot_id:'2', depot_id:'2', warehouse_id:'3', device_code:'S-XG-01', temperature:22.1, humidity:58.2, collect_time:recent, data_status:'正常' }
  ],
  vehicles: [
    { vehicle_id:'1', plate_no:'鄂A·示例01', vehicle_type:'粮食运输车', capacity:30, driver_name:'示例司机甲', driver_phone:'', status:'运输中' },
    { vehicle_id:'2', plate_no:'鄂A·示例02', vehicle_type:'粮食运输车', capacity:25, driver_name:'示例司机乙', driver_phone:'', status:'空闲' }
  ],
  locations: [
    { location_id:'1', vehicle_id:'1', longitude:114.1, latitude:30.7, speed:52, transport_status:'运输中', update_time:recent },
    { location_id:'2', vehicle_id:'2', longitude:112.3, latitude:30.4, speed:0, transport_status:'空闲', update_time:old }
  ],
  routes: [
    { route_id:'1', route_name:'武汉—孝感示意线', start_depot_id:'1', end_depot_id:'2', distance_km:65, route_status:'正常', remark:'点位之间的示意连线，不代表实际道路或导航距离' },
    { route_id:'2', route_name:'孝感—荆州示意线', start_depot_id:'2', end_depot_id:'3', distance_km:190, route_status:'临时封闭', remark:'点位之间的示意连线' }
  ],
  envThresholds: [
    { threshold_id:'1', depot_id:'1', temperature_min:10, temperature_max:20, humidity_min:40, humidity_max:50, updated_by:'1', update_time:recent },
    { threshold_id:'2', depot_id:'2', temperature_min:15, temperature_max:28, humidity_min:45, humidity_max:65, updated_by:'1', update_time:recent }
  ],
  alarms: [
    // 关联迁移示例：原粮库级告警，source_iot_id 对应的采集已确认属于仓房1，迁移为仓房口径并保留来源。
    { alarm_id:'1', kind:'temperature', depot_id:'1', warehouse_id:'1', inventory_id:null, source_iot_id:'1', trigger_value:21.6,
      latest_value:21.6, lower_limit_snapshot:10, upper_limit_snapshot:20, status:'active',
      triggered_at:recent, last_seen_at:recent, last_sample_time:recent, recovered_at:null,
      active_key:'temperature:warehouse:1', migrated_from:'temperature:1', source:'warehouse_iot' }
  ]
};
export const demoUsers = [
  { user_id:'1', username:'admin', real_name:'系统管理员', role:'系统管理员', status:'正常' },
  { user_id:'2', username:'keeper', real_name:'粮库管理员', role:'粮库管理员', status:'正常' },
  { user_id:'3', username:'dispatcher', real_name:'调度员', role:'调度员', status:'正常' },
  { user_id:'4', username:'enterprise', real_name:'企业管理员', role:'企业管理员', status:'正常' }
].map(user => ({ ...user, password: hashPassword('GrainDemo123!') }));
