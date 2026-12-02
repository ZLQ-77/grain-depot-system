import {startRiskPolling} from './modules/risks/collector.js';
import {createMaintenanceGate} from './modules/platform/maintenance.js';
import { createApp } from './app.js';
import { createRepository } from './data/repository.js';
import { config } from './config.js';
const repository = createRepository();
try {
  await repository.ping();
  const maintenanceGate=createMaintenanceGate();
  const server = createApp(repository,{maintenanceGate}).listen(config.port,config.host,() => {
    console.log('Grain Shield: http://' + config.host + ':' + config.port);
    console.log('DATA_MODE=' + config.mode + (config.mode === 'demo' ? '（只读示例，不代表MySQL已连接）' : '（MySQL）'));
  });
  const stopPolling=startRiskPolling(repository,{maintenanceGate,onError:()=>console.error('外部风险采集暂不可用，将在后续周期重试')});
  server.on('close',stopPolling);
  server.on('error', async error => { console.error('启动失败:',error.code); await repository.close(); process.exitCode=1; });
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal,() => server.close(async () => { await repository.close(); process.exit(0); }));
} catch (error) {
  console.error('启动失败:', error.code || error.message, '请检查 .env，运行 npm run db:check。不会自动回退为演示模式。');
  await repository.close();
  process.exitCode=1;
}
