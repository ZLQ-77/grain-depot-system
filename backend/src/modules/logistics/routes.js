import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
export function logisticsRoutes(repository, auth) {
  const router = Router();
  for (const [path,key,idKey] of [['vehicles','vehicles','vehicle_id'],['routes','routes','route_id']])
    router.use('/'+path, resourceRoutes(repository,{owner:'3号',key,idKey,allowRoles:auth.allowRoles,roles:['系统管理员','粮库管理员']}));
  return router;
}
