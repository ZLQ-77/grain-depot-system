import { h } from '../master/common.js';
import { latLng, routePoints, depotTone, locationState, number, time, utilization, overallUtilization, inventoryShares } from './model.js';

export const pages = [{id:'gis',label:'储备与运输地图',view:'gis:read',file:'/pages/gis/index.js'}];
let libraryPromise;
function stylesheet(href) {
  if (!document.querySelector('link[href="'+href+'"]')) document.head.append(h('link',{rel:'stylesheet',href}));
}
function library() {
  stylesheet('/vendor/leaflet/leaflet.css'); stylesheet('/pages/gis/gis.css');
  if (window.L) return Promise.resolve(window.L);
  if (!libraryPromise) libraryPromise = new Promise((resolve,reject) => {
    const script=h('script',{src:'/vendor/leaflet/leaflet.js'});
    script.onload=()=>resolve(window.L);
    script.onerror=()=>{libraryPromise=null;script.remove();reject(new Error('本地地图组件加载失败，请刷新重试。'));};
    document.head.append(script);
  });
  return libraryPromise;
}
const cityNames={'420100':'武汉市','420900':'孝感市','421000':'荆州市','421100':'黄冈市'};
const chip=(text,tone='unknown')=>h('span',{class:'gis-chip '+tone},text);
const detailLine=(label,value)=>h('div',{class:'gis-detail-line'},h('span',{},label),h('strong',{},value??'—'));
const percent=value=>value===null?'暂无数据':number(value)+'%';
const warehouseSvg='<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 13 16 5l12 8v14H4Z M11 27V16h10v11 M8 13h16 M14 20h4" /></svg>';
const truckSvg='<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 8h16v15H3Z M19 14h6l4 5v4H19 M22 14v6h7"/><circle cx="9" cy="25" r="3"/><circle cx="24" cy="25" r="3"/></svg>';
export async function render(root,ctx) {
  const L=await library(); if(!root.isConnected)return;
  root.classList.add('gis-page','gis-situation');
  const controller=new AbortController();
  let disposed=false,map,snapshot,selectedId=null,selectedRouteId=null,request=0,boundaryLayer,resizeObserver,streetFailed=false;
  const cleanup=()=>{if(disposed)return;disposed=true;controller.abort();observer.disconnect();resizeObserver?.disconnect();map?.stop();map?.remove();};
  const observer=new MutationObserver(()=>{if(!root.isConnected)cleanup();});
  observer.observe(root.parentElement,{childList:true});
  const region=h('select',{'aria-label':'地区筛选'},h('option',{value:''},'全部地区'));
  const status=h('select',{'aria-label':'粮库运行状态'},...['全部','正常','维护中','停用'].map(x=>h('option',{value:x},x)));
  const refresh=h('button',{type:'button'},'刷新数据');
  const fit=h('button',{type:'button',class:'gis-secondary'},'总览粮库');
  const vehiclesToggle=h('input',{type:'checkbox',checked:true}),routesToggle=h('input',{type:'checkbox',checked:true}),streetsToggle=h('input',{type:'checkbox'});
  const metrics=h('div',{class:'gis-metrics'});
  const message=h('div',{class:'gis-message',role:'status','aria-live':'polite'},'正在读取态势数据…');
  const baseStatus=h('span',{},'正在加载本地行政区底图…');
  const mapNode=h('div',{class:'gis-map',role:'region','aria-label':'粮食储备与运输态势地图'});
  const depotList=h('div',{class:'gis-depot-list'});
  const detail=h('div',{class:'gis-details'},h('p',{},'选择粮库，查看库存与最新粮情。'));
  const vehicleList=h('div',{class:'gis-vehicle-list'}),routeList=h('div',{class:'gis-route-list'}),alarmList=h('div',{class:'gis-alarm-list'});
  root.replaceChildren(
    h('div',{class:'gis-intro'},h('div',{},h('p',{class:'gis-kicker'},'GRAIN RESERVE / TRANSPORT'),h('h2',{},'粮食储备与运输态势'),h('p',{},'从储备分布到运输联系，集中查看每一处粮库。')),h('span',{class:'gis-coordinate'},'储备分布 · 运输联系')),
    metrics,message,
    h('div',{class:'gis-layout'},
      h('section',{class:'gis-directory','aria-label':'筛选与粮库列表'},
        h('h3',{},'粮库目录'),h('div',{class:'gis-toolbar'},h('label',{},'所在地区',region),h('label',{},'运行状态',status),refresh,fit),
        h('div',{class:'gis-layer-controls'},h('h4',{},'地图图层'),h('label',{},vehiclesToggle,'全局车辆位置'),h('label',{},routesToggle,'运输路线示意'),h('label',{},streetsToggle,'在线街道底图')),
        h('div',{class:'gis-directory-heading'},h('h4',{},'粮库节点'),h('span',{class:'gis-muted'},'点击定位')),depotList),
      h('div',{class:'gis-map-column'},
        h('div',{class:'gis-map-heading'},h('span',{},'储备网络'),h('span',{class:'gis-muted'},'环形刻度：库容利用率')),
        mapNode,h('div',{class:'gis-map-caption'},baseStatus,h('span',{},'路线为示意连线，不是导航路径')),
        h('div',{class:'gis-legend'},chip('正常','normal'),chip('维护中','maintenance'),chip('停用','disabled'),chip('车辆','vehicle'),chip('定位过期','stale'))),
      h('section',{class:'gis-side','aria-label':'选中粮库详情'},h('p',{class:'gis-kicker'},'DEPOT INSIGHT'),detail)),
    h('div',{class:'gis-logistics'},h('section',{},h('h3',{},'车辆位置'),h('p',{class:'gis-muted'},'全局车辆；灰色表示最后定位已过期。仅显示已上报位置，不模拟行驶。'),vehicleList),
      h('section',{},h('h3',{},'运输联系'),h('p',{class:'gis-muted'},'点击路线高亮两端粮库。连线仅表示联系，非实际道路。'),routeList)),
    h('section',{class:'gis-alarm-section'},h('div',{class:'gis-section-heading'},h('h3',{},'活跃告警联动'),h('span',{class:'gis-muted'},'告警来自业务接口，不根据展示阈值推测')),alarmList)
  );
  map=L.map(mapNode,{scrollWheelZoom:false,minZoom:4,maxZoom:17,zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false}).setView([30.65,113.7],7);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.createPane('boundaries');map.getPane('boundaries').style.zIndex='210';
  const depotsLayer=L.layerGroup().addTo(map),vehiclesLayer=L.layerGroup().addTo(map),routesLayer=L.layerGroup().addTo(map);
  const depotMarkers=new Map(),routeLines=new Map();
  const streetLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'});
  streetLayer.on('tileerror',()=>{streetFailed=true;if(streetsToggle.checked)baseStatus.textContent='街道底图连接失败，保留离线底图和业务标点。';});
  streetLayer.on('load',()=>{if(streetsToggle.checked&&!streetFailed)baseStatus.textContent='在线街道底图 · OpenStreetMap';});
  streetsToggle.onchange=()=>{
    streetFailed=false;
    if(streetsToggle.checked){streetLayer.addTo(map);boundaryLayer?.setStyle({fillOpacity:0,opacity:.35});baseStatus.textContent='正在连接街道底图…';}
    else{map.removeLayer(streetLayer);boundaryLayer?.setStyle({fillOpacity:.45,opacity:.7});baseStatus.textContent=boundaryLayer?'离线行政区底图 · Natural Earth（概略）':'底图不可用，业务标点仍可操作';}
  };
  for(const [input,layer] of [[vehiclesToggle,vehiclesLayer],[routesToggle,routesLayer]])input.onchange=()=>input.checked?layer.addTo(map):map.removeLayer(layer);
  function icon(kind,tone,ratio=null) {
    const dash=ratio===null?0:Math.max(0,Math.min(100,ratio));
    const ring=kind==='depot'?'<svg class="gis-capacity-ring" viewBox="0 0 56 56" aria-hidden="true"><circle class="ring-track" cx="28" cy="28" r="24"/><circle class="ring-value" cx="28" cy="28" r="24" pathLength="100" stroke-dasharray="'+dash+' 100"/></svg>':'';
    return L.divIcon({className:'gis-marker gis-symbol '+tone+(ratio===null?' no-capacity':''),html:ring+'<span class="gis-symbol-core">'+(kind==='depot'?warehouseSvg:truckSvg)+'</span><i class="gis-point-pulse"></i>',iconSize:[56,56],iconAnchor:[28,28],popupAnchor:[0,-26]});
  }
  function fitDepots(){
    selectedRouteId=null;
    styleNetwork();
    const points=(snapshot?.depots||[]).filter(d=>d.coordinate_valid!==false).map(latLng).filter(Boolean);
    if(points.length)map.fitBounds(L.latLngBounds(points),{padding:[50,50],maxZoom:10,animate:false});
    else map.setView([30.65,113.7],7,{animate:false});
  }
  fit.onclick=fitDepots;
  resizeObserver=new ResizeObserver(()=>{if(!disposed)map.invalidateSize({pan:false});});resizeObserver.observe(mapNode);
  function styleNetwork() {
    const selected=(snapshot?.routes||[]).find(r=>String(r.route_id)===selectedRouteId);
    for(const [id,marker] of depotMarkers){
      const element=marker.getElement();element?.classList.toggle('is-selected',id===selectedId);
      element?.classList.toggle('is-endpoint',!!selected&&[String(selected.start_depot_id),String(selected.end_depot_id)].includes(id));
    }
    for(const route of snapshot?.routes||[]){
      const line=routeLines.get(String(route.route_id));if(!line)continue;
      const chosen=String(route.route_id)===selectedRouteId;
      const related=String(route.start_depot_id)===selectedId||String(route.end_depot_id)===selectedId;
      line.setStyle({color:route.route_status==='正常'?'#3f7c59':'#9b8052',weight:chosen?6:related?4:3,opacity:selectedRouteId?(chosen?1:.2):(related?.9:.45)});
      line.getElement()?.classList.toggle('is-route-selected',chosen);
      if(chosen)line.bringToFront();
    }
    routeList.querySelectorAll('button[data-route]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.route===selectedRouteId)));
  }
  function selectRoute(route,focus=true){
    selectedRouteId=String(route.route_id);
    routesToggle.checked=true;routesLayer.addTo(map);styleNetwork();
    const line=routeLines.get(selectedRouteId);
    if(line&&focus){map.fitBounds(line.getBounds(),{padding:[60,60],maxZoom:10,animate:false});line.openPopup();}
  }
  function showDepot(depot,focus=false){
    selectedId=String(depot.depot_id);selectedRouteId=null;
    depotList.querySelectorAll('button').forEach(b=>{b.classList.toggle('selected',b.dataset.id===selectedId);b.setAttribute('aria-pressed',String(b.dataset.id===selectedId));});
    const ratio=utilization(depot),iot=depot.latest_iot,weather=depot.latest_weather;
    const bar=h('div',{class:'gis-capacity-bar',role:'img','aria-label':'库容利用率 '+percent(ratio)},h('span',{style:'width:'+(ratio===null?0:Math.min(100,ratio))+'%'}));
    const inventory=h('div',{class:'gis-stock-bars'});
    const shares=inventoryShares(depot.inventory||[]);
    if(!shares.length)inventory.append(h('p',{class:'gis-muted'},'暂无库存数据'));
    for(const item of shares)inventory.append(h('div',{class:'gis-stock-row'},
      h('div',{},h('span',{},item.material_name||'未命名物资'),h('strong',{},number(item.stock_quantity)+' '+(item.unit||'吨'))),
      h('div',{class:'gis-stock-track'},h('span',{style:'width:'+item.share+'%'})),h('small',{},'可用 '+number(item.available_quantity)+' '+(item.unit||'吨'))));
    const related=(snapshot.routes||[]).filter(r=>String(r.start_depot_id)===selectedId||String(r.end_depot_id)===selectedId);
    detail.replaceChildren(
      h('h3',{},depot.depot_name),chip(depot.status,depotTone(depot.status)),
      h('div',{class:'gis-capacity-heading'},h('span',{},'库容利用率'),h('strong',{},percent(ratio))),bar,
      h('p',{class:'gis-muted'},'库存吨数 / 总库容'+(ratio!==null&&ratio>100?' · 当前数据超过额定库容，请核查':'')),
      detailLine('当前库存',number(depot.stock_quantity)+' 吨'),detailLine('可用库存',number(depot.available_quantity)+' 吨'),detailLine('额定总库容',number(depot.total_capacity)+' 吨'),
      detailLine('所在地区',cityNames[depot.area_code]||depot.area_code),detailLine('地址',depot.address||'暂无地址'),
      h('h4',{},'库存品种结构'),inventory,h('h4',{},'最近粮情'),
      ...(iot?[h('div',{class:'gis-iot-pair'},h('div',{},h('small',{},'仓内温度'),h('strong',{},number(iot.temperature)+' ℃')),h('div',{},h('small',{},'仓内湿度'),h('strong',{},number(iot.humidity)+' %'))),
        detailLine('采集时间',time(iot.collect_time)),detailLine('数据状态',iot.data_status),h('p',{class:'gis-muted'},'最近一次采集值，不据此冒充实时或告警结论。')]:[h('p',{class:'gis-muted'},'暂无粮情采集数据')]),
      h('h4',{},'关联运输路线'),...(related.length?related.map(route=>h('button',{type:'button',class:'gis-related-route',onclick:()=>selectRoute(route)},route.route_name+' · '+route.route_status)):[h('p',{class:'gis-muted'},'当前筛选范围内暂无关联路线')]),
      h('h4',{},'地区天气'),h('p',{class:'gis-muted'},weather?(weather.weather_type||'天气记录')+' · '+number(weather.temperature)+' ℃ · '+time(weather.collect_time):'暂无天气数据'));
    styleNetwork();
    if(focus){const marker=depotMarkers.get(selectedId);if(marker){map.setView(marker.getLatLng(),Math.max(map.getZoom(),9),{animate:false});marker.openPopup();}}
  }
  function draw(data,alarmResult){
    snapshot=data;
    const depots=data.depots||[],vehicles=data.vehicles||[],routes=data.routes||[],summary=data.summary||{};
    const alarms=alarmResult.status==='fulfilled'?alarmResult.value:null;
    const alarmItems=Array.isArray(alarms?.items)?alarms.items:null;
    const knownDepots=depots.filter(depot=>utilization(depot)!==null);
    const count=alarmItems&&Number.isFinite(Number(alarms.total))?number(alarms.total):'暂不可用';
    metrics.replaceChildren(...[
      ['粮库节点',number(depots.length),'处 · 当前筛选'],
      ['粮食储备',number(summary.stock_quantity),'吨 · 当前筛选'],
      [knownDepots.length===depots.length?'库容利用率':'已知库容利用率',percent(overallUtilization(knownDepots)),knownDepots.length===depots.length?'按库存吨数 / 总库容':'已知 '+knownDepots.length+'/'+depots.length+' 处 · 按库存 / 库容'],
      ['活跃告警',count,alarmItems?'条 · 全局告警':'告警服务尚未接通']
    ].map(([title,value,caption])=>h('div',{class:'gis-metric'},h('span',{},title),h('strong',{},value),h('small',{},caption))));
    map.stop();map.closePopup();depotsLayer.clearLayers();vehiclesLayer.clearLayers();routesLayer.clearLayers();
    depotMarkers.clear();routeLines.clear();depotList.replaceChildren();vehicleList.replaceChildren();routeList.replaceChildren();alarmList.replaceChildren();
    const invalid=depots.filter(d=>d.coordinate_valid===false||!latLng(d));
    message.dataset.kind=invalid.length?'warning':'info';
    message.textContent='数据更新：'+time(data.generated_at)+'（北京时间） · 车辆 '+vehicles.length+' 辆（全局） · 路线 '+routes.length+' 条（筛选）'+(invalid.length?' · '+invalid.length+'处粮库坐标异常，仅保留列表':'')+(depots.length?'':' · 当前筛选无粮库');
    for(const depot of depots){
      const tone=depotTone(depot.status),point=depot.coordinate_valid===false?null:latLng(depot),ratio=utilization(depot);
      depotList.append(h('button',{type:'button',class:'gis-depot-item','data-id':depot.depot_id,'aria-pressed':'false',onclick:()=>showDepot(depot,true)},
        h('span',{},h('strong',{},depot.depot_name),chip(depot.status,tone)),h('small',{},number(depot.stock_quantity)+' 吨 · 利用率 '+percent(ratio)+(point?'':' · 坐标异常'))));
      if(point){
        const popup=h('div',{class:'gis-popup'},h('strong',{},depot.depot_name),h('p',{},'库存 '+number(depot.stock_quantity)+' 吨'),h('p',{},'库容利用率 '+percent(ratio)),h('button',{type:'button',onclick:()=>showDepot(depot)},'查看储备详情'));
        const marker=L.marker(point,{icon:icon('depot',tone,ratio),title:depot.depot_name,alt:depot.depot_name}).bindPopup(popup).bindTooltip(h('span',{},depot.depot_name),{permanent:true,direction:'bottom',offset:[0,27],className:'gis-depot-label'}).addTo(depotsLayer);
        marker.on('click',()=>showDepot(depot));depotMarkers.set(String(depot.depot_id),marker);
      }
    }
    for(const vehicle of vehicles){
      const point=vehicle.coordinate_valid===false?null:latLng(vehicle.latest_location),location=vehicle.latest_location,stale=vehicle.is_stale,label=locationState(vehicle);
      const info=h('div',{},h('strong',{},vehicle.plate_no),chip(label,stale||!point?'stale':'vehicle'),h('p',{},vehicle.status||'运输状态未知'),h('small',{},'最后定位：'+time(location?.update_time)));
      if(point){
        const popup=h('div',{class:'gis-popup'},h('strong',{},vehicle.plate_no),h('p',{},label),h('p',{},'上报速度 '+number(location.speed)+' km/h'),h('p',{},time(location.update_time)));
        const marker=L.marker(point,{icon:icon('vehicle',stale?'stale':'vehicle'),title:vehicle.plate_no,alt:vehicle.plate_no}).bindPopup(popup).addTo(vehiclesLayer);
        info.append(h('button',{type:'button',class:'gis-secondary',onclick:()=>{vehiclesToggle.checked=true;vehiclesLayer.addTo(map);map.setView(point,10,{animate:false});marker.openPopup();}},'定位车辆'));
      }
      vehicleList.append(h('div',{class:'gis-logistics-item'},info));
    }
    if(!vehicles.length)vehicleList.append(h('p',{class:'gis-muted'},'暂无车辆数据'));
    for(const route of routes){
      const points=routePoints(route);
      if(points.length){
        const line=L.polyline(points,{color:route.route_status==='正常'?'#3f7c59':'#9b8052',weight:3,opacity:.6,dashArray:route.route_status==='正常'?null:'4 8',className:'gis-route'})
          .bindPopup(h('div',{class:'gis-popup'},h('strong',{},route.route_name),h('p',{},route.route_status+' · 登记距离 '+number(route.distance_km)+' km'),h('small',{},'粮库间示意连线，不是导航道路'))).addTo(routesLayer);
        line.on('click',()=>selectRoute(route,false));routeLines.set(String(route.route_id),line);
      }
      routeList.append(h('div',{class:'gis-logistics-item'},h('strong',{},route.route_name),chip(route.route_status,route.route_status==='正常'?'normal':'maintenance'),
        h('p',{},'登记距离 '+number(route.distance_km)+' km'+(points.length?'':' · 无有效端点')),
        ...(points.length?[h('button',{type:'button',class:'gis-secondary','data-route':route.route_id,'aria-pressed':'false',onclick:()=>selectRoute(route)},'高亮路线与粮库')]:[])));
    }
    if(!routes.length)routeList.append(h('p',{class:'gis-muted'},'当前范围内暂无运输路线'));
    if(!alarmItems)alarmList.append(h('p',{class:'gis-muted'},'告警服务暂不可用，未将缺失数据展示为零告警。库存、地图和运输数据仍可查看。'));
    else if(!alarmItems.length)alarmList.append(h('p',{class:'gis-muted'},'当前接口返回暂无活跃告警。'));
    else{
      if(Number(alarms.total)>alarmItems.length)alarmList.append(h('p',{class:'gis-muted'},'全局共 '+number(alarms.total)+' 条，仅展示前 '+alarmItems.length+' 条。'));
      for(const alarm of alarmItems){
        const depot=depots.find(d=>String(d.depot_id)===String(alarm.depot_id));
        const button=h('button',{type:'button',class:'gis-alarm-item',disabled:!depot,onclick:()=>showDepot(depot,true)},
          h('strong',{},({stock:'库存不足',temperature:'温度异常',humidity:'湿度异常'})[alarm.kind]||'业务告警'),
          h('span',{},depot?.depot_name||'粮库 '+alarm.depot_id+'（不在筛选范围）'),h('small',{},time(alarm.triggered_at)));
        alarmList.append(button);
      }
    }
    fitDepots();
    if(!depots.length){detail.replaceChildren(h('p',{},'当前无粮库，请调整筛选条件。'));selectedId=null;}
    else showDepot(depots.find(d=>String(d.depot_id)===selectedId)||depots[0]);
  }
  async function reload(){
    const current=++request;refresh.disabled=true;refresh.textContent='读取中…';
    try{
      const query=new URLSearchParams({status:status.value});if(region.value)query.set('area_code',region.value);
      const results=await Promise.allSettled([ctx.api('/gis/overview?'+query,{signal:controller.signal}),ctx.api('/alarms?status=active&page_size=100',{signal:controller.signal})]);
      if(disposed||current!==request)return;
      if(results[0].status==='rejected')throw results[0].reason;
      const data=results[0].value;
      if(data.coordinate_system&&data.coordinate_system!=='WGS84')throw new Error('地图坐标系不匹配，请先统一为WGS84。');
      const known=new Set([...region.options].map(o=>o.value));
      for(const depot of data.depots||[])if(depot.area_code&&!known.has(depot.area_code)){region.append(h('option',{value:depot.area_code},(cityNames[depot.area_code]||'地区')+' · '+depot.area_code));known.add(depot.area_code);}
      draw(data,results[1]);ctx.notice('储备与运输地图已更新，点击粮库或路线查看关联数据。');
    }catch(error){
      if(disposed||current!==request)return;
      message.dataset.kind='error';message.textContent='地图读取失败：'+error.message+(snapshot?'；保留上次数据，当前筛选未生效。':'；请刷新重试。');ctx.notice(message.textContent,'error');
    }finally{if(!disposed&&current===request){refresh.disabled=false;refresh.textContent='刷新数据';}}
  }
  region.onchange=reload;status.onchange=reload;refresh.onclick=reload;
  fetch('/pages/gis/regions.geojson',{signal:controller.signal}).then(r=>{if(!r.ok)throw new Error('底图不可用');return r.json();}).then(geo=>{
    if(disposed)return;
    boundaryLayer=L.geoJSON(geo,{pane:'boundaries',interactive:false,style:{color:'#94b5a5',weight:1,opacity:.7,fillColor:'#d9e8de',fillOpacity:streetsToggle.checked?0:.45}}).addTo(map);
    for(const feature of geo.features){const p=feature.properties,point=latLng(p);if(point)L.marker(point,{interactive:false,icon:L.divIcon({className:'gis-region-label',html:'',iconSize:[100,20]})}).addTo(boundaryLayer).getElement()?.append(document.createTextNode(p.name));}
    if(!streetsToggle.checked)baseStatus.textContent='离线行政区底图 · Natural Earth（概略）';
  }).catch(()=>{if(!disposed&&!streetsToggle.checked)baseStatus.textContent='行政区底图不可用，业务标点仍可操作';});
  await reload();if(!disposed){map.invalidateSize();return cleanup;}
}
