import { Router } from 'express';
import { apiDefinitions } from '../../contracts/index.js';
import { notImplemented } from '../../shared/http.js';
// 路径和权限已由统一contractGuard校验；2/3/6号在各自模块实现后替换对应handler。
export function extensionRoutes() {
  const router=Router();
  for(const endpoint of apiDefinitions.filter(item=>item.extension)) {
    const path=endpoint.path.replace(/\{(\w+)\}/g,':$1');
    router[endpoint.method](path,notImplemented(endpoint.owner));
  }
  return router;
}
