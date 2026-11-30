import { Router } from 'express';
import { asyncRoute, HttpError, ok, notImplemented } from '../shared/http.js';
// 只读列表用于联调；写接口保留给2/3号，返回501而不是伪造成功。
export function resourceRoutes(repository, { owner, key, idKey, allowRoles, roles, appendOnly = false }) {
  const router = Router();
  router.get('/', asyncRoute(async (req,res) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.page_size || 20);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100)
      throw new HttpError(400,'page 为正整数，page_size 范围1至100');
    let rows = (await repository.getSnapshot())[key];
    for (const field of ['depot_id','material_id','vehicle_id','area_code','status']) {
      if (req.query[field]) rows = rows.filter(row => String(row[field]) === req.query[field]);
    }
    if (req.query.keyword) rows = rows.filter(row => Object.values(row).some(value => String(value).includes(req.query.keyword)));
    ok(res, { items:rows.slice((page-1)*pageSize,page*pageSize), total:rows.length, page, page_size:pageSize, data_mode:repository.mode });
  }));
  router.get('/:id', asyncRoute(async (req,res) => {
    const row = (await repository.getSnapshot())[key].find(item => item[idKey] === req.params.id);
    if (!row) throw new HttpError(404,'记录不存在');
    ok(res,row);
  }));
  router.post('/', allowRoles(...roles), notImplemented(owner));
  if (!appendOnly) {
    router.put('/:id', allowRoles(...roles), notImplemented(owner));
    router.delete('/:id', allowRoles(...roles), notImplemented(owner));
  }
  return router;
}
