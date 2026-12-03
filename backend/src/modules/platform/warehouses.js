import {HttpError} from '../../shared/http.js';
import {withTransaction,normalizeRow,quantity} from '../../data/writer.js';
export async function saveWarehouse(repository,id,body,{onBefore}={}){
 return withTransaction(repository,async connection=>{
  let old;
  if(id){const [rows]=await connection.execute('SELECT * FROM t_warehouse WHERE warehouse_id=?',[id]);old=rows[0];if(!old)throw new HttpError(404,'仓房不存在');if(body.depot_id&&String(body.depot_id)!==String(old.depot_id))throw new HttpError(409,'有历史记录的仓房不能直接迁移粮库');}
  const depotId=old?.depot_id||body.depot_id;const [depots]=await connection.execute('SELECT * FROM t_grain_depot WHERE depot_id=? FOR UPDATE',[depotId]);if(!depots.length)throw new HttpError(404,'粮库不存在');
  if(id){const [[locked]]=await connection.execute('SELECT * FROM t_warehouse WHERE warehouse_id=? FOR UPDATE',[id]);if(!locked)throw new HttpError(404,'仓房不存在');old=locked;}
  const merged={...old,...body},capacity=Number(quantity(merged.total_capacity));
  const [[assigned]]=await connection.execute('SELECT COALESCE(SUM(total_capacity),0) AS used FROM t_warehouse WHERE depot_id=? AND warehouse_id<>?',[depotId,id||'0']);
  if(Number(assigned.used)+capacity>Number(depots[0].total_capacity)+.00001)throw new HttpError(409,'仓房分配容量之和超过粮库总库容，请先调整其他仓房容量');
  if(id){
   const [[stock]]=await connection.execute('SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE warehouse_id=?',[id]);
   if(Number(stock.total)>capacity)throw new HttpError(409,'仓房容量不能小于已有库存');
   if(body.status==='停用'&&old.status!=='停用'){
    if(Number(stock.total)>0)throw new HttpError(409,'仓房仍有库存，不能退出使用；可改为「停止入库」，继续监测、盘点并安排出库');
    const [transfers]=await connection.execute("SELECT t.transfer_id FROM t_transfer t JOIN t_grain_inventory i ON i.inventory_id=t.source_inventory_id WHERE t.status IN ('draft','in_transit') AND (t.target_warehouse_id=? OR i.warehouse_id=?) LIMIT 1",[id,id]);
    const [stocktakes]=await connection.execute("SELECT s.stocktake_id FROM t_stocktake s JOIN t_grain_inventory i ON i.inventory_id=s.inventory_id WHERE s.status='draft' AND i.warehouse_id=? LIMIT 1",[id]);
    if(transfers.length||stocktakes.length)throw new HttpError(409,'仓房仍有未完成的调拨或盘存单，不能退出使用');
   }
   if(body.status&&body.status!=='正常'&&old.status==='正常'){
    const [incoming]=await connection.execute("SELECT transfer_id FROM t_transfer WHERE target_warehouse_id=? AND status='in_transit' LIMIT 1",[id]);
    if(incoming.length)throw new HttpError(409,'仓房仍有在途待收货调拨，请先收货再停止入库或维护');
   }
  }
  try{
   if(id)await connection.execute('UPDATE t_warehouse SET warehouse_code=?,warehouse_name=?,total_capacity=?,status=?,remark=?,update_time=NOW() WHERE warehouse_id=?',[merged.warehouse_code,merged.warehouse_name,capacity,merged.status||'正常',merged.remark||'',id]);
   else{const [r]=await connection.execute('INSERT INTO t_warehouse(depot_id,warehouse_code,warehouse_name,total_capacity,status,remark,update_time) VALUES(?,?,?,?,?,?,NOW())',[depotId,merged.warehouse_code,merged.warehouse_name,capacity,merged.status||'正常',merged.remark||'']);id=String(r.insertId);}
  }catch(e){if(e.code==='ER_DUP_ENTRY')throw new HttpError(409,'仓房编码重复');throw e;}
  const [rows]=await connection.execute('SELECT * FROM t_warehouse WHERE warehouse_id=?',[id]);
  onBefore?.(old);
  return normalizeRow(rows[0]);
 });
}
