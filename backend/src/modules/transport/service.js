import {hasFleetPlan,assignPlan,attachTaskLoads} from './plan.js';
import {hasVehicleDepot,activeVehicleTask} from '../logistics/fleet.js';
import { createHash } from 'node:crypto';
import { HttpError } from '../../shared/http.js';
import { withTransaction, normalizeRow, normalizeRows, isDuplicate } from '../../data/writer.js';
import { trackingScope } from '../gps/scope.js';
import { GPS_SCHEMA } from '../gps/schema.js';

export const requestHash = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
export const pageOf = query => ({ page: Number(query.page || 1), page_size: Number(query.page_size || 20) });
export async function paged(pool, select, from, conditions, params, sort, query) {
  const { page, page_size } = pageOf(query);
  const where = ' WHERE ' + conditions.join(' AND ');
  const [[count]] = await pool.execute('SELECT COUNT(*) AS total ' + from + where, params);
  const [rows] = await pool.execute(select + ' ' + from + where + ' ORDER BY ' + sort + ' LIMIT ? OFFSET ?', [...params,page_size,(page-1)*page_size]);
  return { items: rows, total:Number(count.total), page, page_size };
}

export const taskFrom = `FROM t_transport_task t JOIN t_transfer x ON x.transfer_id=t.transfer_id
  JOIN t_vehicle v ON v.vehicle_id=t.vehicle_id JOIN t_route r ON r.route_id=t.route_id
  JOIN t_grain_inventory i ON i.inventory_id=x.source_inventory_id JOIN t_grain_material m ON m.material_id=i.material_id
  JOIN t_grain_depot a ON a.depot_id=t.source_depot_id JOIN t_grain_depot b ON b.depot_id=t.target_depot_id`;
export const taskSelect = `SELECT t.task_id,t.transfer_id,t.vehicle_id,t.route_id,t.source_depot_id,t.target_depot_id,
  t.status,t.created_by,t.created_at,t.updated_at,t.closed_at,t.close_reason,x.status AS transfer_status,x.quantity,
  v.plate_no,v.driver_name,v.capacity,r.route_name,r.route_status,m.material_name,
  a.depot_name AS source_depot_name,b.depot_name AS target_depot_name,
  b.longitude AS target_longitude,b.latitude AS target_latitude`;

export async function listTasks(repository,user,query) {
  const scope = trackingScope(user);
  const conditions = [scope.sql], params = [...scope.params];
  for (const key of ['transfer_id','vehicle_id','status']) if(query[key]) {conditions.push(`t.${key}=?`);params.push(query[key]);}
  if(query.depot_id){conditions.push('(t.source_depot_id=? OR t.target_depot_id=?)');params.push(query.depot_id,query.depot_id);}
  const result = await paged(repository.pool,taskSelect,taskFrom,conditions,params,'t.task_id DESC',query);
  return { ...result, items:normalizeRows(await attachTaskLoads(repository.pool,result.items)) };
}

export async function getTask(repository,user,id) {
  const scope=trackingScope(user);
  const [[row]]=await repository.pool.execute(`${taskSelect} ${taskFrom} WHERE t.task_id=? AND ${scope.sql}`,[id,...scope.params]);
  if(!row)throw new HttpError(404,'运输任务不存在或无权访问');
  return normalizeRow((await attachTaskLoads(repository.pool,[row]))[0]);
}

export async function lockTransfer(connection,id) {
  const [[record]]=await connection.execute('SELECT * FROM t_transfer WHERE transfer_id=? FOR UPDATE',[id]);
  if(!record)throw new HttpError(404,'调拨单不存在');
  return record;
}

export async function lockTask(connection,id) {
  const [[ref]]=await connection.execute('SELECT transfer_id FROM t_transport_task WHERE task_id=?',[id]);
  if(!ref)throw new HttpError(404,'运输任务不存在');
  const transfer=await lockTransfer(connection,ref.transfer_id);
  const [[task]]=await connection.execute('SELECT * FROM t_transport_task WHERE task_id=? FOR UPDATE',[id]);
  if(!task)throw new HttpError(404,'运输任务不存在');
  const loaded=(await attachTaskLoads(connection,[{...task,quantity:transfer.quantity}]))[0];
  return {task:loaded,transfer:{...transfer,transfer_quantity:transfer.quantity,quantity:loaded.quantity}};
}

export function assertTaskRoute(route,task) {
  if(!route)throw new HttpError(404,'运输路线不存在');
  if(route.route_status!=='正常')throw new HttpError(409,`路线状态为「${route.route_status}」，不能发运或启动模拟`);
  const source=String(task.source_depot_id), target=String(task.target_depot_id);
  const start=String(route.start_depot_id), end=String(route.end_depot_id);
  if(source===target||!((start===source&&end===target)||(end===source&&start===target)))
    throw new HttpError(409,'已登记路线的端点与调拨粮库不匹配');
}

export async function checkTaskResources(connection,task,quantity) {
  const [[vehicle]]=await connection.execute('SELECT * FROM t_vehicle WHERE vehicle_id=? FOR UPDATE',[task.vehicle_id]);
  const [[route]]=await connection.execute('SELECT * FROM t_route WHERE route_id=? FOR UPDATE',[task.route_id]);
  assertTaskRoute(route,task);
  if(!vehicle)throw new HttpError(404,'车辆不存在');
  const busy=await activeVehicleTask(connection,task.vehicle_id);
  if(busy&&String(busy.task_id)!==String(task.task_id))throw new HttpError(409,'车辆已被其他运输任务占用');
  const fleetUpgraded=await hasVehicleDepot(connection);
  if(!(['空闲','已到达'].includes(vehicle.status)||((busy||!fleetUpgraded)&&vehicle.status==='运输中')))throw new HttpError(409,'车辆状态不可用');
  if(fleetUpgraded){
    const [[home]]=await connection.execute('SELECT depot_id,current_depot_id FROM t_vehicle_depot WHERE vehicle_id=? FOR UPDATE',[task.vehicle_id]);
    if(!home)throw new HttpError(409,'车辆尚未配置所属粮库和当前驻库');
    const underway=busy&&['in_transit','arrived'].includes(busy.status);
    if(!underway&&String(home.current_depot_id)!==String(task.source_depot_id))throw new HttpError(409,'车辆当前不在调出粮库，请选择该库驻库车辆');
  }
  if(!(Number(vehicle.capacity)>=Number(quantity)))throw new HttpError(409,'车辆额定载重不足');
  return {vehicle,route};
}

