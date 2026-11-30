import { Router } from 'express';
import { asyncRoute, ok } from '../../shared/http.js';
import { buildOverview } from './service.js';
export function gisRoutes(repository) {
  const router = Router();
  router.get('/overview', asyncRoute(async (req,res) => {
    const data = buildOverview(await repository.getSnapshot(), req.query);
    ok(res, { ...data, data_mode:repository.mode });
  }));
  return router;
}
