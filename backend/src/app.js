import {gpsRoutes} from './modules/gps/routes.js';
import {transportRoutes} from './modules/transport/routes.js';
import {createGpsRuntime} from './modules/gps/runtime.js';
import {platformRoutes,defaultBackupDirectory} from './modules/platform/routes.js';
import {createBackupStore} from './modules/platform/backups.js';
import {createMaintenanceGate} from './modules/platform/maintenance.js';
import {depotScope} from './modules/platform/scope.js';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { createRepository } from './data/repository.js';
import { contractGuard } from './contracts/guard.js';
import { createOpenApi } from './contracts/index.js';
import { extensionRoutes } from './modules/extensions/routes.js';
import { createAuth } from './modules/auth/routes.js';
import { gisRoutes } from './modules/gis/routes.js';
import { masterRoutes } from './modules/master/routes.js';
import { collectionRoutes } from './modules/collection/routes.js';
import { logisticsRoutes } from './modules/logistics/routes.js';
import { userRoutes } from './modules/users/routes.js';
import { reportsRoutes } from './modules/reports/routes.js';
import { asyncRoute, HttpError, ok, errorHandler } from './shared/http.js';
export function createApp(repository = createRepository(), platformOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req,res,next) => {
    req.requestId = randomUUID();
    res.set('X-Request-Id',req.requestId);
    res.set('X-Content-Type-Options','nosniff');
    res.set('Cache-Control','no-store');
    const origin = req.get('Origin');
    if (origin && config.origins.includes(origin)) {
      res.set('Access-Control-Allow-Origin',origin);
      res.vary('Origin');
      res.set('Access-Control-Allow-Headers','Content-Type, Authorization');
      res.set('Access-Control-Expose-Headers','X-Request-Id, Idempotency-Replayed, Content-Disposition');
      res.set('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  const gate=platformOptions.maintenanceGate ?? createMaintenanceGate();
  const gpsRuntime=platformOptions.gpsRuntime ?? createGpsRuntime({repository,maintenanceGate:gate,settings:config.gps});
  const store=createBackupStore(repository,platformOptions.backupDirectory??defaultBackupDirectory);
  const auditOperation=async(event,actor,details)=>{
    try { await store.audit(event,actor,{...details,result:'success'}); }
    catch(error) { console.error('操作审计记录失败',event,error.code||error.name); }
  };
  app.use('/api',gate.middleware);
  app.use(express.json({limit:'256kb'}));
  app.get('/api/health', asyncRoute(async (_req,res) => {
    try { await repository.ping(); } catch { throw new HttpError(503,'数据库未连接，请检查 .env 并运行 npm run db:check'); }
    ok(res,{ status:'ok', api_contract_version:'1.0', data_mode:repository.mode, database:repository.mode === 'mysql' ? 'connected' : 'not_used', time:new Date().toISOString() });
  }));
  const auth = createAuth(repository);
  app.use('/api/auth',auth.router);
  app.use('/api',auth.requireAuth);
  app.use('/api',contractGuard(auth,{dataMode:repository.mode}));
  app.use('/api',depotScope(repository));
  app.use('/api',platformRoutes(repository,auth,gate,{...platformOptions,gpsRuntime,store,auditOperation}));
  app.get('/api/meta/permissions',(req,res)=>ok(res,{role:req.user.role,permissions:req.user.permissions}));
  app.get('/api/openapi.json',(_req,res)=>res.json(createOpenApi()));
  app.use('/api/gps',gpsRoutes(repository,gpsRuntime));
  app.use('/api',transportRoutes(repository));
  app.use('/api/gis',gisRoutes(repository));
  app.use('/api',masterRoutes(repository,auth));
  app.use('/api/collections',collectionRoutes(repository,auth));
  app.use('/api',logisticsRoutes(repository,auth));
  app.use('/api/users',userRoutes(repository,auth,auditOperation));
  app.use('/api/reports', reportsRoutes(repository));   // 必须放在 extensionRoutes 之前，否则会被501占位抢先匹配
  app.use('/api',extensionRoutes(repository,gate,auditOperation));
  app.use('/api',(_req,_res,next) => next(new HttpError(404,'接口不存在')));
  app.use(express.static(fileURLToPath(new URL('../../frontend/',import.meta.url))));
  app.use((_req,_res,next) => next(new HttpError(404,'页面不存在')));
  app.use(errorHandler);
  return app;
}
