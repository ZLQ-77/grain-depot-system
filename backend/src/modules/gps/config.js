export function readGpsConfig(env=process.env){
 const integer=(key,fallback,min,max)=>{const raw=env[key]??String(fallback);if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)<min||Number(raw)>max)throw new Error(key+'应为'+min+'至'+max+'的整数');return Number(raw);};
 const enabled=env.GPS_SIMULATION_ENABLED??'false';if(!['true','false'].includes(enabled))throw new Error('GPS_SIMULATION_ENABLED应为true或false');
 return Object.freeze({enabled:enabled==='true',interval_ms:integer('GPS_TICK_INTERVAL_MS',3000,1000,60000),default_time_scale:integer('GPS_DEFAULT_TIME_SCALE',60,1,120),default_speed_kmh:integer('GPS_DEFAULT_SPEED_KMH',60,1,120),speed_alert_kmh:integer('GPS_SPEED_ALERT_KMH',90,1,300),deviation_alert_m:integer('GPS_DEVIATION_ALERT_M',500,10,10000),stale_after_seconds:integer('GPS_STALE_AFTER_SECONDS',120,10,86400),max_points_per_task:integer('GPS_MAX_POINTS_PER_TASK',10000,100,100000),max_active_tasks:integer('GPS_MAX_ACTIVE_TASKS',20,1,20)});
}
