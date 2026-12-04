import { h } from '../master/common.js';
import { latLng, routePoints, depotTone, locationState, number, time, utilization, overallUtilization, inventoryShares } from './model.js';
import { createTracking, sourceLabel } from './tracking.js';
import { trackingSetupMessage, vehicleSetupMessage } from './tracking-setup.js';

export const pages = [{id:'gis',label:'储备与运输地图',view:'gis:read',file:'/pages/gis/index.js'}];
let libraryPromise;
function stylesheet(href) {
  if (!document.querySelector('link[href="'+href+'"]')) document.head.append(h('link',{rel:'stylesheet',href}));
}
function library() {
  stylesheet('/vendor/leaflet/leaflet.css'); stylesheet('/pages/gis/gis.css'); stylesheet('/pages/gis/command.css');
  if (window.L) return Promise.resolve(window.L);
  if (!libraryPromise) libraryPromise = new Promise((resolve,reject) => {
    const script=h('script',{src:'/vendor/leaflet/leaflet.js'});
    script.onload=()=>resolve(window.L);
    script.onerror=()=>{libraryPromise=null;script.remove();reject(new Error('本地地图组件加载失败，请刷新重试。'));};
    document.head.append(script);
  });
  return libraryPromise;
}
const cityNames={'420100':'武汉市','420500':'宜昌市','420600':'襄阳市','420900':'孝感市','421000':'荆州市','421100':'黄冈市'};
const chip=(text,tone='unknown')=>h('span',{class:'gis-chip '+tone},text);
const detailLine=(label,value)=>h('div',{class:'gis-detail-line'},h('span',{},label),h('strong',{},value??'—'));
function freshness(value){if(!value)return '暂无采集记录';const normalized=/(?:Z|[+-]\d{2}:\d{2})$/.test(value)?value:String(value).replace(' ','T')+'+08:00';const age=Date.now()-Date.parse(normalized);return !Number.isFinite(age)?'时间待核实':age< -300000?'采集时间异常，请核对设备时钟':age>86400000?'历史采集，已超过24小时':'最近24小时内采集';}
const percent=value=>value===null?'暂无数据':number(value)+'%';
const warehouseSvg='<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 13 16 5l12 8v14H4Z M11 27V16h10v11 M8 13h16 M14 20h4" /></svg>';
const truckSvg='<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 8h16v15H3Z M19 14h6l4 5v4H19 M22 14v6h7"/><circle cx="9" cy="25" r="3"/><circle cx="24" cy="25" r="3"/></svg>';

