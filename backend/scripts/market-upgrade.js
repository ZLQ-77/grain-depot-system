import {createHash} from 'node:crypto';
export const quoteColumns={quote_fingerprint:'CHAR(64) NULL',grain_type:'VARCHAR(50) NULL',grade:'VARCHAR(30) NULL',price_type:'VARCHAR(30) NULL',region:'VARCHAR(80) NULL',source_url:'VARCHAR(500) NULL',quote_date:'DATE NULL',audit_status:"VARCHAR(20) NOT NULL DEFAULT 'pending'",audit_by:'BIGINT NULL',audit_time:'DATETIME NULL',enter_time:'DATETIME NULL',comparable_key:'VARCHAR(300) NULL',baseline_price_id:'BIGINT NULL',baseline_time:'DATETIME NULL',change_status:"VARCHAR(20) NOT NULL DEFAULT 'unavailable'"};
export async function verifyMarketSchema(connection){
 const norm=value=>String(value??'').toLowerCase().replace(/\s+/g,'').replace(/\b(tinyint|smallint|mediumint|bigint|int)\(\d+\)/g,'$1');
 const [columns]=await connection.execute("SELECT column_name AS name,column_type AS type,is_nullable AS nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='t_market_price'");
 const fields=[...Object.entries(quoteColumns),['depot_id','BIGINT NULL'],['baseline_price','DECIMAL(12,2) NULL'],['change_rate','DECIMAL(8,4) NULL']];
 for(const [name,definition]of fields){const row=columns.find(c=>(c.name??c.NAME)===name);const type=definition.split(/ NULL| NOT NULL/)[0];if(!row||norm(row.type??row.TYPE)!==norm(type)||String(row.nullable??row.NULLABLE)!==(definition.includes('NOT NULL')?'NO':'YES'))throw new Error('004结构冲突: t_market_price.'+name);}
 const [indexes]=await connection.query('SHOW INDEX FROM t_market_price');const identity=indexes.filter(row=>(row.Key_name??row.key_name)==='uk_quote_identity');if(identity.length!==1||Number(identity[0].Non_unique??identity[0].non_unique)!==0||(identity[0].Column_name??identity[0].column_name)!=='quote_fingerprint')throw new Error('004结构冲突: uk_quote_identity');
 const [alarm]=await connection.execute("SELECT column_type AS type,is_nullable AS nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='t_alarm_event' AND column_name='warehouse_id'");if(!alarm.length||norm(alarm[0].type??alarm[0].TYPE)!=='bigint'||(alarm[0].nullable??alarm[0].NULLABLE)!=='YES')throw new Error('004结构冲突: t_alarm_event.warehouse_id');
}
export async function upgradeMarket(connection,{log=console.log}={}) {
 const [present]=await connection.execute("SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('t_market_price','t_foundation_migration','t_alarm_event')");
 if(present.length!==3)return {applied:false,reason:'请先完成基础升级'};
 const version='004_market_price_audit';const [done]=await connection.execute('SELECT version,checksum FROM t_foundation_migration WHERE version=?',[version]);if(done.length){if(done[0].checksum!==createHash('sha256').update(JSON.stringify(quoteColumns)).digest('hex'))throw new Error('004迁移校验值冲突');await verifyMarketSchema(connection);return {applied:false};}
 for(const [name,definition] of Object.entries(quoteColumns)) {
  const [rows]=await connection.execute('SELECT column_name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name=?',['t_market_price',name]);
  if(!rows.length)await connection.query('ALTER TABLE t_market_price ADD COLUMN '+name+' '+definition);
 }
 await connection.query('ALTER TABLE t_market_price MODIFY depot_id BIGINT NULL, MODIFY baseline_price DECIMAL(12,2) NULL, MODIFY change_rate DECIMAL(8,4) NULL');
 const [indexes]=await connection.query('SHOW INDEX FROM t_market_price');const has=name=>indexes.some(row=>(row.Key_name??row.key_name)===name);
 if(!has('idx_quote_depot'))await connection.query('ALTER TABLE t_market_price ADD INDEX idx_quote_depot(depot_id)');
 if(has('uk_price_depot_material_time'))await connection.query('ALTER TABLE t_market_price DROP INDEX uk_price_depot_material_time');
 if(!has('uk_quote_identity'))await connection.query('ALTER TABLE t_market_price ADD UNIQUE KEY uk_quote_identity(quote_fingerprint)');
 const [alarm]=await connection.execute("SELECT column_name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='t_alarm_event' AND column_name='warehouse_id'");
 if(!alarm.length)await connection.query('ALTER TABLE t_alarm_event ADD COLUMN warehouse_id BIGINT NULL');
 await connection.query("UPDATE t_market_price SET audit_status='pending',change_status='unavailable',change_rate=NULL WHERE source_url IS NULL OR quote_date IS NULL");
 await verifyMarketSchema(connection);
 await connection.execute('INSERT INTO t_foundation_migration(version,checksum,applied_at) VALUES(?,?,NOW())',[version,createHash('sha256').update(JSON.stringify(quoteColumns)).digest('hex')]);
 log('004 报价审核与仓房告警字段升级完成');return {applied:true};
}
