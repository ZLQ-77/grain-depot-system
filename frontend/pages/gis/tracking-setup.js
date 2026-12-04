// 展示定位链路的实际前提，避免把历史车辆标点误认为已运行的模拟。
export function trackingSetupMessage(capabilities,taskCount=null){
 if(!capabilities?.schema_ready)return capabilities?.message||'运输定位基础尚未就绪，请联系负责人升级数据库。';
 const implemented=capabilities.endpoints?.some(e=>e.path==='/transport-tasks'&&e.method==='get'&&e.state==='implemented');
 if(!implemented)return '当前后端尚未加载运输任务接口；更新代码后需要重启后端。';
 if(capabilities.suspended_after_restore)return '还原后定位模拟已暂停，请负责人检查任务并重启后端，再手动继续。';
 if(!capabilities.enabled)return '定位模拟尚未开启；请负责人设置GPS_SIMULATION_ENABLED=true并重启后端。历史位置仍可查询。';
 if(!capabilities.worker_registered||!capabilities.scheduler_running)return '定位模拟引擎尚未运行，请负责人检查并重启后端。';
 if(taskCount===0)return '当前没有可追踪的运输任务。先创建跨库调拨，绑定车辆与路线并发运，再点击“定位并追踪车辆”启动模拟。';
 return '';
}
export function vehicleSetupMessage(task,location){
 if(!task)return '当前可见范围内没有关联运输任务；有坐标时仅展示历史位置。';
 if(task.status==='assigned')return '车辆已绑定，尚未发运；发运后可在运输详情启动模拟。';
 if(task.status==='in_transit'&&(!location||String(location.task_id)!==String(task.task_id)))return '在途任务尚未收到定位，请点击“定位并追踪车辆”查看并启动模拟。';
 return '';
}