function staticSymbol(svg,className){const span=h('span',{class:className,'aria-hidden':'true'});span.innerHTML=svg;return span;}
const metricSymbols=[
warehouseSvg,
'<svg viewBox="0 0 32 32"><path d="M6 26h20V11L16 5 6 11Z M11 26V14h10v12 M8 11h16 M3 28h26"/></svg>',
'<svg viewBox="0 0 32 32"><path d="m4 10 12-6 12 6-12 6Z M4 16l12 6 12-6 M4 22l12 6 12-6"/></svg>',
'<svg viewBox="0 0 32 32"><path d="M16 4 30 27H2Z M16 12v7 M16 23h.01"/></svg>'
];
export async function render(root,ctx) {
  const L=await library(); if(!root.isConnected)return;
  root.classList.add('gis-page','gis-situation','gis-command');
  document.body.classList.add('gis-command-mode');
  const navSymbols={'depots':warehouseSvg,'materials':metricSymbols[1],'inventories':metricSymbols[2],'stockFlows':truckSvg,'thresholds':metricSymbols[3],'gis':'<svg viewBox="0 0 24 24"><path d="M19 10c0 6-7 11-7 11S5 16 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/></svg>','reports':'<svg viewBox="0 0 24 24"><path d="M4 20V9 M10 20V4 M16 20v-8 M22 20H2"/></svg>'};
  document.querySelectorAll('#nav button').forEach(button=>{if(!button.querySelector('.command-nav-icon'))button.prepend(staticSymbol(navSymbols[button.dataset.id]||warehouseSvg,'command-nav-icon'));});

  const controller=new AbortController();
  let disposed=false,map,snapshot,selectedId=null,selectedRouteId=null,selectedTransferId=null,request=0,boundaryLayer,resizeObserver,streetFailed=false,districtLayer,provinceBounds,transfers=[],tasks=[],tracking,trackingStatus='';
  const cleanup=()=>{if(disposed)return;disposed=true;document.body.classList.remove('gis-command-mode');controller.abort();observer.disconnect();resizeObserver?.disconnect();map?.stop();map?.remove();};
  const observer=new MutationObserver(()=>{if(!root.isConnected)cleanup();});
  observer.observe(root.parentElement,{childList:true});
  const region=h('select',{'aria-label':'地区筛选'},h('option',{value:''},'全部地区'));
  const status=h('select',{'aria-label':'粮库运行状态'},...['全部','正常','维护中','停用'].map(x=>h('option',{value:x},x)));
  const material=h('select',{'aria-label':'粮食品种筛选'},h('option',{value:''},'全部品种'));
  const refresh=h('button',{type:'button'},'刷新数据');
  const fit=h('button',{type:'button',class:'gis-secondary'},'总览粮库');
  // 真正的全屏/退出全屏：与「恢复地图总览」是两个不同操作。
  const fullscreen=h('button',{type:'button',class:'gis-secondary',title:'进入或退出全屏大屏'},'全屏大屏');
  fullscreen.onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await (root.closest('.page-content')||root).requestFullscreen();
    }catch{ctx.notice('当前浏览器不支持全屏，请使用浏览器菜单进入全屏。','error');}
  };
  document.addEventListener('fullscreenchange',()=>{fullscreen.textContent=document.fullscreenElement?'退出全屏':'全屏大屏';},{signal:controller.signal});
  const vehiclesToggle=h('input',{type:'checkbox',checked:true}),routesToggle=h('input',{type:'checkbox',checked:true}),transfersToggle=h('input',{type:'checkbox',checked:true}),streetsToggle=h('input',{type:'checkbox'});
  const metrics=h('div',{class:'gis-metrics'});
  const message=h('div',{class:'gis-message',role:'status','aria-live':'polite'},'正在读取态势数据…');
  const baseStatus=h('span',{},'正在加载本地行政区底图…');
  const mapNode=h('div',{class:'gis-map',role:'region','aria-label':'粮库与运输地图',title:'滚轮或双指缩放，拖动移动地图'});
  const depotList=h('div',{class:'gis-depot-list'});
  const detail=h('div',{class:'gis-details'},h('p',{},'选择粮库，查看库存与最新粮情。'));
  const detailHeading=h('h3',{class:'gis-panel-title'},'粮库详情');
  const vehicleList=h('div',{class:'gis-vehicle-list'}),routeList=h('div',{class:'gis-route-list'}),alarmList=h('div',{class:'gis-alarm-list'}),transferList=h('div',{class:'gis-transfer-list'});

  root.replaceChildren(
    metrics,
    h('div',{class:'gis-layout'},
      h('section',{class:'gis-directory','aria-label':'筛选与粮库列表'},
        h('h3',{},'筛选与图层'),
        h('div',{class:'gis-toolbar'},h('label',{},'所在地区',region),h('label',{},'运行状态',status),h('label',{},'粮食品种',material),refresh,fit,fullscreen),
        h('div',{class:'gis-layer-controls'},h('label',{},vehiclesToggle,'车辆位置'),h('label',{},routesToggle,'粮库联系网络'),h('label',{},transfersToggle,'调拨运输'),h('label',{},streetsToggle,'在线街道底图')),
        h('div',{class:'gis-directory-heading'},h('h4',{},'粮库目录'),h('span',{class:'gis-muted'},'点击定位')),depotList,
        h('details',{class:'gis-directory-routes'},h('summary',{},'粮库联系网络'),routeList),
        h('details',{class:'gis-directory-transfers',open:true},h('summary',{},'调拨运输（业务单据）'),transferList)),
      h('div',{class:'gis-map-column'},
        h('div',{class:'gis-map-heading'},h('span',{},'粮库分布、运输联系与调拨在途'),h('div',{class:'gis-map-actions'},refresh,fit,fullscreen)),
        mapNode,
        h('div',{class:'gis-map-caption'},baseStatus,h('span',{},'虚线：粮库联系 · 蓝线：道路规划 · 橙色实线：已行驶模拟轨迹')),
        h('div',{class:'gis-legend'},chip('正常','normal'),chip('维护中','maintenance'),chip('停用','disabled'),chip('路线封闭','disabled'),chip('车辆','vehicle'),chip('定位过期','stale'),chip('调拨在途','transit'))),
      h('section',{class:'gis-side','aria-label':'粮库或运输详情'},detailHeading,detail)),
    h('section',{class:'gis-transport-dock'},message),
    h('details',{class:'gis-more'},h('summary',{},'车辆定位与告警记录'),
      h('div',{class:'gis-logistics'},h('section',{},h('h3',{},'车辆位置'),h('p',{class:'gis-muted'},'灰色标点为过期定位。'),vehicleList),
        h('section',{class:'gis-alarm-section'},h('h3',{},'活跃告警'),alarmList)))
  );
  map=L.map(mapNode,{scrollWheelZoom:true,touchZoom:true,doubleClickZoom:true,dragging:true,boxZoom:true,wheelPxPerZoomLevel:100,wheelDebounceTime:60,minZoom:4,maxZoom:17,zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false}).setView([30.65,113.7],7);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.createPane('boundaries');map.getPane('boundaries').style.zIndex='210';
  map.createPane('districts');map.getPane('districts').style.zIndex='220';
  L.control.scale({imperial:false,position:'bottomleft',maxWidth:100}).addTo(map);
  const reset=L.control({position:'topleft'});reset.onAdd=()=>{const button=h('button',{type:'button',class:'gis-fit-control','aria-label':'恢复总览',title:'恢复总览',onclick:()=>fitDepots()},'⛶');L.DomEvent.disableClickPropagation(button);return button;};reset.addTo(map);
  const depotsLayer=L.layerGroup().addTo(map),vehiclesLayer=L.layerGroup().addTo(map),routesLayer=L.layerGroup().addTo(map);
  const depotMarkers=new Map(),routeLines=new Map();
  const vehicleMarkers=new Map();
  let trackedVehicle=null;
  function highlightVehicle(id){
    const previous=vehicleMarkers.get(trackedVehicle);
    if(previous&&trackedVehicle!==id)vehiclesLayer.addLayer(previous);
    trackedVehicle=id;
    const selected=vehicleMarkers.get(id);
    if(selected)vehiclesLayer.removeLayer(selected);
  }
  const streetLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'});
  streetLayer.on('tileerror',()=>{streetFailed=true;if(streetsToggle.checked)baseStatus.textContent='街道底图连接失败，保留离线底图和业务标点。';});
  streetLayer.on('load',()=>{if(streetsToggle.checked&&!streetFailed)baseStatus.textContent='在线街道底图 · OpenStreetMap';});
  streetsToggle.onchange=()=>{
    streetFailed=false;
    if(streetsToggle.checked){districtLayer?.setStyle({fillOpacity:0,opacity:.25});streetLayer.addTo(map);boundaryLayer?.setStyle({fillOpacity:0,opacity:.35});baseStatus.textContent='正在连接街道底图…';}
    else{districtLayer?.setStyle({fillOpacity:.7,opacity:.85});map.removeLayer(streetLayer);boundaryLayer?.setStyle({fillOpacity:.45,opacity:.7});baseStatus.textContent=boundaryLayer?'离线行政区底图 · Natural Earth（概略）':'底图不可用，业务标点仍可操作';}
  };
  const transfersLayer=L.layerGroup().addTo(map);
  const transferLines=new Map();
  for(const [input,layer] of [[vehiclesToggle,vehiclesLayer],[routesToggle,routesLayer],[transfersToggle,transfersLayer]])input.onchange=()=>input.checked?layer.addTo(map):map.removeLayer(layer);
  function icon(kind,tone,ratio=null) {
    const dash=ratio===null?0:Math.max(0,Math.min(100,ratio));
    const ring=kind==='depot'?'<svg class="gis-capacity-ring" viewBox="0 0 56 56" aria-hidden="true"><circle class="ring-track" cx="28" cy="28" r="24"/><circle class="ring-value" cx="28" cy="28" r="24" pathLength="100" stroke-dasharray="'+dash+' 100"/></svg>':'';
    return L.divIcon({className:'gis-marker gis-symbol '+tone+(ratio===null?' no-capacity':''),html:ring+'<span class="gis-symbol-core">'+(kind==='depot'?warehouseSvg:truckSvg)+'</span><i class="gis-point-pulse"></i>',iconSize:kind==='depot'?[48,48]:[30,30],iconAnchor:kind==='depot'?[24,24]:[15,15],popupAnchor:[0,-26]});
  }
  function fitDepots(){
    selectedRouteId=null;
    styleNetwork();
    const points=(snapshot?.depots||[]).filter(d=>d.coordinate_valid!==false).map(latLng).filter(Boolean);
    if(provinceBounds && !region.value && points.length && snapshot.depots.every(d=>String(d.area_code).startsWith('42'))) {map.fitBounds(provinceBounds,{padding:[18,18],animate:false});return;}
    if(points.length)map.fitBounds(L.latLngBounds(points),{padding:[50,50],maxZoom:10,animate:false});
    else map.setView([30.65,113.7],7,{animate:false});
  }
  fit.onclick=fitDepots;
  resizeObserver=new ResizeObserver(()=>{if(!disposed)map.invalidateSize({pan:false});});resizeObserver.observe(mapNode);
  function styleNetwork() {
    const selected=(snapshot?.routes||[]).find(r=>String(r.route_id)===selectedRouteId);
    const transfer=transfers.find(t=>String(t.transfer_id)===selectedTransferId);
    const endpoints=transfer?[String(transfer.source_depot_id),String(transfer.target_depot_id)]:[];
    for(const [id,marker] of depotMarkers){
      const element=marker.getElement();element?.classList.toggle('is-selected',id===selectedId);
      const routeEnd=!!selected&&[String(selected.start_depot_id),String(selected.end_depot_id)].includes(id);
      element?.classList.toggle('is-endpoint',routeEnd||endpoints.includes(id));
    }
    for(const [id,line] of transferLines){
      const chosen=id===selectedTransferId;
      line.setStyle({weight:chosen?5:2,opacity:selectedTransferId?(chosen?1:.25):.8});
      line.getElement()?.classList.toggle('is-transfer-selected',chosen);
      if(chosen)line.bringToFront();
    }
    transferList.querySelectorAll('button[data-transfer]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.transfer===selectedTransferId)));
    for(const route of snapshot?.routes||[]){
      const line=routeLines.get(String(route.route_id));if(!line)continue;
      const chosen=String(route.route_id)===selectedRouteId;
      const related=String(route.start_depot_id)===selectedId||String(route.end_depot_id)===selectedId;
      const restricted=!route.is_schematic_connection&&route.route_status!=='正常';
      line.setStyle({color:restricted?'#f07575':'#95abb7',weight:chosen?3:2,opacity:(chosen||restricted) ? 0.8 : related ? 0.45 : 0.25});
      line.getElement()?.classList.toggle('is-route-selected',chosen);
      if(chosen)line.bringToFront();
    }
    routeList.querySelectorAll('button[data-route]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.route===selectedRouteId)));
  }
  function selectRoute(route,focus=true){
    selectedRouteId=String(route.route_id);selectedTransferId=null;
    routesToggle.checked=true;routesLayer.addTo(map);styleNetwork();
    const line=routeLines.get(selectedRouteId);
    if(line&&focus){map.fitBounds(line.getBounds(),{padding:[60,60],maxZoom:10,animate:false});line.openPopup();}
  }
  function selectTransfer(transfer,focus=true){
    selectedTransferId=String(transfer.transfer_id);selectedRouteId=null;
    transfersToggle.checked=true;transfersLayer.addTo(map);styleNetwork();
    const line=transferLines.get(selectedTransferId);
    if(line&&focus){line.openPopup();
      const bounds=line.getBounds();if(bounds.isValid()&&!bounds.equals(bounds.pad(0)))map.fitBounds(bounds,{padding:[70,70],maxZoom:11,animate:false});}
  }
  function showDepot(depot,focus=false){
    tracking?.clear();detailHeading.textContent='粮库详情';
    selectedId=String(depot.depot_id);selectedRouteId=null;selectedTransferId=null;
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
      h('div',{class:'gis-selected-title'},staticSymbol(warehouseSvg,'gis-detail-icon'),h('h3',{},depot.depot_name)),chip(depot.status,depotTone(depot.status)),
      h('div',{class:'gis-capacity-heading'},h('span',{},'库容利用率'),h('strong',{},percent(ratio))),bar,
      h('p',{class:'gis-muted'},'库存 / 总库容'+(ratio!==null&&ratio>100?' · 当前数据超过额定库容，请核查':'')),
      detailLine('当前库存',number(depot.stock_quantity)+' 吨'),detailLine('可用库存',number(depot.available_quantity)+' 吨'),detailLine('额定总库容',number(depot.total_capacity)+' 吨'),
      detailLine('所在地区',cityNames[depot.area_code]||depot.area_code),detailLine('地址',!depot.address||/示例|示范|课程/.test(depot.address)?'详细地址待核实':depot.address),
      h('h4',{},'库存品种结构'),inventory,h('h4',{},'环境监测'),
      ...(iot?[h('div',{class:'gis-iot-pair'},h('div',{},h('small',{},'仓内温度'),h('strong',{},number(iot.temperature)+'℃')),h('div',{},h('small',{},'仓内湿度'),h('strong',{},number(iot.humidity)+'%'))),
        detailLine('采集时间',time(iot.collect_time)),detailLine('数据状态',iot.data_status),h('p',{class:'gis-muted'},freshness(iot.collect_time)),detailLine('平均粮温',iot.grain_temperature==null?'尚未接入':number(iot.grain_temperature)+'℃'),detailLine('气体监测','尚未接入')]:[h('p',{class:'gis-muted'},'暂无粮情采集数据')]),
      h('h4',{},'粮库联系'),...(related.length?related.map(route=>h('p',{class:'gis-muted'},route.route_name+(route.route_status==='正常'?'':' · '+route.route_status))):[h('p',{class:'gis-muted'},'当前筛选范围内暂无粮库联系')]),
      h('h4',{},'地区天气'),h('p',{class:'gis-muted'},weather?(weather.condition||weather.weather_type||'历史天气记录')+' · '+number(weather.temperature)+'℃ · '+time(weather.collect_time)+' · '+freshness(weather.collect_time):'暂无天气数据'));
    detail.parentElement.scrollTop=0;
    styleNetwork();
    if(focus){const marker=depotMarkers.get(selectedId);if(marker){map.setView(marker.getLatLng(),Math.max(map.getZoom(),9),{animate:false});marker.openPopup();}}
  }
  function draw(data,alarmResult,transferResult){
    snapshot=data;
    transfers=transferResult?.status==='fulfilled' && Array.isArray(transferResult.value?.items) ? transferResult.value.items : [];
    const transitTotal=transferResult?.status==='fulfilled' ? Number(transferResult.value?.summary?.in_transit_quantity||0) : null;
    const depots=data.depots||[],vehicles=data.vehicles||[],routes=data.routes||[],summary=data.summary||{};
    const alarms=alarmResult.status==='fulfilled'?alarmResult.value:null;
    // /risks 统一风险视图（告警+天气+路况+粮价），字段 risk_id/kind/severity/source/evidence。
    const incompleteSources=(alarms?.source_status||[]).some(source=>source.available===false);
    const alarmItems=Array.isArray(alarms?.items)?alarms.items:null;
    const riskFreshness=row=>{
      const stamp=row.updated_at||row.triggered_at||row.evidence?.collect_time;
      if(!stamp)return{text:'采集时间未知',stale:true};
      const age=Date.now()-Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(stamp)?stamp:String(stamp).replace(' ','T')+'+08:00');
      return !Number.isFinite(age)?{text:'采集时间待核实',stale:true}
        :age>86400000?{text:'数据超过24小时',stale:true}
        :{text:'最近24小时内',stale:false};
    };
    const riskSourceLabel={warehouse_iot:'仓内粮情',external_api:'外部接口',market_price_api:'粮价接口'};
    const kindLabel={stock:'库存不足',temperature:'温度异常',humidity:'湿度异常',weather:'天气风险',traffic:'路况风险',price:'粮价预警'};
    const knownDepots=depots.filter(depot=>utilization(depot)!==null);
    const count=alarmItems&&Number.isFinite(Number(alarms.total))?number(alarms.total):'暂不可用';
    metrics.replaceChildren(...[
      ['粮库节点',number(depots.length),'处 · 当前筛选'],
      ['粮食储备',number(summary.stock_quantity),'吨 · 当前筛选'],
      [knownDepots.length===depots.length?'库容利用率':'已知库容利用率',percent(overallUtilization(knownDepots)),knownDepots.length===depots.length?'按库存吨数 / 总库容':'已知 '+knownDepots.length+'/'+depots.length+' 处 · 按库存 / 库容'],
      [incompleteSources?'已知活跃风险':'活跃风险',count,alarmItems?(incompleteSources?'条 · 部分外部数据源不可用':'条 · 当前账号可见'):'风险服务尚未接通']
    ].map(([title,value,caption],i)=>h('div',{class:'gis-metric'+(i===3?' alarm-metric':'')},staticSymbol(metricSymbols[i],'gis-metric-icon'),h('div',{class:'gis-metric-copy'},h('span',{},title),h('strong',{},value),h('small',{},caption)))));
    const alarmMetric=metrics.querySelector('.alarm-metric');
    if(alarmItems?.length){alarmMetric.setAttribute('role','button');alarmMetric.tabIndex=0;alarmMetric.title='定位活跃告警';const locate=()=>{const alarm=alarmItems.find(a=>depots.some(d=>String(d.depot_id)===String(a.depot_id)));const depot=alarm&&depots.find(d=>String(d.depot_id)===String(alarm.depot_id));if(depot)showDepot(depot,true);const more=root.querySelector('.gis-more');more.open=true;alarmList.scrollIntoView({block:'nearest',behavior:'smooth'});};alarmMetric.onclick=locate;alarmMetric.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();locate();}};}
    map.stop();map.closePopup();depotsLayer.clearLayers();vehiclesLayer.clearLayers();routesLayer.clearLayers();transfersLayer.clearLayers();
    depotMarkers.clear();vehicleMarkers.clear();routeLines.clear();transferLines.clear();depotList.replaceChildren();vehicleList.replaceChildren();routeList.replaceChildren();alarmList.replaceChildren();transferList.replaceChildren();
    const invalid=depots.filter(d=>d.coordinate_valid===false||!latLng(d));
    message.dataset.kind=invalid.length?'warning':'info';
    message.textContent='本次读取：'+time(data.generated_at)+'（北京时间） · 车辆 '+vehicles.length+' 辆（全局） · 路线 '+routes.length+' 条（筛选） · 调拨 '+transfers.length+' 单'+(transitTotal===null?'（调拨服务未接通）':'（在途 '+number(transitTotal)+' 吨）')+(invalid.length?' · '+invalid.length+'处粮库坐标异常，仅保留列表':'')+(depots.length?'':' · 当前筛选无粮库');
    for(const depot of depots){
      const tone=depotTone(depot.status),point=depot.coordinate_valid===false?null:latLng(depot),ratio=utilization(depot);
      depotList.append(h('button',{type:'button',class:'gis-depot-item','data-id':depot.depot_id,'aria-pressed':'false',onclick:()=>showDepot(depot,true)},
        staticSymbol(warehouseSvg,'gis-directory-icon'),h('span',{},h('strong',{},depot.depot_name),chip(depot.status,tone)),h('small',{},number(depot.stock_quantity)+' 吨 · 利用率 '+percent(ratio)+(point?'':' · 坐标异常'))));
      if(point){
        const popup=h('div',{class:'gis-popup'},h('strong',{},depot.depot_name),h('p',{},'库存 '+number(depot.stock_quantity)+' 吨'),h('p',{},'库容利用率 '+percent(ratio)));
        const marker=L.marker(point,{icon:icon('depot',tone,ratio),title:depot.depot_name,alt:depot.depot_name}).bindPopup(popup).bindTooltip(h('span',{},depot.depot_name),{permanent:true,direction:depot.area_code==='420900'?'top':depot.area_code==='421100'?'right':'bottom',offset:depot.area_code==='421100'?[16,0]:[0,20],className:'gis-depot-label'}).addTo(depotsLayer);
        marker.on('click',()=>showDepot(depot));depotMarkers.set(String(depot.depot_id),marker);
      }
    }
    for(const vehicle of vehicles){
      const point=vehicle.coordinate_valid===false?null:latLng(vehicle.latest_location),location=vehicle.latest_location,stale=vehicle.is_stale,label=locationState(vehicle);
      const task=tasks.find(row=>String(row.vehicle_id)===String(vehicle.vehicle_id)&&['assigned','in_transit','arrived'].includes(row.status));
      const info=h('div',{},h('strong',{},vehicle.plate_no),chip(label,stale||!point?'stale':'vehicle'),h('p',{},sourceLabel[location?.source_type]||'来源未核实'),h('small',{},'最后定位：'+time(location?.update_time)));
      const setupMessage=vehicleSetupMessage(task,location);
      if(setupMessage)info.append(h('p',{class:'gis-muted'},setupMessage));
      if(point){
        const popup=h('div',{class:'gis-popup'},h('strong',{},vehicle.plate_no),h('p',{},sourceLabel[location.source_type]||'历史来源未核实'),h('p',{},label),h('p',{},'额定载重 '+(vehicle.capacity==null?'待登记':number(vehicle.capacity)+'吨')),h('p',{},'上报速度 '+number(location.speed)+' km/h'),h('p',{},time(location.update_time)),...(setupMessage?[h('p',{class:'gis-muted'},setupMessage)]:[]));
        const marker=L.marker(point,{icon:icon('vehicle',stale?'stale':'vehicle'),title:vehicle.plate_no,alt:vehicle.plate_no}).bindPopup(popup).bindTooltip(h('span',{},vehicle.plate_no+' · '+(vehicle.status||label)),{direction:'top'});
        const vehicleId=String(vehicle.vehicle_id);
        vehicleMarkers.set(vehicleId,marker);
        if(vehicleId!==trackedVehicle)marker.addTo(vehiclesLayer);
        if(task&&tracking)marker.on('click',()=>void tracking.select(task));
        else info.append(h('button',{type:'button',class:'gis-secondary',onclick:()=>{vehiclesToggle.checked=true;vehiclesLayer.addTo(map);map.setView(point,10,{animate:false});marker.openPopup();}},'查看历史位置'));
      }
      if(task&&tracking)info.append(h('button',{type:'button',class:'gis-secondary',onclick:()=>void tracking.select(task)},'定位并追踪车辆'));
      vehicleList.append(h('div',{class:'gis-logistics-item'},info));
    }
    if(!vehicles.length)vehicleList.append(h('p',{class:'gis-muted'},'暂无车辆数据'));
    for(const route of routes){
      const points=routePoints(route);
      const schematic=route.is_schematic_connection===true;
      const restricted=!schematic&&route.route_status!=='正常';
      if(points.length){
        const line=L.polyline(points,{color:restricted?'#f07575':'#95abb7',weight:2,opacity:restricted ? 0.8 : 0.25,dashArray:restricted?'3 8':'7 7',className:'gis-route'})
          .bindPopup(h('div',{class:'gis-popup'},h('strong',{},route.route_name),schematic?h('p',{},'未登记运输路线'):restricted?h('p',{},route.route_status):null,
            h('small',{},'粮库间业务联系，不是导航道路'))).addTo(routesLayer);
        line.on('click',()=>selectRoute(route,false));routeLines.set(String(route.route_id),line);
      }
      routeList.append(h('div',{class:'gis-logistics-item'},h('strong',{},route.route_name),schematic?chip('待登记'):restricted?chip(route.route_status,'disabled'):null));
    }
    if(!routes.length)routeList.append(h('p',{class:'gis-muted'},'当前范围内暂无运输路线'));
    // 调拨运输（业务单据）：与运输路线（基础资料）分开展示。
    // 跨库按两端粮库坐标画示意虚线；仓间在同一粮库点位画小环；在途用橙色；不虚构车辆/车牌/ETA。
    transferList.append(h('div',{class:'gis-transit-summary'},
      h('strong',{},'在途量 '+(transitTotal===null?'暂不可用':number(transitTotal)+' 吨')),
      h('small',{},'在途与在库分开统计；示意连线非导航路径，不显示未关联车辆的位置')));
    if(trackingStatus)transferList.append(h('p',{class:'gis-muted',role:'status'},trackingStatus));
    if(!tasks.length&&ctx.can('transport:assign'))transferList.append(h('button',{type:'button',class:'gis-secondary',onclick:()=>ctx.openPage?.('transfers')},'创建调拨并绑定车辆'));
    if(!transfers.length)transferList.append(h('p',{class:'gis-muted'},'当前筛选范围内暂无调拨单。'));
    for(const t of transfers){
      const fleet=tasks.filter(row=>String(row.transfer_id)===String(t.transfer_id)),task=fleet[0];
      const sourceDepot=depots.find(d=>String(d.depot_id)===String(t.source_depot_id));
      const targetDepot=depots.find(d=>String(d.depot_id)===String(t.target_depot_id));
      const cross=String(t.source_depot_id)!==String(t.target_depot_id);
      const inTransit=t.status==='in_transit';
      const statusText=({draft:'草稿',in_transit:'在途',received:'已收货',cancelled:'已取消'})[t.status]||t.status||'未知';
      const from=sourceDepot?latLng(sourceDepot):null,to=targetDepot?latLng(targetDepot):null;
      const label=String(t.transfer_id||t.request_id||'');
      const detailText=(cross?'跨库调拨':'仓间调拨')+' '+number(t.quantity)+' 吨 · '+(t.material_name||'品种未知');
      let line=null;
      if(cross&&from&&to&&!task){
        line=L.polyline([from,to],{color:inTransit?'#f08a3c':'#8fb8a8',weight:2,opacity:.8,dashArray:'6 8',className:'gis-transfer-line'})
          .bindPopup(h('div',{class:'gis-popup'},h('strong',{},'调拨单 '+label),h('p',{},detailText),
            h('p',{},'调出：'+(sourceDepot?.depot_name||t.source_depot_name||'—')+' / '+(t.source_warehouse_name||'仓房未知')),
            h('p',{},'调入：'+(targetDepot?.depot_name||t.target_depot_name||'—')+' / '+(t.target_warehouse_name||'仓房未知')),
            h('p',{},'状态：'+statusText),h('small',{},'示意连线，非导航路径；未关联车辆不显示位置')))
          .addTo(transfersLayer);
      }else if(!cross&&from){
        // 仓间调拨：同一粮库点位的小环，不假装两点运输。
        line=L.circleMarker(from,{radius:11,color:inTransit?'#f08a3c':'#8fb8a8',weight:2,fill:false,dashArray:'4 4',className:'gis-transfer-line'})
          .bindPopup(h('div',{class:'gis-popup'},h('strong',{},'仓间调拨 '+label),h('p',{},detailText),
            h('p',{},'粮库：'+(sourceDepot?.depot_name||'—')+' · '+(t.source_warehouse_name||'仓房未知')+' → '+(t.target_warehouse_name||'仓房未知')),
            h('p',{},'状态：'+statusText),h('small',{},'同一粮库内仓间调拨，非两点运输')))
          .addTo(transfersLayer);
      }
      if(line){line.on('click',()=>selectTransfer(t,false));transferLines.set(String(t.transfer_id),line);}
      const buttons=task&&tracking?[h('p',{class:'gis-muted'},'已安排 '+fleet.length+' 辆车 · 合计配载 '+number(fleet.reduce((n,row)=>n+Number(row.quantity),0))+' 吨'),
        h('select',{'aria-label':'选择需要追踪的运输车辆',onchange:event=>{const chosen=fleet.find(row=>String(row.task_id)===event.target.value);if(chosen)void tracking.select(chosen);}},h('option',{value:''},'选择车辆查看定位'),fleet.map(row=>h('option',{value:row.task_id},row.plate_no+' · 装载 '+number(row.quantity)+' 吨')))]:line?[h('button',{type:'button',class:'gis-secondary','data-transfer':t.transfer_id,'aria-pressed':'false',onclick:()=>selectTransfer(t)},'高亮两端')]:[];
      transferList.append(h('div',{class:'gis-logistics-item'},
        h('strong',{},label),chip(statusText,inTransit?'maintenance':t.status==='received'?'normal':'unknown'),
        h('p',{},detailText),
        h('small',{},'调出 '+(sourceDepot?.depot_name||t.source_depot_name||'—')+' · 调入 '+(targetDepot?.depot_name||t.target_depot_name||'—')),
        h('small',{},'发运 '+time(t.dispatched_at)+' · 收货 '+time(t.received_at)),...buttons));
    }
    if(incompleteSources)alarmList.append(h('p',{class:'gis-muted'},'部分天气或路况数据源暂不可用；当前数量只包含已知风险，不代表所有外部条件正常。'));
    if(!alarmItems)alarmList.append(h('p',{class:'gis-muted'},'告警服务暂不可用，未将缺失数据展示为零告警。库存、地图和运输数据仍可查看。'));
    else if(!alarmItems.length)alarmList.append(h('p',{class:'gis-muted'},'当前接口返回暂无活跃告警。'));
    else{
      if(Number(alarms.total)>alarmItems.length)alarmList.append(h('p',{class:'gis-muted'},'全局共 '+number(alarms.total)+' 条，仅展示前 '+alarmItems.length+' 条。'));
      for(const alarm of alarmItems){
        const depot=depots.find(d=>String(d.depot_id)===String(alarm.depot_id));
        const fresh=riskFreshness(alarm);
        const severity=alarm.severity||'medium';
        const button=h('button',{type:'button',class:'gis-alarm-item'+(fresh.stale?' is-stale':''),disabled:!depot&&alarm.scope!=='national',onclick:()=>{if(depot)showDepot(depot,true);else ctx.notice(alarm.message||'全国市场参考风险');}},
          h('strong',{},kindLabel[alarm.kind]||alarm.message||'业务风险'),
          h('span',{},(depot?.depot_name||(alarm.scope==='national'?'全国市场参考':'粮库 '+alarm.depot_id+'（不在筛选范围）'))+(severity==='high'?' · 高风险':'')),
          h('small',{},alarm.message||''),
          h('small',{},'来源 '+(riskSourceLabel[alarm.source]||alarm.source||'未知')+' · '+time(alarm.updated_at||alarm.triggered_at)+' · '+fresh.text),
          alarm.advice?h('small',{},'建议：'+alarm.advice):null);
        alarmList.append(button);
      }
    }
    if(tracking?.current())return;
    fitDepots();
    if(!depots.length){detail.replaceChildren(h('p',{},'当前无粮库，请调整筛选条件。'));selectedId=null;}
    else showDepot(depots.find(d=>String(d.depot_id)===selectedId)||depots[0]);
  }
  async function reload(){
    const current=++request;refresh.disabled=true;refresh.textContent='读取中…';
    try{
      const query=new URLSearchParams({status:status.value});if(region.value)query.set('area_code',region.value);
      // 三接口并行：GIS 聚合、告警、调拨单（业务单据，不塞进 /gis/overview）。
      const results=await Promise.allSettled([
        ctx.api('/gis/overview?'+query,{signal:controller.signal}),
        ctx.api('/risks?page_size=100&status=active',{signal:controller.signal}),
        ctx.api('/transfers?page_size=100',{signal:controller.signal})
      ]);
      if(disposed||current!==request)return;
      if(results[0].status==='rejected')throw results[0].reason;
      if(ctx.can('gps:read')){
        try{
          const capabilities=await ctx.api('/gps/capabilities',{signal:controller.signal});
          if(disposed||current!==request)return;
          trackingStatus=trackingSetupMessage(capabilities);
          if(capabilities.schema_ready&&capabilities.endpoints.some(item=>item.path==='/transport-tasks'&&item.method==='get'&&item.state==='implemented')){
            const results=await Promise.all(['assigned','in_transit','arrived'].map(async taskStatus=>{
              const items=[];for(let page=1;;page++){const result=await ctx.api('/transport-tasks?page_size=100&status='+taskStatus+'&page='+page,{signal:controller.signal});items.push(...result.items);if(!result.items.length||items.length>=result.total)break;}return {items};
            }));
            if(disposed||current!==request)return;
            tasks=results.flatMap(result=>result.items);
            trackingStatus=trackingSetupMessage(capabilities,tasks.length);
            tracking??=createTracking({L,map,ctx,detail,heading:detailHeading,signal:controller.signal,icon,capabilities,highlightVehicle,focusDepot:()=>{
              const depot=snapshot?.depots.find(row=>String(row.depot_id)===selectedId)||snapshot?.depots[0];
              if(depot)showDepot(depot);else{tracking.clear();detailHeading.textContent='粮库详情';detail.replaceChildren(h('p',{},'当前筛选无粮库。'));}
            }});
          }
        }catch(error){if(!controller.signal.aborted)trackingStatus='运输追踪暂不可用：'+error.message;}
      }
      const data=results[0].value;
      if(data.coordinate_system&&data.coordinate_system!=='WGS84')throw new Error('地图坐标系不匹配，请先统一为WGS84。');
      const known=new Set([...region.options].map(o=>o.value));
      for(const depot of data.depots||[])if(depot.area_code&&!known.has(depot.area_code)){region.append(h('option',{value:depot.area_code},(cityNames[depot.area_code]||'地区')+' · '+depot.area_code));known.add(depot.area_code);}
      const options=new Map();for(const depot of data.depots||[])for(const item of depot.inventory||[])options.set(String(item.material_id),item.material_name||'未命名品种');
      const selectedMaterial=material.value;material.replaceChildren(h('option',{value:''},'全部品种'),...Array.from(options,([value,label])=>h('option',{value},label)));if(options.has(selectedMaterial))material.value=selectedMaterial;
      if(material.value){const depots=data.depots.filter(d=>(d.inventory||[]).some(i=>String(i.material_id)===material.value&&Number(i.stock_quantity)>0));const ids=new Set(depots.map(d=>String(d.depot_id)));data.depots=depots;data.routes=(data.routes||[]).filter(r=>ids.has(String(r.start_depot_id))&&ids.has(String(r.end_depot_id)));data.summary={...data.summary,stock_quantity:depots.reduce((sum,d)=>sum+Number(d.stock_quantity||0),0)};}
      draw(data,results[1],results[2]);ctx.notice('');
    }catch(error){
      if(disposed||current!==request)return;
      message.dataset.kind='error';message.textContent='地图读取失败：'+error.message+(snapshot?'；保留上次数据，当前筛选未生效。':'；请刷新重试。');ctx.notice(message.textContent,'error');
    }finally{if(!disposed&&current===request){refresh.disabled=false;refresh.textContent='刷新数据';}}
  }
  region.onchange=reload;status.onchange=reload;material.onchange=reload;refresh.onclick=reload;

  fetch('/pages/gis/regions.geojson',{signal:controller.signal}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(geo=>{
    if(disposed)return;
    boundaryLayer=L.geoJSON(geo,{pane:'boundaries',interactive:false,style:f=>({color:f.properties.name==='湖北省'?'#3ce2d1':'#23495e',weight:f.properties.name==='湖北省'?2:1,opacity:.9,fillColor:f.properties.name==='湖北省'?'#114553':'#0a2031',fillOpacity:.65,className:f.properties.name==='湖北省'?'gis-province-outline':''})}).addTo(map);
    const province=geo.features.find(f=>f.properties.name==='湖北省');
    if(province)provinceBounds=L.geoJSON(province).getBounds();
    L.marker([31.5,110.2],{interactive:false,icon:L.divIcon({className:'gis-province-label',html:'湖北省',iconSize:[90,28]})}).addTo(boundaryLayer);
    if(snapshot&&!tracking?.current())fitDepots();
    if(!streetsToggle.checked)baseStatus.textContent='离线区划底图';
  }).catch(()=>{if(!disposed)baseStatus.textContent='底图未加载';});
  fetch('/pages/gis/hubei-districts.geojson',{signal:controller.signal}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(geo=>{
    if(disposed)return;
    const fills=['#0f3445','#103e4c','#164453','#0d3a46','#17404e','#133947'];
    districtLayer=L.geoJSON(geo,{pane:'districts',interactive:false,style:f=>({color:'#287189',weight:.8,opacity:.85,fillColor:fills[geo.features.indexOf(f)%fills.length],fillOpacity:streetsToggle.checked?0:.7})}).addTo(map);
    map.attributionControl.addAttribution('<a href="https://www.geoboundaries.org/">geoBoundaries</a> · 区划2017');
  }).catch(()=>{});
  await reload();if(!disposed){
    map.invalidateSize();
    if(tracking&&ctx.filters?.task_id)await tracking.select({task_id:ctx.filters.task_id});
    return cleanup;
  }
}
