import { parseTime } from './gis/service.js';
import { Router } from 'express';
import { asyncRoute, HttpError, ok, notImplemented } from '../shared/http.js';
// 只读列表用于联调；写接口默认返回501，负责人可传入 create/update/remove 覆盖实现；skipWrites 表示模块自行接管写路由。
export function resourceRoutes(repository, { owner, key, idKey, allowRoles, roles, appendOnly = false, skipWrites = false, create, update, remove }) {
  const router = Router();
  router.get('/', asyncRoute(async (req,res) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.page_size || 20);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100)
      throw new HttpError(400,'page 为正整数，page_size 范围1至100');
    let rows = (await repository.getSnapshot())[key];
    for (const field of ['warehouse_id','depot_id','material_id','vehicle_id','area_code','status','device_code','grain_type','route_status','start_depot_id','end_depot_id']) {
      if (req.query[field]) rows = rows.filter(row => String(row[field]) === req.query[field]);
    }
    if(req.query.start_time || req.query.end_time) {
      rows=rows.filter(row=>{
        const time=parseTime(row.collect_time || row.update_time);
        return Number.isFinite(time) && (!req.query.start_time || time>=Date.parse(req.query.start_time)) &&
          (!req.query.end_time || time<Date.parse(req.query.end_time));
      });
    }
    if (req.query.keyword) rows = rows.filter(row => Object.values(row).some(value => String(value).includes(req.query.keyword)));
    // 稳定排序：业务时间倒序 + 编号倒序，保证新采集记录出现在第一页，翻页不重不漏。
    // 业务时间优先取 collect_time，再取 update_time；编号取该资源主键或通用 *_id。
    const timeOf = row => parseTime(row.collect_time || row.update_time || row.triggered_at || row.create_time);
    const idOf = row => {
      const value = row[idKey] ?? row[`${key}_id`] ?? row.id ?? 0;
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    };
    rows = rows.slice().sort((a, b) => {
      const ta = timeOf(a), tb = timeOf(b);
      const fa = Number.isFinite(ta), fb = Number.isFinite(tb);
      if (fa && fb && ta !== tb) return tb - ta;
      if (fa !== fb) return fa ? -1 : 1;
      return idOf(b) - idOf(a);
    });
    ok(res, { items:rows.slice((page-1)*pageSize,page*pageSize), total:rows.length, page, page_size:pageSize, data_mode:repository.mode });
  }));
  router.get('/:id', asyncRoute(async (req,res) => {
    const row = (await repository.getSnapshot())[key].find(item => item[idKey] === req.params.id);
    if (!row) throw new HttpError(404,'记录不存在');
    ok(res,row);
  }));
  if (!skipWrites) {
    router.post('/', allowRoles(...roles), create || notImplemented(owner));
    if (!appendOnly) {
      router.put('/:id', allowRoles(...roles), update || notImplemented(owner));
      router.delete('/:id', allowRoles(...roles), remove || notImplemented(owner));
    }
  }
  return router;
}
