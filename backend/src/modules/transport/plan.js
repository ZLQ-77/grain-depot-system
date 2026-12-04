import {HttpError} from '../../shared/http.js';
import {withTransaction,isDuplicate} from '../../data/writer.js';
import {requestHash,lockTransfer,checkTaskResources,getTask,listTasks,hasTrackingTable} from './service.js';
export async function hasFleetPlan(db){
 if(!await hasTrackingTable(db,'t_transport_task_load'))return false;
 const [done]=await db.execute("SELECT version FROM t_foundation_migration WHERE version='008_transport_fleet'");
 if(!done.length)throw new HttpError(503,'多车配载升级尚未完成，请负责人运行 npm.cmd run db:transport:migrate');
 return true;
}
// All arithmetic uses hundredths of a ton, including remainder distribution.
export function allocateLoads(quantity,capacities){
 const units=value=>{if(!/^[0-9]+(?:[.][0-9]{1,2})?$/.test(String(value))||Number(value)<=0||Number(value)>9999999999)throw new HttpError(400,'装载量和额定载重必须为正数，最多两位小数');return BigInt(Math.round(Number(value)*100));};
 const total=units(quantity),caps=capacities.map(units),capacity=caps.reduce((a,b)=>a+b,0n);
 if(!caps.length||capacity<total)throw new HttpError(409,'所选车辆总运力不足，请增加车辆数量');
 if(total<BigInt(caps.length))throw new HttpError(409,'车辆数量过多，每车装载量至少0.01吨');
 const load=caps.map(c=>total*c/capacity);let left=total-load.reduce((a,b)=>a+b,0n);
 for(let i=0;left>0n;i=(i+1)%caps.length)if(load[i]<caps[i]){load[i]++;left--;}
 if(load.some(n=>n===0n))throw new HttpError(409,'部分车辆装载量不足0.01吨，请减少车辆');
 return load.map(n=>(Number(n)/100).toFixed(2));
}
export async function assignPlan(repository,user,body,{vehicleId=null}={}){
 if(!await hasFleetPlan(repository.pool))throw new HttpError(503,'请负责人先运行 npm.cmd run db:transport:migrate，启用多车配载');
 let groups=body.groups;
 if(!vehicleId){
  if(!Array.isArray(groups)||!groups.length||groups.length>10)throw new HttpError(400,'请选择1至10组车型');
  groups=groups.map(g=>({vehicle_type:g.vehicle_type,capacity:Number(g.capacity).toFixed(2),count:g.count})).sort((a,b)=>a.vehicle_type.localeCompare(b.vehicle_type)||Number(a.capacity)-Number(b.capacity));
  if(groups.some(g=>typeof g.vehicle_type!=='string'||!g.vehicle_type.trim()||!Number.isInteger(g.count)||g.count<1||g.count>50||!Number.isFinite(Number(g.capacity))||Number(g.capacity)<=0)||groups.reduce((n,g)=>n+g.count,0)>50)throw new HttpError(400,'车型数量必须为正整数，整单最多50辆');
  if(new Set(groups.map(g=>g.vehicle_type+'|'+g.capacity)).size!==groups.length)throw new HttpError(400,'相同车型和载重请合并为一组');
 }
 const hash=requestHash([String(user.user_id),String(body.transfer_id),String(body.route_id),vehicleId?String(vehicleId):groups]);
 const replay=async db=>{const [[p]]=await db.execute('SELECT plan_id,request_hash FROM t_transport_plan WHERE request_id=?',[body.request_id]);if(!p)return null;if(p.request_hash!==hash)throw new HttpError(409,'该请求编号已用于不同的车辆安排');return {plan_id:String(p.plan_id),replayed:true};};
 let result;
 try{result=await withTransaction(repository,async db=>{
  const transfer=await lockTransfer(db,body.transfer_id),repeat=await replay(db);if(repeat)return repeat;
  if(transfer.status!=='draft')throw new HttpError(409,'仅可为草稿调拨单安排车辆');
  const [[bound]]=await db.execute('SELECT plan_id FROM t_transport_plan WHERE transfer_id=?',[body.transfer_id]);if(bound)throw new HttpError(409,'该调拨单已有车辆安排，请勿重复配车');
  const [[source]]=await db.execute('SELECT depot_id FROM t_grain_inventory WHERE inventory_id=?',[transfer.source_inventory_id]);
  const [[target]]=await db.execute('SELECT depot_id FROM t_warehouse WHERE warehouse_id=?',[transfer.target_warehouse_id]);
  if(!source||!target)throw new HttpError(409,'调拨粮库资料不完整');
  if(String(source.depot_id)===String(target.depot_id))throw new HttpError(409,'库内仓间调拨无需跨库运输车队');
  let vehicles=[];
  if(vehicleId){const [[v]]=await db.execute('SELECT * FROM t_vehicle WHERE vehicle_id=?',[vehicleId]);if(!v)throw new HttpError(404,'车辆不存在');vehicles=[v];groups=[{vehicle_type:v.vehicle_type,capacity:Number(v.capacity).toFixed(2),count:1}];}
  else{
   // Consistent lock ordering serializes fleet selection, preventing partial allocation or double booking.
   const [candidates]=await db.execute("SELECT v.* FROM t_vehicle v JOIN t_vehicle_depot d ON d.vehicle_id=v.vehicle_id WHERE d.current_depot_id=? AND v.status IN ('空闲','已到达') ORDER BY v.vehicle_id FOR UPDATE",[source.depot_id]);
   const [busy]=await db.execute('SELECT active_vehicle_id FROM t_transport_task WHERE active_vehicle_id IS NOT NULL');const ids=new Set(busy.map(v=>String(v.active_vehicle_id)));
   for(const group of groups){const matches=candidates.filter(v=>!ids.has(String(v.vehicle_id))&&v.vehicle_type===group.vehicle_type&&Number(v.capacity)===Number(group.capacity));if(matches.length<group.count)throw new HttpError(409,group.vehicle_type+' '+group.capacity+'吨可用车辆仅'+matches.length+'辆，请刷新后调整数量');vehicles.push(...matches.slice(0,group.count));}
  }
  vehicles.sort((a,b)=>Number(a.vehicle_id)-Number(b.vehicle_id));
  for(const v of vehicles)await db.execute('SELECT vehicle_id FROM t_vehicle WHERE vehicle_id=? FOR UPDATE',[v.vehicle_id]);
  const loads=allocateLoads(transfer.quantity,vehicles.map(v=>v.capacity));
  for(let i=0;i<vehicles.length;i++)await checkTaskResources(db,{vehicle_id:vehicles[i].vehicle_id,route_id:body.route_id,source_depot_id:source.depot_id,target_depot_id:target.depot_id},loads[i]);
  const capacity=(vehicles.reduce((n,v)=>n+Math.round(Number(v.capacity)*100),0)/100).toFixed(2);
  const [p]=await db.execute('INSERT INTO t_transport_plan(transfer_id,request_id,request_hash,route_id,quantity,total_capacity,vehicle_count,requested_groups,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,NOW())',[body.transfer_id,body.request_id,hash,body.route_id,transfer.quantity,capacity,vehicles.length,JSON.stringify(groups),user.user_id]);
  for(let i=0;i<vehicles.length;i++){
   const v=vehicles[i],request=requestHash([body.request_id,String(v.vehicle_id)]);
   const [t]=await db.execute('INSERT INTO t_transport_task(transfer_id,vehicle_id,route_id,source_depot_id,target_depot_id,active_vehicle_id,request_id,request_hash,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,NOW(),NOW())',[body.transfer_id,v.vehicle_id,body.route_id,source.depot_id,target.depot_id,v.vehicle_id,request,hash,user.user_id]);
   await db.execute('INSERT INTO t_transport_task_load(task_id,plan_id,assigned_quantity) VALUES(?,?,?)',[t.insertId,p.insertId,loads[i]]);
  }
  return {plan_id:String(p.insertId),replayed:false};
 });}catch(error){if(!isDuplicate(error))throw error;result=await replay(repository.pool);if(!result)throw new HttpError(409,'车辆或调拨单已被占用，请刷新重试');}
 const tasks=await listTasks(repository,user,{transfer_id:String(body.transfer_id),page_size:100});
 return {...result,transfer_id:String(body.transfer_id),vehicle_count:tasks.items.length,total_capacity:tasks.items.reduce((n,t)=>n+Number(t.capacity),0),quantity:tasks.items.reduce((n,t)=>n+Number(t.quantity),0).toFixed(2),tasks:tasks.items};
}
export async function attachTaskLoads(db,rows){
 if(!rows.length||!await hasFleetPlan(db))return rows;
 const [loads]=await db.query('SELECT task_id,plan_id,assigned_quantity FROM t_transport_task_load WHERE task_id IN (?)',[rows.map(t=>t.task_id)]),byId=new Map(loads.map(l=>[String(l.task_id),l]));
 return rows.map(t=>{const load=byId.get(String(t.task_id));if(!load)throw new HttpError(503,'运输任务缺少配载明细，请负责人检查008升级记录');return {...t,plan_id:String(load.plan_id),transfer_quantity:t.quantity,quantity:load.assigned_quantity};});
}
