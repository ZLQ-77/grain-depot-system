import {HttpError} from '../../shared/http.js';
export async function hasVehicleDepot(connection){const [rows]=await connection.execute("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='t_vehicle_depot'");return rows.length>0;}
export function decorateFleet(vehicles,homes,depots,tasks){
 const metadata=new Map(homes.map(h=>[String(h.vehicle_id),h])),names=new Map(depots.map(d=>[String(d.depot_id),d.depot_name]));
 const busy=new Map(tasks.filter(t=>t.active_vehicle_id!=null).map(t=>[String(t.active_vehicle_id),t]));
 return vehicles.map(vehicle=>{
  const home=metadata.get(String(vehicle.vehicle_id)),task=busy.get(String(vehicle.vehicle_id));
  return {...vehicle,depot_id:home?String(home.depot_id):null,current_depot_id:home?.current_depot_id==null?null:String(home.current_depot_id),depot_name:home?names.get(String(home.depot_id)):null,current_depot_name:home?.current_depot_id==null?null:names.get(String(home.current_depot_id)),active_task_id:task?String(task.task_id):null,active_source_depot_id:task?String(task.source_depot_id):null,active_target_depot_id:task?String(task.target_depot_id):null,available_for_assignment:!!home&&home.current_depot_id!=null&&!task&&['空闲','已到达'].includes(vehicle.status)};
 });
}
export async function checkVehicleOwner(connection,user,vehicleId,body){
 const [[existing]]=vehicleId?await connection.execute('SELECT depot_id,current_depot_id FROM t_vehicle_depot WHERE vehicle_id=?',[vehicleId]):[[]];
 if(user.role==='粮库管理员'&&((vehicleId&&String(existing?.depot_id)!==String(user.depot_id))||(body.depot_id&&String(body.depot_id)!==String(user.depot_id))||(body.current_depot_id&&String(body.current_depot_id)!==String(user.depot_id))))throw new HttpError(403,'仅能维护本库车辆；跨库驻库由收货流程或管理员调整');
 const depotId=body.depot_id??existing?.depot_id;if(!depotId)throw new HttpError(400,'请选择车辆所属粮库');
 const current=body.current_depot_id??existing?.current_depot_id??depotId;
 const [depots]=await connection.execute('SELECT depot_id FROM t_grain_depot WHERE depot_id IN (?,?)',[depotId,current]);const ids=new Set(depots.map(d=>String(d.depot_id)));
 if(!ids.has(String(depotId))||!ids.has(String(current)))throw new HttpError(404,'车辆归属或驻库粮库不存在');
 return {depotId,current};
}

export async function activeVehicleTask(connection,vehicleId){
 const [present]=await connection.execute("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='t_transport_task'");
 if(!present.length)return null;
 const [[task]]=await connection.execute('SELECT task_id,status FROM t_transport_task WHERE active_vehicle_id=?',[vehicleId]);return task||null;
}
