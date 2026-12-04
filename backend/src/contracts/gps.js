// 1号冻结字段；2号实现transport-tasks，3号实现gps模拟、位置及告警。
export function addGpsContracts(schemas,definitions){
 const id={$ref:'#/components/schemas/Id'},ts={$ref:'#/components/schemas/Timestamp'};
 const object=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required});
 const str=(maxLength=200)=>({type:'string',maxLength});
 const request={type:'string',minLength:8,maxLength:64,pattern:'^[A-Za-z0-9_-]+$'};
 const states={type:'string',enum:['assigned','in_transit','arrived','closed','cancelled']};
 const simStates={type:'string',enum:['running','paused','completed','stopped','failed']};
 const sources={type:'string',enum:['LEGACY','MANUAL','GPS_SIMULATOR','GPS_DEVICE']};
 const point={type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'WGS84 [经度,纬度]，交给Leaflet时交换顺序'};
 schemas.TransportPlanWrite=object({transfer_id:id,route_id:id,request_id:request,groups:{type:'array',minItems:1,maxItems:10,items:object({vehicle_type:{type:'string',minLength:1,maxLength:50},capacity:{$ref:'#/components/schemas/PositiveQuantity'},count:{type:'integer',minimum:1,maximum:50}},['vehicle_type','capacity','count'])}},['transfer_id','route_id','request_id','groups']);
 schemas.TransportPlan=object({plan_id:id,transfer_id:id,vehicle_count:{type:'integer'},total_capacity:{type:'number'},quantity:{$ref:'#/components/schemas/PositiveQuantity'},replayed:{type:'boolean'},tasks:{type:'array',items:{$ref:'#/components/schemas/TransportTask'}}});
 schemas.TransportTaskWrite=object({transfer_id:id,vehicle_id:id,route_id:id,request_id:request},['transfer_id','vehicle_id','route_id','request_id']);
 schemas.TransportTask=object({task_id:id,transfer_id:id,vehicle_id:id,plate_no:str(30),route_id:id,source_depot_id:id,target_depot_id:id,status:states,created_by:id,created_at:ts,updated_at:ts,
  ...Object.fromEntries(['driver_name','route_name','route_status','material_name','source_depot_name','target_depot_name','transfer_status','close_reason'].map(key=>[key,{...str(),nullable:true}])),closed_at:{...ts,nullable:true},
  ...Object.fromEntries(['capacity','quantity','transfer_quantity','target_longitude','target_latitude'].map(key=>[key,{type:'number',nullable:true}]))});
 schemas.TransportTask.properties.plan_id={...id,nullable:true};
 schemas.TransportTaskDetail=object({...schemas.TransportTask.properties,current_location:{$ref:'#/components/schemas/GpsLocation',nullable:true},simulation:{$ref:'#/components/schemas/GpsSimulation',nullable:true},location_stale:{type:'boolean'},
  ...Object.fromEntries(['remaining_m','remaining_seconds','demo_remaining_seconds'].map(key=>[key,{type:'number',nullable:true}])),
  distance_source:{...str(),nullable:true},journey_note:str(),estimated_arrival_at:{...ts,nullable:true},calculated_at:{...ts,nullable:true}});
 schemas.GpsSimulationStart=object({task_id:id,request_id:request,time_scale:{type:'integer',minimum:1,maximum:120},speed_kmh:{type:'number',minimum:1,maximum:120}},['task_id','request_id']);
 schemas.GpsSimulationAction=object({});
 schemas.GpsSimulationResume=object({switch_to_simulation:{type:'boolean'}});
 schemas.GpsSimulationStop=object({reason:{type:'string',minLength:1,maxLength:200}},['reason']);
 schemas.GpsSimulation=object({simulation_id:id,task_id:id,status:simStates,source_type:{type:'string',enum:['GPS_SIMULATOR']},time_scale:{type:'integer'},speed_kmh:{type:'number'},progress_m:{type:'number'},planned_distance_km:{type:'number'},planned_duration_sec:{type:'integer'},planned_at:ts,updated_at:ts,coordinate_system:{type:'string',enum:['WGS84']},coordinates:{type:'array',items:point},geometry_source:str(40),navigation_note:str(),sequence_no:{type:'string'},stop_reason:{...str(),nullable:true}});
 schemas.GpsLocation=object({location_id:id,vehicle_id:id,task_id:{...id,nullable:true},transfer_id:{...id,nullable:true},simulation_id:{...id,nullable:true},source_type:sources,coordinate_system:{type:'string',enum:['WGS84']},longitude:{type:'number'},latitude:{type:'number'},speed:{type:'number',nullable:true},transport_status:str(30),update_time:ts,received_at:{...ts,nullable:true},sequence_no:{type:'string',nullable:true}});
 schemas.GpsAlarmProcess=object({action:{type:'string',enum:['confirm','resolve']},note:{type:'string',minLength:1,maxLength:200}},['action','note']);
 schemas.GpsAlarm=object({alarm_id:id,task_id:id,vehicle_id:id,simulation_id:{...id,nullable:true},source_type:sources,kind:{type:'string',enum:['overspeed','deviation','location_stale']},status:{type:'string',enum:['active','recovered']},threshold_snapshot:{type:'object'},evidence:{type:'object'},triggered_at:ts,last_seen_at:ts,process_status:{type:'string',enum:['pending','confirmed','handled']}});
 schemas.GpsCapabilities=object({schema_version:str(64),schema_ready:{type:'boolean'},enabled:{type:'boolean'},worker_registered:{type:'boolean'},scheduler_running:{type:'boolean'},suspended_after_restore:{type:'boolean'},last_error:{...str(100),nullable:true},data_mode:{type:'string',enum:['demo','mysql']},coordinate_system:{type:'string',enum:['WGS84']},default_time_scale:{type:'integer'},tick_interval_ms:{type:'integer'},message:str(500),endpoints:{type:'array',items:{type:'object'}}});
 const pagination={page:{type:'integer',minimum:1},page_size:{type:'integer',minimum:1,maximum:100}};
 Object.assign(schemas.GpsCapabilities.properties,{default_speed_kmh:{type:'integer'},stale_after_seconds:{type:'integer'}});
 Object.assign(schemas.GpsAlarm.properties,{processed_by:{...id,nullable:true},processed_at:{...ts,nullable:true},process_note:{...str(),nullable:true},recovered_at:{...ts,nullable:true}});
 const flag={type:'string',enum:['1']};
 const add=(method,path,owner,summary,permission,extra={})=>definitions.push({method,path,owner,summary,permission,state:'implemented',...extra});
 add('get','/gps/capabilities','1号','定位模拟配置及实际就绪状态','gps:read',{state:'implemented',response:'GpsCapabilities'});
 add('post','/transport-plans','1号','按车型载重和数量安排车队，分配每车载量，不改变库存','transport:assign',{body:'TransportPlanWrite',response:'TransportPlan'});
 add('get','/transport-tasks','2号','查询权限范围内的车辆运输任务','gps:read',{query:{...pagination,transfer_id:id,vehicle_id:id,depot_id:id,status:states},list:true,response:'TransportTask'});
 add('post','/transport-tasks','2号','给调拨单关联车辆与路线（不改变库存）','transport:assign',{body:'TransportTaskWrite',response:'TransportTask'});
 add('get','/transport-tasks/{id}','2号','查询车辆运输任务详情及剩余行程','gps:read',{query:{geometry:flag,road_estimate:flag},response:'TransportTaskDetail'});
 add('get','/gps/simulations','3号','查询权限范围内的模拟任务','gps:read',{query:{...pagination,task_id:id,status:simStates},list:true,response:'GpsSimulation'});
 add('post','/gps/simulations','3号','显式启动在途调拨模拟（不自动发运或收货）','gps:simulate',{body:'GpsSimulationStart',response:'GpsSimulation'});
 add('get','/gps/simulations/{id}','3号','查询模拟任务及道路规划快照','gps:read',{response:'GpsSimulation'});
 for(const [action,title]of [['pause','暂停'],['resume','继续'],['stop','停止']])add('post','/gps/simulations/{id}/'+action,'3号',title+'车辆定位模拟','gps:simulate',{...(action==='stop'?{body:'GpsSimulationStop'}:{body:action==='resume'?'GpsSimulationResume':'GpsSimulationAction',bodyOptional:true}),response:'GpsSimulation'});
 add('get','/gps/locations','3号','按任务或车辆查询定位增量（after_location_id游标）','gps:read',{query:{...pagination,vehicle_id:id,task_id:id,simulation_id:id,after_location_id:id,start_time:ts,end_time:ts,order:{type:'string',enum:['ascending']},latest_simulation:flag},list:true,response:'GpsLocation'});
 add('get','/gps/alarms','3号','查询权限范围内的运输异常','gps:read',{query:{...pagination,task_id:id,vehicle_id:id,status:{type:'string',enum:['active','recovered']},kind:{type:'string',enum:['overspeed','deviation','location_stale']}},list:true,response:'GpsAlarm'});
 add('post','/gps/alarms/{id}/process','3号','记录运输异常处理意见，保持异常触发历史','gps:simulate',{body:'GpsAlarmProcess',response:'GpsAlarm'});
}
