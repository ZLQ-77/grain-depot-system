import {verifyMarketSchema} from '../../../scripts/market-upgrade.js';
import {createHash} from 'node:crypto';
import {withTransaction,normalizeRows,toDbDateTime} from '../../data/writer.js';
import {HttpError} from '../../shared/http.js';
import {validateQuote,assertNoDuplicate,approveQuote,toPriceView} from './service.js';
async function transact(repository,handler) {
 return withTransaction(repository,async connection=>{
  const [tables]=await connection.execute("SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='t_foundation_migration'");if(!tables.length)throw new HttpError(503,'请先升级数据库',{reason:'UPGRADE_REQUIRED'});
  const [ledger]=await connection.execute('SELECT version FROM t_foundation_migration WHERE version=?',['004_market_price_audit']);if(!ledger.length)throw new HttpError(503,'请先升级数据库以启用报价审核',{reason:'UPGRADE_REQUIRED'});
  try{await verifyMarketSchema(connection);}catch{throw new HttpError(503,'报价数据库结构不完整，请先运行 db:migrate 核对升级',{reason:'UPGRADE_REQUIRED'});}
  await connection.execute('SELECT enterprise_id FROM t_enterprise ORDER BY enterprise_id LIMIT 1 FOR UPDATE');return handler(connection);
 });
}
export async function createQuote(repository,body) {
 return transact(repository,async connection=>{
  const [materials]=await connection.execute('SELECT * FROM t_grain_material');const record=validateQuote(body,materials);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(record.quote_date)||!Number.isFinite(Date.parse(record.quote_date+'T00:00:00Z'))||new Date(record.quote_date+'T00:00:00Z').toISOString().slice(0,10)!==record.quote_date||Date.parse(record.quote_date+'T00:00:00+08:00')>Date.now())throw new HttpError(400,'报价日期必须有效且不晚于今天');
  let url;try{url=new URL(record.source_url);}catch{throw new HttpError(400,'原文链接无效');}if(!['http:','https:'].includes(url.protocol))throw new HttpError(400,'仅支持HTTP/HTTPS原文链接');
  const [rows]=await connection.execute('SELECT * FROM t_market_price');assertNoDuplicate(normalizeRows(rows),record);
  record.quote_fingerprint=createHash('sha256').update(JSON.stringify([record.source_url,record.quote_date,record.comparable_key])).digest('hex');
  const columns=Object.keys(record);const [result]=await connection.execute('INSERT INTO t_market_price('+columns.join(',')+",audit_status,change_status,collect_time,enter_time) VALUES("+columns.map(()=>'?').join(',')+",'pending','unavailable',?,NOW())",[...columns.map(k=>record[k]),record.quote_date+' 00:00:00']);
  const [saved]=await connection.execute('SELECT * FROM t_market_price WHERE price_id=?',[result.insertId]);return toPriceView(normalizeRows(saved)[0],materials.find(m=>String(m.material_id)===record.material_id));
 });
}
export async function auditQuote(repository,id,body,user) {
 return transact(repository,async connection=>{
  const [data]=await connection.execute('SELECT * FROM t_market_price');const rows=normalizeRows(data),record=rows.find(r=>r.price_id===String(id));if(!record)throw new HttpError(404,'报价记录不存在');
  if(!['approve','reject'].includes(body.action))throw new HttpError(400,'审核动作必须为 approve 或 reject');
  const target=body.action==='approve'?'approved':'rejected';
  if(record.audit_status!=='pending'){if(record.audit_status===target)return toPriceView(record);throw new HttpError(409,'已审核报价不能反向修改');}
  Object.assign(record,{audit_status:target,audit_by:String(user.user_id),audit_time:new Date().toISOString()});
  await connection.execute('UPDATE t_market_price SET audit_status=?,audit_by=?,audit_time=? WHERE price_id=?',[target,record.audit_by,toDbDateTime(record.audit_time),id]);
  const sequence=rows.filter(r=>r.audit_status==='approved'&&r.comparable_key===record.comparable_key).sort((a,b)=>Date.parse(a.quote_date)-Date.parse(b.quote_date)||Number(a.price_id)-Number(b.price_id));
  for(const item of sequence){const updated=approveQuote(rows,{...item,audit_status:'pending'},item.audit_by);Object.assign(item,{baseline_price_id:updated.baseline_price_id,baseline_price:updated.baseline_price,baseline_time:updated.baseline_time,change_rate:updated.change_rate,change_status:updated.change_status});await connection.execute('UPDATE t_market_price SET baseline_price_id=?,baseline_price=?,baseline_time=?,change_rate=?,change_status=? WHERE price_id=?',[item.baseline_price_id,item.baseline_price,item.baseline_time?String(item.baseline_time).slice(0,10)+' 00:00:00':null,item.change_rate,item.change_status,item.price_id]);}
  const [materials]=await connection.execute('SELECT * FROM t_grain_material WHERE material_id=?',[record.material_id]);return toPriceView(record,materials[0]);
 });
}
