import { HttpError } from '../../shared/http.js';
import { normalizeRow, normalizeRows, toDbDateTime, withTransaction, isDuplicate } from '../../data/writer.js';
import { requestHash, lockTask, checkTaskResources, paged } from '../transport/service.js';
import { assertTrackingTaskAccess, trackingScope } from './scope.js';
import { GPS_SCHEMA } from './schema.js';
import { distanceMeters, distanceFromPath, measurePath, pointAt, planDriving, validPoint, NAVIGATION_NOTE } from './geometry.js';

const dbTime = ms => toDbDateTime(new Date(ms).toISOString());
const milliseconds = value => value instanceof Date ? value.getTime() : !value ? NaN : Date.parse(/Z$|[+-]\d\d:\d\d$/.test(value)?value:value.replace(' ','T')+'+08:00');
const jsonObject = value => typeof value==='string'?JSON.parse(value):value;
const pointOf = (longitude,latitude) => [longitude==null?NaN:Number(longitude),latitude==null?NaN:Number(latitude)];
const active = status => ['running','paused'].includes(status);

export function simulationView(row,{geometry=true}={}) {
  const {geometry_wgs84,request_hash,request_id,active_task_id,...safe}=normalizeRow(row);
  return {...safe,sequence_no:String(row.sequence_no),coordinate_system:'WGS84',source_type:'GPS_SIMULATOR',navigation_note:NAVIGATION_NOTE,
    ...(geometry?{coordinates:jsonObject(geometry_wgs84)}:{})};
}

