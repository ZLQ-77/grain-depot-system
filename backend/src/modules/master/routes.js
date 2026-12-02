import { Router } from 'express';
import { resourceRoutes } from '../resources.js';
import { asyncRoute, ok, HttpError } from '../../shared/http.js';
import {
  createDepot, updateDepot, deleteDepot,
  createMaterial, updateMaterial, deleteMaterial,
  createInventory, createStockFlow, listStockFlows, getStockFlow,
  listInventoryThresholds, setInventoryThreshold
} from './service.js';
import { listStocktakes, getStocktake, createStocktake, confirmStocktake, cancelStocktake } from './stocktake.js';
import { listTransfers, getTransfer, createTransfer, dispatchTransfer, receiveTransfer, cancelTransfer } from './transfer.js';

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

  // 盘存/调拨依赖003新增的作废审计字段。未执行升级时先给可操作指引，
  // 避免直接抛“未知列”500让调用方无法判断是自己写错了还是库没升级。
  const requireOperations = asyncRoute(async (_req, _res, next) => {
    if (repository.mode === 'mysql' && await repository.hasOperations?.() === false)
      throw new HttpError(503, '数据库未升级，请先执行 npm run db:migrate（缺少盘存/调拨作废审计字段）');
    next();
  });
  router.use(['/stocktakes', '/transfers'], requireOperations);

  // 盘存：制单只快照账面数，确认才调账，差额必写流水。
  router.get('/stocktakes', asyncRoute(async (req,res) => ok(res, await listStocktakes(repository, req.query))));
  router.get('/stocktakes/:id', asyncRoute(async (req,res) => ok(res, await getStocktake(repository, req.params.id))));
  router.post('/stocktakes', asyncRoute(async (req,res) => {
    const { stocktake, replayed } = await createStocktake(repository, req.body, req.user);
    res.set('Idempotency-Replayed', replayed ? 'true' : 'false');
    ok(res, stocktake);
  }));
  router.post('/stocktakes/:id/confirm', asyncRoute(async (req,res) =>
    ok(res, await confirmStocktake(repository, req.params.id, req.user))));
  router.post('/stocktakes/:id/cancel', asyncRoute(async (req,res) =>
    ok(res, await cancelStocktake(repository, req.params.id, req.body, req.user))));

  // 调拨：draft→in_transit→received，发运扣来源、收货增目标，两端同一事务。
  router.get('/transfers', asyncRoute(async (req,res) => ok(res, await listTransfers(repository, req.query))));
  router.get('/transfers/:id', asyncRoute(async (req,res) => ok(res, await getTransfer(repository, req.params.id))));
  router.post('/transfers', asyncRoute(async (req,res) => {
    const { transfer, replayed } = await createTransfer(repository, req.body, req.user);
    res.set('Idempotency-Replayed', replayed ? 'true' : 'false');
    ok(res, transfer);
  }));
  router.post('/transfers/:id/dispatch', asyncRoute(async (req,res) =>
    ok(res, await dispatchTransfer(repository, req.params.id, req.user))));
  router.post('/transfers/:id/receive', asyncRoute(async (req,res) =>
    ok(res, await receiveTransfer(repository, req.params.id, req.user))));
  router.post('/transfers/:id/cancel', asyncRoute(async (req,res) =>
    ok(res, await cancelTransfer(repository, req.params.id, req.body, req.user))));

  return router;
}
