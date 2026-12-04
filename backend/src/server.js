import {startRiskPolling} from './modules/risks/collector.js';
import {createMaintenanceGate} from './modules/platform/maintenance.js';
import {createGpsRuntime} from './modules/gps/runtime.js';
import {createGpsWorker} from './modules/gps/worker.js';
import {createApp} from './app.js';
import {createRepository} from './data/repository.js';
import {config} from './config.js';
const repository=createRepository();
try{
 await repository.ping();
 const maintenanceGate=createMaintenanceGate();
 const gpsRuntime=createGpsRuntime({repository,maintenanceGate,settings:config.gps,onError:()=>console.error('定位模拟本轮处理失败，将在后续周期重试')});
 const gpsWorker=createGpsWorker({repository,settings:config.gps});
 if(gpsWorker)gpsRuntime.registerWorker(gpsWorker);
 const server=createApp(repository,{maintenanceGate,gpsRuntime}).listen(config.port,config.host,()=>{
  console.log('Grain Shield: http://'+config.host+':'+config.port);
  console.log('DATA_MODE='+config.mode+(config.mode==='demo'?'（只读示例，不代表MySQL已连接）':'（MySQL）'));
  gpsRuntime.start();
  console.log('定位模拟：'+(!config.gps.enabled?'未开启':!gpsWorker?'引擎待接入，未生成定位':'已注册后台引擎；仅显式启动的任务可运行'));
 });
 const stopPolling=startRiskPolling(repository,{maintenanceGate,onError:()=>console.error('外部风险采集暂不可用，将在后续周期重试')});
 server.on('close',()=>{stopPolling();void gpsRuntime.stop();});
 server.on('error',async error=>{console.error('启动失败:',error.code);stopPolling();await gpsRuntime.stop();await repository.close();process.exitCode=1;});
 let closing=false;
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{
  if(closing)return;closing=true;stopPolling();
  // 先停止并等待GPS事务结束，再关闭数据库连接池。
  const closed=new Promise(resolve=>server.close(resolve));
  await gpsRuntime.stop();await closed;await repository.close();process.exit(0);
 });
}catch(error){
 console.error('启动失败:',error.code||error.message,'请检查 .env，运行 npm run db:check。不会自动回退为演示模式。');
 await repository.close();process.exitCode=1;
}
