import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
import { asyncRoute, ok } from '../../shared/http.js';
import {
  createDepot, updateDepot, deleteDepot,
  createMaterial, updateMaterial, deleteMaterial,
  createInventory, createStockFlow, listStockFlows, getStockFlow,
  listInventoryThresholds, setInventoryThreshold
} from './service.js';

export function masterRoutes(repository, auth) {
  const router = Router();
  const roles = ['系统管理员'];
  // 列表与详情沿用只读快照实现；写入口由2号业务层接管，避免各写一套查询。
  for (const [path,key,idKey] of [['depots','depots','depot_id'],['materials','materials','material_id'],['inventories','inventories','inventory_id']])
    router.use('/'+path, resourceRoutes(repository,{owner:'2号',key,idKey,allowRoles:auth.allowRoles,roles,appendOnly:path==='inventories',skipWrites:true}));

  router.post('/depots', asyncRoute(async (req,res) => ok(res, await createDepot(repository, req.body))));
  router.put('/depots/:id', asyncRoute(async (req,res) => ok(res, await updateDepot(repository, req.params.id, req.body))));
  router.delete('/depots/:id', asyncRoute(async (req,res) => ok(res, await deleteDepot(repository, req.params.id))));

  router.post('/materials', asyncRoute(async (req,res) => ok(res, await createMaterial(repository, req.body))));
  router.put('/materials/:id', asyncRoute(async (req,res) => ok(res, await updateMaterial(repository, req.params.id, req.body))));
  router.delete('/materials/:id', asyncRoute(async (req,res) => ok(res, await deleteMaterial(repository, req.params.id))));

  router.post('/inventories', asyncRoute(async (req,res) => ok(res, await createInventory(repository, req.body))));

  // 出入库：首次与幂等重放统一200，用响应头区分，重放不重复扣库。
  router.get('/stock-flows', asyncRoute(async (req,res) => ok(res, await listStockFlows(repository, req.query))));
  router.get('/stock-flows/:id', asyncRoute(async (req,res) => ok(res, await getStockFlow(repository, req.params.id))));
  router.post('/stock-flows', asyncRoute(async (req,res) => {
    const { flow, replayed } = await createStockFlow(repository, req.body, req.user);
    res.set('Idempotency-Replayed', replayed ? 'true' : 'false');
    ok(res, flow);
  }));

  router.get('/inventory-thresholds', asyncRoute(async (req,res) => ok(res, await listInventoryThresholds(repository, req.query))));
  router.put('/inventory-thresholds/:inventory_id', asyncRoute(async (req,res) =>
    ok(res, await setInventoryThreshold(repository, req.params.inventory_id, req.body, req.user))));

  return router;
}
