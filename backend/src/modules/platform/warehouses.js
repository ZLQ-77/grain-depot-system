import {HttpError} from '../../shared/http.js';
import {withTransaction,normalizeRow,quantity} from '../../data/writer.js';
export async function saveWarehouse(repository,id,body){
 return withTransaction(repository,async connection=>{
  let old;
  if(id){const [rows]=await connection.execute('SELECT * FROM t_warehouse WHERE warehouse_id=?',[id]);old=rows[0];if(!old)throw new HttpError(404,'仓房不存在');if(body.depot_id&&String(body.depot_id)!==String(old.depot_id))throw new HttpError(409,'有历史记录的仓房不能直接迁移粮库');}
  const depotId=old?.depot_id||body.depot_id;const [depots]=await connection.execute('SELECT * FROM t_grain_depot WHERE depot_id=? FOR UPDATE',[depotId]);if(!depots.length)throw new HttpError(404,'粮库不存在');
  const merged={...old,...body},capacity=Number(quantity(merged.total_capacity));
  const [[assigned]]=await connection.execute('SELECT COALESCE(SUM(total_capacity),0) AS used FROM t_warehouse WHERE depot_id=? AND warehouse_id<>?',[depotId,id||'0']);
  if(Number(assigned.used)+capacity>Number(depots[0].total_capacity)+.00001)throw new HttpError(409,'仓房分配容量之和超过粮库总库容，请先调整其他仓房容量');
  if(id){const [[stock]]=await connection.execute('SELECT COALESCE(SUM(stock_quantity),0) AS total FROM t_grain_inventory WHERE warehouse_id=?',[id]);if(Number(stock.total)>capacity)throw new HttpError(409,'仓房容量不能小于已有库存');}
  try{
   if(id)await connection.execute('UPDATE t_warehouse SET warehouse_code=?,warehouse_name=?,total_capacity=?,status=?,remark=?,update_time=NOW() WHERE warehouse_id=?',[merged.warehouse_code,merged.warehouse_name,capacity,merged.status||'正常',merged.remark||'',id]);
   else{const [r]=await connection.execute('INSERT INTO t_warehouse(depot_id,warehouse_code,warehouse_name,total_capacity,status,remark,update_time) VALUES(?,?,?,?,?,?,NOW())',[depotId,merged.warehouse_code,merged.warehouse_name,capacity,merged.status||'正常',merged.remark||'']);id=String(r.insertId);}
  }catch(e){if(e.code==='ER_DUP_ENTRY')throw new HttpError(409,'仓房编码重复');throw e;}
  const [rows]=await connection.execute('SELECT * FROM t_warehouse WHERE warehouse_id=?',[id]);return normalizeRow(rows[0]);
 });
}
