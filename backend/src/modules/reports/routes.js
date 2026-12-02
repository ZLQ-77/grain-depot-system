import { Router } from 'express';
import { asyncRoute, ok } from '../../shared/http.js';
import { inventoryReport, flowReport, alarmReport,
         allInventoryRows, allFlowRows, allAlarmRows, attachNames, withFlowCategory } from './service.js';
import { queryTransitRows } from '../master/transfer.js';
import { sendCsv, COLUMNS } from './csv.js';

export function reportsRoutes(repository) {
  const router = Router();

  router.get('/inventory',    asyncRoute(async (req, res) => ok(res, await inventoryReport(repository, req.query))));
  router.get('/stock-flows',  asyncRoute(async (req, res) => ok(res, await flowReport(repository, req.query))));
  router.get('/alarms',       asyncRoute(async (req, res) => ok(res, await alarmReport(repository, req.query))));

  router.get('/inventory/export', asyncRoute(async (req, res) =>
    sendCsv(res, 'inventory-report.csv', COLUMNS.inventory, await allInventoryRows(repository, req.query))));
  // 在途调拨单独导出：库存CSV只含在库明细，不能让用户用它在库合计核对页面总库存。
  router.get('/in-transit/export', asyncRoute(async (req, res) =>
    sendCsv(res, 'in-transit-report.csv', COLUMNS.transit, await queryTransitRows(repository, req.query))));
  router.get('/stock-flows/export', asyncRoute(async (req, res) =>
    sendCsv(res, 'stock-flow-report.csv', COLUMNS.stockFlows,
      withFlowCategory(await attachNames(repository, await allFlowRows(repository, req.query))))));
  router.get('/alarms/export', asyncRoute(async (req, res) =>
    sendCsv(res, 'alarm-report.csv', COLUMNS.alarms, await attachNames(repository, await allAlarmRows(repository, req.query)))));

  return router;
}
