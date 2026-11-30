import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
export function masterRoutes(repository, auth) {
  const router = Router();
  const roles = ['系统管理员'];
  for (const [path,key,idKey] of [['depots','depots','depot_id'],['materials','materials','material_id'],['inventories','inventories','inventory_id']])
    router.use('/'+path, resourceRoutes(repository,{owner:'2号',key,idKey,allowRoles:auth.allowRoles,roles,appendOnly:path==='inventories'}));
  return router;
}
