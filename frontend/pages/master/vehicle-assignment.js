// 车辆先满足驻库和空闲条件，再校验本次单车载重。
export function assignmentFleet(vehicles,transfer){
 const source=String(transfer.source_depot_id),quantity=Number(transfer.quantity);
 const configured=vehicles.some(v=>Object.hasOwn(v,'depot_id'));
 const candidates=configured?vehicles.filter(v=>[v.depot_id,v.current_depot_id,v.active_source_depot_id].some(id=>id!=null&&String(id)===source)):vehicles;
 const ready=v=>configured?v.available_for_assignment===true&&String(v.current_depot_id)===source:!v.active_task_id&&['空闲','已到达','运输中'].includes(v.status);
 const eligible=candidates.filter(v=>ready(v)&&Number(v.capacity)>=quantity);
 const maximum=Math.max(0,...candidates.filter(ready).map(v=>Number(v.capacity)||0));
 const reason=v=>v.active_task_id?'任务占用':configured&&String(v.current_depot_id)!==source?'不在调出粮库':!ready(v)?'车辆不可用':Number(v.capacity)<quantity?'载重不足':'';
 const options=candidates.map(v=>[String(v.vehicle_id),v.plate_no+' · '+(v.current_depot_name||v.depot_name||'未登记驻库')+' · 额定 '+v.capacity+' 吨'+(reason(v)?'（'+reason(v)+'）':'')]);
 let message='';
 if(!eligible.length)message=maximum>0?'本单 '+quantity+' 吨，调出粮库当前可用单车最大 '+maximum+' 吨。系统为一单一车，请按车次分批制单；不能超载绑定。':'调出粮库暂无可用驻库车辆，请检查车辆归属、驻库、状态及任务占用。';
 return {eligible,options,message};
}