async function endpoints(connection,task) {
  const [rows]=await connection.execute('SELECT depot_id,longitude,latitude FROM t_grain_depot WHERE depot_id IN (?,?)',[task.source_depot_id,task.target_depot_id]);
  const map=new Map(rows.map(row=>[String(row.depot_id),pointOf(row.longitude,row.latitude)]));
  const points=[map.get(String(task.source_depot_id)),map.get(String(task.target_depot_id))];
  if(!points.every(validPoint))throw new HttpError(409,'调拨粮库缺少有效坐标');
  return points;
}
function assertInTransit(task,transfer) {
  if(task.status!=='in_transit'||transfer.status!=='in_transit')throw new HttpError(409,'只有已发运、仍在途的任务允许模拟');
}
async function addLocation(connection,task,location) {
  const [insert]=await connection.execute(`INSERT INTO t_vehicle_location(vehicle_id,task_id,transfer_id,simulation_id,longitude,latitude,speed,
    transport_status,update_time,received_at,source_type,sequence_no) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  [task.vehicle_id,task.task_id??null,task.transfer_id??null,location.simulation_id??null,location.longitude,location.latitude,location.speed,
    location.transport_status,location.update_time,location.received_at,location.source_type,location.sequence_no??null]);
  return locationView({location_id:String(insert.insertId),vehicle_id:task.vehicle_id,task_id:task.task_id??null,transfer_id:task.transfer_id??null,
    simulation_id:location.simulation_id??null,coordinate_system:'WGS84',sequence_no:location.sequence_no??null,...location});
}
export const locationView = row => ({...normalizeRow(row),sequence_no:row.sequence_no==null?null:String(row.sequence_no)});

async function syncTrackingAlarm(connection,task,{kind,source,simulationId,violated,value,threshold,unit,location,stamp}) {
  const key=`gps:${kind}:task:${task.task_id}:source:${source}`;
  const [[alarm]]=await connection.execute('SELECT alarm_id FROM t_vehicle_tracking_alarm WHERE active_key=? FOR UPDATE',[key]);
  if(!violated){if(alarm)await connection.execute("UPDATE t_vehicle_tracking_alarm SET status='recovered',active_key=NULL,recovered_at=? WHERE alarm_id=?",[stamp,alarm.alarm_id]);return;}
  const evidence=JSON.stringify({value,location_id:location.location_id,position_at:location.update_time,unit});
  if(alarm){await connection.execute('UPDATE t_vehicle_tracking_alarm SET last_seen_at=?,evidence=? WHERE alarm_id=?',[stamp,evidence,alarm.alarm_id]);return;}
  await connection.execute(`INSERT INTO t_vehicle_tracking_alarm(task_id,simulation_id,vehicle_id,kind,source_type,active_key,threshold_snapshot,evidence,triggered_at,last_seen_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`,[task.task_id,simulationId??null,task.vehicle_id,kind,source,key,JSON.stringify({value:threshold,unit}),evidence,stamp,stamp]);
}
async function observeLocation(connection,task,location,settings,coordinates) {
  const point=pointOf(location.longitude,location.latitude);
  const standard={source:location.source_type,simulationId:location.simulation_id,location,stamp:toDbDateTime(location.received_at)};
  const speed=Number(location.speed),age=(milliseconds(location.received_at)-milliseconds(location.update_time))/1000;
  if(age<=settings.stale_after_seconds) {
    await syncTrackingAlarm(connection,task,{...standard,kind:'overspeed',threshold:settings.speed_alert_kmh,unit:'km/h',value:speed,violated:speed>settings.speed_alert_kmh});
    if(coordinates?.length>=2){const distance=distanceFromPath(point,coordinates);
      await syncTrackingAlarm(connection,task,{...standard,kind:'deviation',threshold:settings.deviation_alert_m,unit:'m',value:Math.round(distance),violated:distance>settings.deviation_alert_m});}
  }
  await syncTrackingAlarm(connection,task,{...standard,kind:'location_stale',threshold:settings.stale_after_seconds,unit:'s',value:Math.round(age),violated:age>settings.stale_after_seconds});
}

async function appendSimulationPoint(connection,task,simulation,coordinates,progress,sequence,now,settings,ended=false) {
  if(!(Number(simulation.planned_distance_km)>0))throw new HttpError(409,'道路快照里程无效');
  const [longitude,latitude]=pointAt(coordinates,measurePath(coordinates),progress/(Number(simulation.planned_distance_km)*1000));
  const stamp=dbTime(now);
  const location=await addLocation(connection,task,{longitude,latitude,simulation_id:String(simulation.simulation_id),sequence_no:String(sequence),
    speed:ended?0:Number(simulation.speed_kmh),transport_status:ended?'模拟到达，待收货':'模拟运输中',update_time:stamp,received_at:stamp,source_type:'GPS_SIMULATOR'});
  await observeLocation(connection,task,location,settings,undefined);
  return location;
}

export async function startSimulation(repository,user,body,settings,planner=planDriving) {
  const timeScale=body.time_scale??settings.default_time_scale,speed=body.speed_kmh??settings.default_speed_kmh;
  const hash=requestHash([String(user.user_id),body.task_id,timeScale,speed]);
  async function replay(connection){
    const [[row]]=await connection.execute('SELECT * FROM t_gps_simulation WHERE request_id=?',[body.request_id]);
    if(row&&row.request_hash!==hash)throw new HttpError(409,'请求编号已经用于另一模拟操作');
    return row?{simulation:simulationView(row),replayed:true}:null;
  }
  const repeated=await replay(repository.pool);if(repeated)return repeated;
  const task=await assertTrackingTaskAccess(repository,user,body.task_id);
  if(task.status!=='in_transit')throw new HttpError(409,'只有已经发运、处于在途的任务允许模拟');
  const [[route]]=await repository.pool.execute('SELECT route_status FROM t_route WHERE route_id=?',[task.route_id]);
  if(route?.route_status!=='正常')throw new HttpError(409,'路线已封闭或停用，不能启动模拟');
  const points=await endpoints(repository.pool,task);
  const plan=await planner(...points);
  try{
    return await withTransaction(repository,async connection=>{
      const [[gate]]=await connection.execute('SELECT version FROM t_foundation_migration WHERE version=? FOR UPDATE',[GPS_SCHEMA.version]);
      if(!gate)throw new HttpError(503,'车辆定位基础结构未就绪');
      const {task:locked,transfer}=await lockTask(connection,body.task_id);
      const repeated=await replay(connection);if(repeated)return repeated;
      assertInTransit(locked,transfer);await checkTaskResources(connection,locked,transfer.quantity);
      if(JSON.stringify(await endpoints(connection,locked))!==JSON.stringify(points))throw new HttpError(409,'粮库坐标已变更，请重试规划');
      const [[count]]=await connection.execute('SELECT COUNT(*) AS total FROM t_gps_simulation WHERE active_task_id IS NOT NULL');
      if(Number(count.total)>=settings.max_active_tasks)throw new HttpError(409,'活动模拟已达上限，请先停止其他模拟');
      const [[recordCount]]=await connection.execute('SELECT COUNT(*) AS total FROM t_vehicle_location WHERE task_id=? AND simulation_id IS NOT NULL',[locked.task_id]);
      if(Number(recordCount.total)>=settings.max_points_per_task)throw new HttpError(409,'运输任务的模拟定位点已达上限');
      const stamp=dbTime(Date.now());
      const [created]=await connection.execute(`INSERT INTO t_gps_simulation(task_id,active_task_id,status,geometry_wgs84,geometry_source,planned_at,
        planned_distance_km,planned_duration_sec,time_scale,speed_kmh,sequence_no,last_tick_at,simulated_at,request_id,request_hash,created_by,created_at,updated_at)
        VALUES(?,?,'running',?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)`,[locked.task_id,locked.task_id,JSON.stringify(plan.coordinates),plan.source,toDbDateTime(plan.planned_at),
        plan.distance_m/1000,plan.duration_sec,timeScale,speed,stamp,stamp,body.request_id,hash,user.user_id,stamp,stamp]);
      const [[simulation]]=await connection.execute('SELECT * FROM t_gps_simulation WHERE simulation_id=?',[created.insertId]);
      await appendSimulationPoint(connection,locked,simulation,plan.coordinates,0,1,Date.now(),settings);
      return {simulation:simulationView(simulation),replayed:false};
    });
  }catch(error){if(!isDuplicate(error))throw error;const repeated=await replay(repository.pool);if(repeated)return repeated;throw new HttpError(409,'该运输任务已有正在运行或暂停的模拟');}
}

export async function controlSimulation(repository,user,id,action,body,settings) {
  const preview=await getSimulation(repository,user,id,{geometry:false});
  return withTransaction(repository,async connection=>{
    const {task,transfer}=await lockTask(connection,preview.task_id);
    const [[record]]=await connection.execute('SELECT * FROM t_gps_simulation WHERE simulation_id=? FOR UPDATE',[id]);
    if(!record||!active(record.status))throw new HttpError(409,'模拟已经结束');
    let status,stopReason=null,sequence=BigInt(record.sequence_no);
    if(action==='resume'){
      if(record.status!=='paused')throw new HttpError(409,'只可继续已暂停的模拟');
      assertInTransit(task,transfer);await checkTaskResources(connection,task,transfer.quantity);
      const [[latest]]=await connection.execute('SELECT source_type,location_id FROM t_vehicle_location WHERE task_id=? ORDER BY update_time DESC,location_id DESC LIMIT 1',[task.task_id]);
      if(latest?.source_type==='MANUAL'){
        if(body?.switch_to_simulation!==true)throw new HttpError(409,'存在人工补点，请确认切换回原模拟进度（保留人工历史）');
        const [[count]]=await connection.execute('SELECT COUNT(*) AS total FROM t_vehicle_location WHERE task_id=? AND simulation_id IS NOT NULL',[task.task_id]);
        if(Number(count.total)>=settings.max_points_per_task)throw new HttpError(409,'任务定位点已达上限');
        sequence++;
        await appendSimulationPoint(connection,task,record,jsonObject(record.geometry_wgs84),Number(record.progress_m),sequence,Date.now(),settings);
      }
      status='running';
    }else if(action==='pause'){
      if(record.status!=='running')throw new HttpError(409,'只可暂停运行中的模拟');
      status='paused';stopReason='操作员暂停';
    }else{status='stopped';stopReason=body.reason;}
    const stamp=dbTime(Date.now());
    await connection.execute('UPDATE t_gps_simulation SET status=?,stop_reason=?,active_task_id=?,last_tick_at=?,updated_at=?,sequence_no=? WHERE simulation_id=?',
      [status,stopReason,status==='stopped'?null:task.task_id,status==='running'?stamp:null,stamp,String(sequence),id]);
    const [[saved]]=await connection.execute('SELECT * FROM t_gps_simulation WHERE simulation_id=?',[id]);
    return simulationView(saved);
  });
}

export async function advanceSimulation(repository,id,settings,now,signal) {
  const [[reference]]=await repository.pool.execute('SELECT task_id FROM t_gps_simulation WHERE simulation_id=?',[id]);
  if(!reference||signal?.aborted)return;
  return withTransaction(repository,async connection=>{
    const {task,transfer}=await lockTask(connection,reference.task_id);
    const [[row]]=await connection.execute('SELECT * FROM t_gps_simulation WHERE simulation_id=? FOR UPDATE',[id]);
    if(!row||row.status!=='running'||signal?.aborted)return;
    if(task.status!=='in_transit'||transfer.status!=='in_transit'){
      await connection.execute("UPDATE t_gps_simulation SET status='stopped',active_task_id=NULL,last_tick_at=NULL,updated_at=NOW(),stop_reason='调拨已结束' WHERE simulation_id=?",[id]);return;
    }
    try{await checkTaskResources(connection,task,transfer.quantity);}catch(error){
      if(![404,409].includes(error.status))throw error;
      await connection.execute("UPDATE t_gps_simulation SET status='paused',last_tick_at=NULL,updated_at=NOW(),stop_reason=? WHERE simulation_id=?",[error.message,id]);return;
    }
    const [[count]]=await connection.execute('SELECT COUNT(*) AS total FROM t_vehicle_location WHERE task_id=? AND simulation_id IS NOT NULL',[task.task_id]);
    if(Number(count.total)>=settings.max_points_per_task){
      await connection.execute("UPDATE t_gps_simulation SET status='paused',last_tick_at=NULL,updated_at=NOW(),stop_reason='已达到任务定位点上限' WHERE simulation_id=?",[id]);return;
    }
    const elapsed=Math.floor(now/1000)*1000-milliseconds(row.last_tick_at);
    if(Number.isFinite(elapsed)&&elapsed<Math.max(1000,Math.floor(settings.interval_ms/1000)*1000))return;
    const stamp=dbTime(now);
    if(!Number.isFinite(elapsed)||elapsed>settings.interval_ms*2){
      await connection.execute('UPDATE t_gps_simulation SET last_tick_at=?,updated_at=? WHERE simulation_id=?',[stamp,stamp,id]);return;
    }
    const coordinates=jsonObject(row.geometry_wgs84),distance=Number(row.planned_distance_km)*1000;
    const speed=Number(row.speed_kmh),scale=Number(row.time_scale);
    const remainingSec=(distance-Number(row.progress_m))/(speed/3.6);
    const simulatedSeconds=Math.min(remainingSec,elapsed/1000*scale);
    const progress=Math.min(distance,Number(row.progress_m)+speed/3.6*simulatedSeconds);
    const ended=progress>=distance-0.0005,sequence=BigInt(row.sequence_no)+1n;
    await appendSimulationPoint(connection,task,row,coordinates,ended?distance:progress,sequence,now,settings,ended);
    await connection.execute('UPDATE t_gps_simulation SET progress_m=?,sequence_no=?,last_tick_at=?,simulated_at=?,updated_at=?,status=?,active_task_id=? WHERE simulation_id=?',
      [ended?distance:progress,String(sequence),ended?null:stamp,dbTime((milliseconds(row.simulated_at)||now)+simulatedSeconds*1000),stamp,ended?'completed':'running',ended?null:task.task_id,id]);
    if(ended)await connection.execute("UPDATE t_transport_task SET status='arrived',updated_at=NOW() WHERE task_id=?",[task.task_id]);
  });
}

export async function getSimulation(repository,user,id,{geometry=true}={}) {
  const scope=trackingScope(user);
  const [[row]]=await repository.pool.execute(`SELECT s.* FROM t_gps_simulation s JOIN t_transport_task t ON t.task_id=s.task_id WHERE s.simulation_id=? AND ${scope.sql}`,[id,...scope.params]);
  if(!row)throw new HttpError(404,'模拟不存在或无权访问');
  return simulationView(row,{geometry});
}

export async function listTracking(repository,user,query,kind) {
  const scope=trackingScope(user),conditions=[scope.sql],params=[...scope.params];
  const table={simulations:'t_gps_simulation',locations:'t_vehicle_location',alarms:'t_vehicle_tracking_alarm'}[kind];
  const keys={simulations:['task_id','status'],locations:['task_id','vehicle_id','simulation_id'],alarms:['task_id','vehicle_id','status','kind']}[kind];
  for(const key of keys)if(query[key]){conditions.push(`a.${key}=?`);params.push(query[key]);}
  if(kind==='locations'){
    if(query.start_time){conditions.push('a.update_time>=?');params.push(toDbDateTime(query.start_time));}
    if(query.end_time){conditions.push('a.update_time<?');params.push(toDbDateTime(query.end_time));}
    if(query.after_location_id){conditions.push('a.location_id>?');params.push(query.after_location_id);}
    if(query.latest_simulation){conditions.push("a.simulation_id=(SELECT MAX(simulation_id) FROM t_gps_simulation WHERE task_id=a.task_id)");}
  }
  const order={simulations:'a.simulation_id DESC',locations:query.after_location_id||query.order==='ascending'?'a.location_id ASC':'a.update_time DESC,a.location_id DESC',alarms:'a.alarm_id DESC'}[kind];
  const selected=kind==='simulations'?'SELECT a.simulation_id,a.task_id,a.status,a.time_scale,a.speed_kmh,a.progress_m,a.planned_distance_km,a.planned_duration_sec,a.planned_at,a.updated_at,a.geometry_source,a.sequence_no,a.stop_reason':'SELECT a.*';
  const result=await paged(repository.pool,selected,`FROM ${table} a JOIN t_transport_task t ON t.task_id=a.task_id`,conditions,params,order,query);
  return {...result,items:result.items.map(row=>kind==='simulations'?simulationView(row,{geometry:false}):kind==='locations'?locationView(row):alarmView(row))};
}

const alarmView = row => ({...normalizeRow(row),threshold_snapshot:jsonObject(row.threshold_snapshot),evidence:jsonObject(row.evidence)});
export async function processAlarm(repository,user,id,{action,note}) {
  const scope=trackingScope(user);
  return withTransaction(repository,async connection=>{
    const [[preview]]=await connection.execute(`SELECT a.task_id FROM t_vehicle_tracking_alarm a JOIN t_transport_task t ON t.task_id=a.task_id WHERE a.alarm_id=? AND ${scope.sql}`,[id,...scope.params]);
    if(!preview)throw new HttpError(404,'运输异常不存在或无权访问');
    await lockTask(connection,preview.task_id);
    const [[record]]=await connection.execute('SELECT * FROM t_vehicle_tracking_alarm WHERE alarm_id=? FOR UPDATE',[id]);
    const status=action==='confirm'?'confirmed':'handled';
    if(record.process_status==='handled'||record.process_status===status)return alarmView(record);
    await connection.execute('UPDATE t_vehicle_tracking_alarm SET process_status=?,processed_by=?,processed_at=NOW(),process_note=? WHERE alarm_id=?',[status,user.user_id,note,id]);
    const [[saved]]=await connection.execute('SELECT * FROM t_vehicle_tracking_alarm WHERE alarm_id=?',[id]);return alarmView(saved);
  });
}

export async function manualLocation(repository,user,body,settings) {
  return withTransaction(repository,async connection=>{
    const [[reference]]=await connection.execute('SELECT task_id FROM t_transport_task WHERE active_vehicle_id=?',[body.vehicle_id]);
    let task=null;
    if(reference){({task}=await lockTask(connection,reference.task_id));}
    const [[vehicle]]=await connection.execute('SELECT vehicle_id FROM t_vehicle WHERE vehicle_id=? FOR UPDATE',[body.vehicle_id]);
    if(!vehicle)throw new HttpError(404,'车辆不存在');
    const [[current]]=await connection.execute('SELECT task_id FROM t_transport_task WHERE active_vehicle_id=?',[body.vehicle_id]);
    if(String(current?.task_id)!==String(task?.task_id))throw new HttpError(409,'车辆运输任务已变化，请刷新后重试');
    if(task)await assertTrackingTaskAccess({pool:connection},user,task.task_id);
    const [[simulation]]=task?await connection.execute('SELECT * FROM t_gps_simulation WHERE task_id=? ORDER BY simulation_id DESC LIMIT 1',[task.task_id]):[[]];
    if(simulation?.status==='running')throw new HttpError(409,'模拟正在运行，请先暂停，再进行人工补录');
    const {location_id,...position}=body;
    const location=await addLocation(connection,task||vehicle,{...position,source_type:'MANUAL',update_time:toDbDateTime(body.update_time),received_at:dbTime(Date.now())});
    if(task){
      const [[latest]]=await connection.execute("SELECT location_id FROM t_vehicle_location WHERE task_id=? AND source_type='MANUAL' ORDER BY update_time DESC,location_id DESC LIMIT 1",[task.task_id]);
      if(String(latest.location_id)===location.location_id)await observeLocation(connection,task,location,settings,simulation?jsonObject(simulation.geometry_wgs84):undefined);
    }
    return location;
  });
}

export async function sweepStale(repository,settings,now,signal) {
  const [tasks]=await repository.pool.execute("SELECT task_id FROM t_transport_task WHERE status='in_transit' ORDER BY task_id");
  for(const reference of tasks){
    if(signal?.aborted)return;
    await withTransaction(repository,async connection=>{
      const {task}=await lockTask(connection,reference.task_id);if(task.status!=='in_transit')return;
      const [[location]]=await connection.execute('SELECT * FROM t_vehicle_location WHERE task_id=? ORDER BY update_time DESC,location_id DESC LIMIT 1',[task.task_id]);
      if(!location)return;
      if(location.source_type==='GPS_SIMULATOR'){
        const [[sim]]=await connection.execute('SELECT status FROM t_gps_simulation WHERE simulation_id=?',[location.simulation_id]);
        if(sim?.status!=='running')return;
      }
      const age=(now-milliseconds(location.update_time))/1000;
      if(age>settings.stale_after_seconds)await syncTrackingAlarm(connection,task,{kind:'location_stale',source:location.source_type,simulationId:location.simulation_id,
        violated:true,value:Math.round(age),threshold:settings.stale_after_seconds,unit:'s',location:locationView(location),stamp:dbTime(now)});
    });
  }
}

export async function journey(repository,task,settings,{includeGeometry=false,roadEstimate=false,planner=planDriving,now=Date.now()}={}) {
  const [[location]]=await repository.pool.execute('SELECT * FROM t_vehicle_location WHERE task_id=? ORDER BY update_time DESC,location_id DESC LIMIT 1',[task.task_id]);
  const simulationWhere=includeGeometry?'*':'simulation_id,task_id,status,time_scale,speed_kmh,progress_m,planned_distance_km,planned_duration_sec,planned_at,updated_at,geometry_source,sequence_no,stop_reason';
  const [[simulation]]=await repository.pool.execute(`SELECT ${simulationWhere} FROM t_gps_simulation WHERE task_id=? ORDER BY simulation_id DESC LIMIT 1`,[task.task_id]);
  const receivedMs=milliseconds(location?.received_at),recordedMs=milliseconds(location?.update_time);
  const isStale=!!location&&(!Number.isFinite(receivedMs)||!Number.isFinite(recordedMs)||now-Math.min(receivedMs,recordedMs)>settings.stale_after_seconds*1000);
  const result={current_location:location?locationView(location):null,simulation:simulation?simulationView(simulation,{geometry:includeGeometry}):null,
    location_stale:isStale,remaining_m:null,remaining_seconds:null,estimated_arrival_at:null,demo_remaining_seconds:null,calculated_at:null,distance_source:null,
    journey_note:location?'暂无可用道路行程':'尚无关联任务的有效定位'};
  if(!location)return result;
  if(isStale){result.distance_source='historical';result.journey_note='定位已过期，仅显示历史位置，不提供实时预计到达';return result;}
  if(location.source_type==='GPS_SIMULATOR'&&String(location.simulation_id)===String(simulation?.simulation_id)){
    const meters=Math.max(0,Number(simulation.planned_distance_km)*1000-Number(simulation.progress_m));
    const seconds=Math.ceil(meters/(Number(simulation.speed_kmh)/3.6));
    return {...result,remaining_m:Math.round(meters),remaining_seconds:seconds,demo_remaining_seconds:simulation.status==='running'?Math.ceil(seconds/Number(simulation.time_scale)):null,
      calculated_at:locationView(location).received_at,distance_source:'simulation_plan',journey_note:task.status==='arrived'?'模拟到达，待收货':'规划线路剩余；预计耗时按模拟速度计算'};
  }
  const current=pointOf(location.longitude,location.latitude),target=pointOf(task.target_longitude,task.target_latitude);
  if(!validPoint(current)||!validPoint(target))return result;
  if(roadEstimate&&task.status==='in_transit'){
    try{
      const plan=await planner(current,target,{manual:true});
      return {...result,remaining_m:Math.round(plan.distance_m),remaining_seconds:plan.duration_sec,
        estimated_arrival_at:new Date(Date.parse(plan.planned_at)+plan.duration_sec*1000).toISOString(),calculated_at:plan.planned_at,
        distance_source:'road_plan',journey_note:NAVIGATION_NOTE};
    }catch{result.journey_note='道路规划暂不可获取，下方仅为直线距离，无预计到达';}
  }else result.journey_note='仅显示直线距离；可手动计算道路剩余行程';
  return {...result,remaining_m:Math.round(distanceMeters(current,target)),distance_source:'straight_line',calculated_at:new Date(now).toISOString()};
}
