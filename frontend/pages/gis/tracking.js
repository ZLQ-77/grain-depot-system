import { h,field,params,newRequestId } from '../master/common.js';
import { latLng,time,number } from './model.js';

export const taskStatus = {assigned:'已绑定，待发运',in_transit:'在途',arrived:'模拟到达，待收货',closed:'已收货',cancelled:'已取消'};
const simulationStatus = {running:'运行中',paused:'已暂停',completed:'模拟到达',stopped:'已停止',failed:'失败'};
export const sourceLabel = {GPS_SIMULATOR:'模拟定位',MANUAL:'人工补录',LEGACY:'历史记录（来源未核实）',GPS_DEVICE:'设备来源（本轮未接入）'};
const alarmLabel = {overspeed:'超速',deviation:'偏航',location_stale:'定位过期'};
const line = (label,value) => h('div',{class:'gis-detail-line'},h('span',{},label),h('strong',{},value??'—'));
function duration(seconds){
  if(seconds==null)return '暂无';
  if(seconds<60)return `${seconds} 秒`;
  const minutes=Math.ceil(seconds/60), hours=Math.floor(minutes/60), remainder=minutes%60;
  return [hours?`${hours} 小时`:null,remainder?`${remainder} 分钟`:null].filter(Boolean).join(' ');
}
const routePoints = points => (points||[]).map(point=>latLng({longitude:point[0],latitude:point[1]})).filter(Boolean);

