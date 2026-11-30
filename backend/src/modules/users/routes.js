import { Router } from 'express';
import { notImplemented } from '../../shared/http.js';
export function userRoutes(auth) {
  const router = Router();
  router.use(auth.allowRoles('系统管理员'));
  router.all('/', notImplemented('1号后续用户管理扩展'));
  router.all('/:id', notImplemented('1号后续用户管理扩展'));
  return router;
}
