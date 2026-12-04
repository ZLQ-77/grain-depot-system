import {AsyncLocalStorage} from 'node:async_hooks';
import {HttpError,asyncRoute} from '../../shared/http.js';
import {config} from '../../config.js';
export const scopeContext=new AsyncLocalStorage();
export function scopedSnapshot(snapshot){
 const depotId=scopeContext.getStore()?.depotId;if(!depotId)return snapshot;
 const scoped={...snapshot};
 const affected=row=>{if(row.kind!=='traffic')return false;try{const evidence=typeof row.evidence==='string'?JSON.parse(row.evidence):row.evidence;return evidence?.affected_depot_ids?.map(String).includes(depotId);}catch{return false;}};
 for(const key of ['depots','inventories','iot','envThresholds','alarms','warehouses','prices','risks','externalSnapshots'])if(Array.isArray(snapshot[key]))scoped[key]=snapshot[key].filter(row=>String(key==='depots'?row.depot_id:row.depot_id)===depotId || (['prices','risks'].includes(key)&&row.depot_id==null)||(key==='risks'&&affected(row)));
 if(snapshot.vehicles?.some(v=>Object.hasOwn(v,'depot_id')))scoped.vehicles=snapshot.vehicles.filter(v=>[v.depot_id,v.current_depot_id,v.active_source_depot_id,v.active_target_depot_id].some(id=>id!=null&&String(id)===depotId));
 const warehouseIds=new Set((scoped.warehouses||[]).map(w=>String(w.warehouse_id)));
 if(snapshot.warehouseThresholds)scoped.warehouseThresholds=snapshot.warehouseThresholds.filter(t=>warehouseIds.has(String(t.warehouse_id)));
 return scoped;
}
export function depotScope(repository){
 return asyncRoute(async(req,res,next)=>{
  if(!await repository.hasFoundation?.())return next();
  const endpoint=req.apiContract?.path||'';
  // 先校验仓房与粮库关系，再执行业务；旧接口可继续用默认1号仓。
  if(req.body?.warehouse_id){const [rows]=await repository.pool.execute('SELECT depot_id FROM t_warehouse WHERE warehouse_id=?',[req.body.warehouse_id]);if(!rows.length)throw new HttpError(404,'仓房不存在');if(req.body.depot_id&&String(req.body.depot_id)!==String(rows[0].depot_id))throw new HttpError(400,'仓房不属于所选粮库');}
  if((endpoint==='/depots'&&req.method==='POST')||(endpoint==='/depots/{id}'&&req.method==='DELETE'))throw new HttpError(409,'本项目固定管理武汉、宜昌、襄阳三个粮库，请维护现有点位');
  if(req.user.role!=='粮库管理员')return next();
  if(endpoint.startsWith('/gps/')||endpoint.startsWith('/transport-tasks'))return next();
  if(endpoint==='/gis/overview'||endpoint.startsWith('/collections/locations')){
    const depotId=req.user.depot_id;
    return scopeContext.run({depotId:config.allDepotsVisible?undefined:depotId,restrictTracking:true,trackingDepotId:depotId},()=>next());
  }
  if(config.allDepotsVisible && req.method==='GET')return next();
  const depotId=req.user.depot_id;
  if(req.body?.warehouse_id){const [warehouses]=await repository.pool.execute('SELECT depot_id FROM t_warehouse WHERE warehouse_id=?',[req.body.warehouse_id]);if(warehouses.length&&String(warehouses[0].depot_id)!==depotId)throw new HttpError(403,'不能操作其他粮库仓房');}
  if(!depotId)throw new HttpError(403,'尚未分配所属粮库，请联系系统管理员');
  if(req.query.depot_id&&req.query.depot_id!==depotId)throw new HttpError(403,'不能查询其他粮库数据');
  if(req.body?.depot_id&&String(req.body.depot_id)!==depotId)throw new HttpError(403,'不能操作其他粮库');
  const thresholdPath=req.path.match(/^\/monitoring\/thresholds\/([0-9]+)\/?$/i);
  if(thresholdPath&&thresholdPath[1]!==depotId)throw new HttpError(403,'不能修改其他粮库阈值');
  if(endpoint==='/depots/{id}'&&req.params.id&&req.params.id!==depotId)throw new HttpError(403,'不能操作其他粮库');
  const match=req.path.match(/^\/depots\/([0-9]+)\/?$/i);if(match&&match[1]!==depotId)throw new HttpError(403,'不能操作其他粮库');
  if(req.body?.inventory_id){const [rows]=await repository.pool.execute('SELECT depot_id FROM t_grain_inventory WHERE inventory_id=?',[req.body.inventory_id]);if(!rows.length)throw new HttpError(404,'库存不存在');if(String(rows[0].depot_id)!==depotId)throw new HttpError(403,'不能操作其他粮库库存');}
  const flow=req.path.match(/^\/stock-flows\/([0-9]+)\/?$/i);
  if(flow){const [rows]=await repository.pool.execute('SELECT i.depot_id FROM t_stock_flow f JOIN t_grain_inventory i ON i.inventory_id=f.inventory_id WHERE f.flow_id=?',[flow[1]]);if(rows.length&&String(rows[0].depot_id)!==depotId)throw new HttpError(403,'不能查询其他粮库流水');}
  const warehousePath=req.path.match(/^\/warehouses\/([0-9]+)(?:\/|$)/i);
  if(warehousePath){const [rows]=await repository.pool.execute('SELECT depot_id FROM t_warehouse WHERE warehouse_id=?',[warehousePath[1]]);if(rows.length&&String(rows[0].depot_id)!==depotId)throw new HttpError(403,'不能访问其他粮库仓房');}
  const business=req.path.match(/^\/(stocktakes|transfers)\/([0-9]+)(?:\/(receive|confirm|dispatch|cancel))?\/?$/);
  if(business){
    if(business[1]==='stocktakes'){const [rows]=await repository.pool.execute('SELECT i.depot_id FROM t_stocktake s JOIN t_grain_inventory i ON i.inventory_id=s.inventory_id WHERE s.stocktake_id=?',[business[2]]);if(rows.length&&String(rows[0].depot_id)!==depotId)throw new HttpError(403,'不能访问其他粮库盘存单');}
    else{const [rows]=await repository.pool.execute('SELECT i.depot_id AS source_depot_id,w.depot_id AS target_depot_id FROM t_transfer t JOIN t_grain_inventory i ON i.inventory_id=t.source_inventory_id JOIN t_warehouse w ON w.warehouse_id=t.target_warehouse_id WHERE t.transfer_id=?',[business[2]]);if(rows.length&&!(business[3]==='receive'?String(rows[0].target_depot_id)===depotId:[String(rows[0].source_depot_id),String(rows[0].target_depot_id)].includes(depotId)))throw new HttpError(403,'不能操作无关粮库调拨单');}
  }
  if(req.apiContract?.query?.depot_id)req.query.depot_id=depotId;
  scopeContext.run({depotId},()=>next());
 });
}