export function createTracking({L,map,ctx,detail,heading,signal,focusDepot,capabilities,icon,highlightVehicle}) {
  const planLayer=L.layerGroup().addTo(map),trailLayer=L.layerGroup().addTo(map),markerLayer=L.layerGroup().addTo(map);
  let selected=null,sequence=0,timer=null,actionBusy=false,follow=true,estimateResult=null,marker,trail,cursor=null,trace=[],simulationId=null,geometry=[],startKey=newRequestId();
  const current=()=>selected;
  function clear(){
    selected=null;sequence++;clearTimeout(timer);marker=null;trail=null;cursor=null;trace=[];geometry=[];simulationId=null;
    planLayer.clearLayers();trailLayer.clearLayers();markerLayer.clearLayers();
    highlightVehicle(null);
  }
  signal.addEventListener('abort',clear,{once:true});
  async function select(task){
    clear();selected=String(task.task_id);follow=true;estimateResult=null;startKey=newRequestId();
    heading.textContent='在途运输详情';detail.replaceChildren(h('p',{},'正在读取运输任务…'));detail.scrollTop=0;
    await update({initial:true});
  }
  function request(path,options={}){return ctx.api(path,{...options,signal});}
  async function update({initial=false,estimate=false}={}){
    const id=selected;if(!id||signal.aborted)return;
    clearTimeout(timer);
    const ticket=++sequence;
    try{
      let data=await request(`/transport-tasks/${encodeURIComponent(id)}?${params({geometry:initial?'1':null,road_estimate:estimate?'1':null})}`);
      if(ticket!==sequence)return;
      if(estimate)estimateResult=data.distance_source==='road_plan'?data:null;
      if(!estimate&&estimateResult&&!data.location_stale&&data.status==='in_transit'&&data.current_location?.location_id===estimateResult.current_location?.location_id&&Date.now()-Date.parse(estimateResult.calculated_at)<300000){
        for(const key of ['distance_source','remaining_m','remaining_seconds','estimated_arrival_at','calculated_at','journey_note'])data[key]=estimateResult[key];
      }
      const latestId=data.simulation?.simulation_id||null;
      if(simulationId!==latestId||initial){
        if(latestId&&!data.simulation?.coordinates){const sim=await request(`/gps/simulations/${encodeURIComponent(latestId)}`);if(ticket!==sequence)return;data={...data,simulation:sim};}
        simulationId=latestId;geometry=routePoints(data.simulation?.coordinates);trace=[];cursor=null;trail=null;trailLayer.clearLayers();planLayer.clearLayers();
        if(geometry.length>1)L.polyline(geometry,{color:'#48baff',weight:5,opacity:.87,interactive:false}).addTo(planLayer);
      }
      const alarmsPromise=request(`/gps/alarms?task_id=${encodeURIComponent(id)}&page_size=12`).then(value=>value.items,()=>null);
      if(simulationId){
        const updates=await request(`/gps/locations?${params({task_id:id,simulation_id:simulationId,after_location_id:cursor,order:'ascending',page_size:100})}`);
        if(ticket!==sequence)return;
        for(const item of updates.items){const point=latLng(item);if(point)trace.push(point);cursor=String(item.location_id);}
        if(trace.length>=2){if(!trail)trail=L.polyline(trace,{color:'#ffb953',weight:4,interactive:false}).addTo(trailLayer);else trail.setLatLngs(trace);}
      }
      const alarms=await alarmsPromise;
      if(ticket!==sequence)return;
      const position=latLng(data.current_location);
      highlightVehicle(position?String(data.vehicle_id):null);
      if(position){
        if(!marker)marker=L.marker(position,{icon:icon('vehicle','vehicle'),zIndexOffset:1000,title:'已选中：'+data.plate_no}).addTo(markerLayer);
        else marker.setLatLng(position);
        marker.getElement()?.classList.add('gis-tracked-vehicle');
        if(initial||follow){if(initial)map.setView(position,Math.max(10,map.getZoom()),{animate:false});else map.panTo(position,{animate:false});}
      }else{
        if(marker){markerLayer.removeLayer(marker);marker=null;}
        if(initial&&geometry.length)map.fitBounds(geometry,{padding:[35,35],animate:false});
      }
      render(data,alarms);
    }catch(error){if(ticket===sequence&&!signal.aborted){
      const errorNode=h('p',{class:'gis-muted',role:'status'},'追踪更新失败：'+error.message+'；地图上的标点为上次读取结果。');
      if(initial||!detail.querySelector('.gis-tracking-actions'))detail.replaceChildren(h('button',{type:'button',onclick:focusDepot},'返回粮库详情'),errorNode);else{detail.querySelector('.gis-tracking-error')?.remove();errorNode.classList.add('gis-tracking-error');detail.prepend(errorNode);}
    }}finally{
      if(ticket===sequence&&selected&&!signal.aborted&&!actionBusy)timer=setTimeout(()=>void update(),capabilities.tick_interval_ms||3000);
    }
  }

  function render(task,alarms){
    const location=task.current_location,sim=task.simulation;
    const form=detail.querySelector('.gis-sim-form');
    if(form?.contains(document.activeElement)&&task.status==='in_transit'&&!['running','paused'].includes(sim?.status)&&!actionBusy)return;
    const draft=form?{time_scale:form.elements.time_scale.value,speed_kmh:form.elements.speed_kmh.value}:null;
    const scroll=detail.scrollTop;
    const action=(label,run)=>h('button',{type:'button',class:'gis-secondary',disabled:actionBusy,onclick:async()=>{
      if(actionBusy)return;actionBusy=true;clearTimeout(timer);
      try{await run();}catch(error){ctx.notice(error.message,'error');}
      finally{actionBusy=false;if(selected)void update();}
    }},label);
    const controls=h('div',{class:'gis-tracking-actions'},h('button',{type:'button',class:'gis-secondary',onclick:focusDepot},'返回粮库详情'),
      h('button',{type:'button',class:'gis-secondary','aria-pressed':String(follow),onclick:event=>{follow=!follow;event.currentTarget.textContent=follow?'暂停地图跟随':'开启地图跟随';event.currentTarget.setAttribute('aria-pressed',String(follow));}},follow?'暂停地图跟随':'开启地图跟随'));
    if(location?.source_type==='MANUAL'&&!task.location_stale&&task.status==='in_transit')controls.append(h('button',{type:'button',class:'gis-secondary',onclick:()=>void update({estimate:true})},'计算道路剩余行程'));
    const options=ctx.can('gps:simulate')&&capabilities.enabled&&capabilities.worker_registered&&!capabilities.suspended_after_restore;
    const simControls=h('div',{class:'gis-tracking-actions'});
    if(ctx.can('gps:simulate')&&sim?.status==='running')simControls.append(action('暂停模拟',()=>request(`/gps/simulations/${sim.simulation_id}/pause`,{method:'POST'})));
    if(options&&sim?.status==='paused')simControls.append(action('继续模拟',()=>{
      const manual=location?.source_type==='MANUAL';
      if(manual&&!confirm('切换回暂停时的模拟进度？人工补录仍会保留在历史中。'))return;
      return request(`/gps/simulations/${sim.simulation_id}/resume`,{method:'POST',...(manual?{body:{switch_to_simulation:true}}:{})});
    }));
    if(ctx.can('gps:simulate')&&['paused','running'].includes(sim?.status))simControls.append(action('停止模拟',async()=>{
      const reason=prompt('请输入停止原因');if(!reason?.trim())return;
      await request(`/gps/simulations/${sim.simulation_id}/stop`,{method:'POST',body:{reason:reason.trim()}});
    }));
    const startForm=options&&task.status==='in_transit'&&!['running','paused'].includes(sim?.status)?h('form',{class:'filters gis-sim-form',onsubmit:async event=>{
      event.preventDefault();if(actionBusy)return;
      actionBusy=true;clearTimeout(timer);const source=event.currentTarget;
      const submit=source.querySelector('button');submit.disabled=true;
      try{await request('/gps/simulations',{method:'POST',body:{task_id:task.task_id,request_id:startKey,time_scale:Number(source.elements.time_scale.value),speed_kmh:Number(source.elements.speed_kmh.value)}});startKey=newRequestId();}
      catch(error){ctx.notice(error.message,'error');}
      finally{actionBusy=false;submit.disabled=false;if(selected===String(task.task_id))void update();}
    }},field('演示倍速','time_scale',{attrs:{type:'number',min:1,max:120,required:true,value:draft?.time_scale||capabilities.default_time_scale}}),
    field('模拟速度 km/h','speed_kmh',{attrs:{type:'number',min:1,max:120,step:'0.01',required:true,value:draft?.speed_kmh||capabilities.default_speed_kmh}}),h('button',{type:'submit',disabled:actionBusy},'启动模拟')):null;
    const metres=task.remaining_m;
    const distanceLabel=task.distance_source==='straight_line'?'直线距离':task.distance_source==='road_plan'?'道路规划剩余里程':'规划线路剩余';
    detail.replaceChildren(controls,h('h4',{},task.plate_no+' · '+(taskStatus[task.status]||task.status)),
      line('调拨单',task.transfer_id),line('粮库',task.source_depot_name+' → '+task.target_depot_name),line('货物',(task.material_name||'—')+' · '+number(task.quantity)+' 吨'),
      line('驾驶员',task.driver_name||'未登记'),line('额定载重',task.capacity==null?'未登记':number(task.capacity)+' 吨'),
      h('h4',{},'定位与剩余行程'),line('来源',sourceLabel[location?.source_type]||'尚无定位'),line('当前位置（经度，纬度）',latLng(location)?`${Number(location.longitude).toFixed(5)}, ${Number(location.latitude).toFixed(5)}`:'暂无'),
      line('速度',location?.speed==null?'暂无':number(location.speed)+' km/h'),line('定位时间',time(location?.update_time)),line('定位时效',location?(task.location_stale?'历史位置 / 已过期':'有效期内'):'暂无'),
      line(distanceLabel,metres==null?'暂无':number(metres/1000)+' km'),line(task.distance_source==='simulation_plan'?'模拟预计剩余时间':'预计剩余时间',duration(task.remaining_seconds)),
      ...(task.estimated_arrival_at?[line('预计到达',time(task.estimated_arrival_at))]:[]),
      line('演示倒计时',duration(task.demo_remaining_seconds)),line('行程计算时间',time(task.calculated_at)),line('道路快照时间',time(sim?.planned_at)),
      h('p',{class:'gis-muted'},task.journey_note),h('h4',{},'定位模拟'),line('模拟状态',simulationStatus[sim?.status]||'未启动'),
      ...(sim?[line('演示倍速',sim.time_scale+'×'),line('进度',number(Number(sim.progress_m)/(Number(sim.planned_distance_km)*10))+'%'),h('p',{class:'gis-muted'},sim.stop_reason||sim.navigation_note)]:[]),
      ...(startForm?[startForm]:[]),simControls,h('h4',{},'运输异常'),
      ...(!alarms?.length?[h('p',{class:'gis-muted'},alarms?'暂无本任务异常记录。':'异常记录暂不可用。')]:alarms.map(alarm=>h('div',{class:'gis-logistics-item'},
        h('strong',{},alarmLabel[alarm.kind]||alarm.kind),h('small',{},`${sourceLabel[alarm.source_type]||alarm.source_type} · ${alarm.status==='active'?'异常仍存在':'已恢复'}`),
        h('small',{},`记录值 ${alarm.evidence?.value??'—'} ${alarm.evidence?.unit||''}；阈值 ${alarm.threshold_snapshot?.value??'—'} ${alarm.threshold_snapshot?.unit||''}`),
        h('small',{},`处理：${({pending:'待确认',confirmed:'已确认',handled:'已处理'})[alarm.process_status]||'—'} · ${time(alarm.triggered_at)}`),
        ctx.can('gps:simulate')&&alarm.process_status!=='handled'?action(alarm.process_status==='pending'?'确认异常':'记录处理',async()=>{
          const note=prompt('填写处理意见');if(note?.trim())await request(`/gps/alarms/${alarm.alarm_id}/process`,{method:'POST',body:{action:alarm.process_status==='pending'?'confirm':'resolve',note:note.trim()}});
        }):null))));
    detail.scrollTop=scroll;
  }
  return {select,clear,current};
}