export async function assignTask(repository,user,body) {
  if(await hasFleetPlan(repository.pool)){
    const [[old]]=await repository.pool.execute('SELECT task_id,request_hash FROM t_transport_task WHERE request_id=?',[body.request_id]);
    if(old){const hash=requestHash([String(user.user_id),body.transfer_id,body.vehicle_id,body.route_id]);if(old.request_hash!==hash)throw new HttpError(409,'该请求编号已用于另一运输关联');return {task:await getTask(repository,user,old.task_id),replayed:true};}
    const plan=await assignPlan(repository,user,body,{vehicleId:body.vehicle_id});return {task:plan.tasks[0],replayed:plan.replayed};}
  const hash=requestHash([String(user.user_id),body.transfer_id,body.vehicle_id,body.route_id]);
  const replay=async connection=>{
    const [[row]]=await connection.execute('SELECT task_id,request_hash FROM t_transport_task WHERE request_id=?',[body.request_id]);
    if(!row)return null;
    if(row.request_hash!==hash)throw new HttpError(409,'该请求编号已用于另一项运输关联');
    return { id:String(row.task_id),replayed:true };
  };
  let result;
  try{
    result=await withTransaction(repository,async connection=>{
      const transfer=await lockTransfer(connection,body.transfer_id);
      const repeated=await replay(connection);if(repeated)return repeated;
      if(transfer.status!=='draft')throw new HttpError(409,'只可给未发运的草稿调拨单绑定车辆');
      const [[source]]=await connection.execute('SELECT depot_id FROM t_grain_inventory WHERE inventory_id=?',[transfer.source_inventory_id]);
      const [[target]]=await connection.execute('SELECT depot_id FROM t_warehouse WHERE warehouse_id=?',[transfer.target_warehouse_id]);
      if(!source||!target)throw new HttpError(409,'调拨粮库资料不完整');
      const task={...body,source_depot_id:source.depot_id,target_depot_id:target.depot_id};
      await checkTaskResources(connection,task,transfer.quantity);
      const [insert]=await connection.execute(`INSERT INTO t_transport_task(transfer_id,vehicle_id,route_id,source_depot_id,target_depot_id,
        active_vehicle_id,request_id,request_hash,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,NOW(),NOW())`,
      [body.transfer_id,body.vehicle_id,body.route_id,source.depot_id,target.depot_id,body.vehicle_id,body.request_id,hash,user.user_id]);
      return {id:String(insert.insertId),replayed:false};
    });
  }catch(error){
    if(!isDuplicate(error))throw error;
    result=await replay(repository.pool);
    if(!result)throw new HttpError(409,'调拨单已绑定运输任务，或车辆正在执行另一任务');
  }
  return {...result,task:await getTask(repository,user,result.id)};
}

export async function tasksForTransfer(connection,transferId,{requireBinding=false}={}) {
  const [rows]=await connection.execute('SELECT version FROM t_foundation_migration WHERE version=?',[GPS_SCHEMA.version]);
  if(!rows.length)return [];
  const [tasks]=await connection.execute('SELECT * FROM t_transport_task WHERE transfer_id=? ORDER BY vehicle_id FOR UPDATE',[transferId]);
  if(!tasks.length&&requireBinding)throw new HttpError(409,'跨库调拨发运前，请先安排车辆数量与已登记路线');
  const loaded=await attachTaskLoads(connection,tasks);
  return loaded.map((t,i)=>({...t,assigned_quantity:t.quantity??null}));
}
export async function taskForTransfer(connection,id,options){return (await tasksForTransfer(connection,id,options))[0]||null;}

export async function hasTrackingTable(connection,table) {
  const [rows]=await connection.execute('SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',[table]);
  return rows.length>0;
}

export async function closeTask(connection,task,status,reason) {
  await connection.execute('SELECT vehicle_id FROM t_vehicle WHERE vehicle_id=? FOR UPDATE',[task.vehicle_id]);
  if(status==='closed'&&await hasVehicleDepot(connection)){
    await connection.execute('UPDATE t_vehicle_depot SET current_depot_id=?,updated_at=NOW() WHERE vehicle_id=?',[task.target_depot_id,task.vehicle_id]);
    await connection.execute("UPDATE t_vehicle SET status='空闲' WHERE vehicle_id=?",[task.vehicle_id]);
  }
  await connection.execute("UPDATE t_gps_simulation SET status='stopped',active_task_id=NULL,last_tick_at=NULL,updated_at=NOW(),stop_reason=? WHERE active_task_id=?",[reason,task.task_id]);
  await connection.execute("UPDATE t_vehicle_tracking_alarm SET status='recovered',active_key=NULL,recovered_at=NOW() WHERE task_id=? AND status='active'",[task.task_id]);
  await connection.execute('UPDATE t_transport_task SET status=?,active_vehicle_id=NULL,closed_at=NOW(),updated_at=NOW(),close_reason=? WHERE task_id=?',[status,reason,task.task_id]);
}
