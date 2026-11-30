import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
import { notImplemented } from '../../shared/http.js';
export function collectionRoutes(repository, auth) {
  const router = Router();
  const roles = ['粮库管理员'];
  router.post('/iot/simulate', auth.allowRoles(...roles), notImplemented('3号'));
  for (const [path,key,idKey] of [['weather','weather','weather_id'],['iot','iot','iot_id'],['locations','locations','location_id']])
    router.use('/'+path, resourceRoutes(repository,{owner:'3号',key,idKey,allowRoles:auth.allowRoles,roles,appendOnly:true}));
  return router;
}
