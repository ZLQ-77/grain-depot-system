import {mkdir,writeFile,readFile,readdir,stat,rename,appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import mysql from 'mysql2/promise';
import {HttpError} from '../../shared/http.js';
const MAX=64*1024*1024;
const validId=id=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const schema=ddl=>ddl.replace(/AUTO_INCREMENT=\d+/gi,'').replace(/\s+/g,' ').trim();
async function describe(connection){
 const [rows]=await connection.query('SHOW FULL TABLES');
 if(rows.some(row=>Object.values(row)[1]!=='BASE TABLE'))throw new HttpError(409,'存在视图，需使用专用数据库工具备份');
 const names=rows.map(row=>Object.values(row)[0]).sort();
 const result=[];
 for(const name of names){
  if(!/^t_[a-z_]+$/.test(name))throw new HttpError(409,'数据库中存在非系统表，停止自动备份还原');
  const [[engine]]=await connection.execute('SELECT engine AS engine FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',[name]);
  if(engine.engine!=='InnoDB')throw new HttpError(409,'仅支持InnoDB事务表');
  const [ddlRows]=await connection.query('SHOW CREATE TABLE '+mysql.escapeId(name));
  const ddl=Object.values(ddlRows[0])[1];
  const [columns]=await connection.query('SHOW COLUMNS FROM '+mysql.escapeId(name));
  result.push({name,schema:schema(ddl),columns:columns.map(c=>c.Field)});
 }
 return result;
}
export function createBackupStore(repository,directory){
 const ensure=()=>mkdir(directory,{recursive:true});
 const audit=async(event,actor,extra={})=>{await ensure();await appendFile(join(directory,'operations.jsonl'),JSON.stringify({at:new Date().toISOString(),event,actor_id:actor?.user_id,actor:actor?.username,...extra})+'\n',{mode:0o600});};
 async function load(id){
  if(!validId(id))throw new HttpError(400,'备份编号无效');
  const path=join(directory,'snapshot-'+id+'.json');
  try{if((await stat(path)).size>MAX)throw new HttpError(422,'备份超过64MB限制');
   const bundle=JSON.parse(await readFile(path,'utf8'));if(bundle.format!=='grain-shield-backup-v1'||bundle.id!==id||bundle.sha256!==digest(bundle.payload))throw new HttpError(422,'备份校验失败，文件可能损坏');
   return bundle;
  }catch(e){if(e.code==='ENOENT')throw new HttpError(404,'备份不存在');if(e instanceof SyntaxError)throw new HttpError(422,'备份文件损坏');throw e;}
 }
 async function create(actor,reason='manual'){
  await ensure();const connection=await repository.pool.getConnection();
  try{
   await connection.query("SET time_zone='+08:00'");await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await connection.beginTransaction();
   const [[source]]=await connection.query('SELECT DATABASE() AS name');const tables=await describe(connection);for(const table of tables){const [rows]=await connection.query('SELECT * FROM '+mysql.escapeId(table.name));table.rows=rows;}
   await connection.commit();const id=randomUUID();const payload={database:source.name,created_at:new Date().toISOString(),reason,tables};
   const bundle={format:'grain-shield-backup-v1',id,payload,sha256:digest(payload)};
   const text=JSON.stringify(bundle);if(Buffer.byteLength(text)>MAX)throw new HttpError(422,'备份超过64MB限制，请使用数据库工具');
   const meta={backup_id:id,created_at:payload.created_at,database:payload.database,reason,sha256:bundle.sha256,bytes:Buffer.byteLength(text),table_count:tables.length,row_count:tables.reduce((n,t)=>n+t.rows.length,0)};
   const pending=join(directory,'.pending-'+id);await writeFile(pending,text,{mode:0o600});await rename(pending,join(directory,'snapshot-'+id+'.json'));
   await writeFile(join(directory,'snapshot-'+id+'.meta.json'),JSON.stringify(meta),{mode:0o600});
   await audit('backup.created',actor,{backup_id:id,reason});return meta;
  }catch(e){await connection.rollback();throw e;}finally{connection.release();}
 }
 async function restore(id,actor){
  const bundle=await load(id);const connection=await repository.pool.getConnection();let automatic;
  try{
   const current=await describe(connection),saved=bundle.payload.tables;
   if(!Array.isArray(saved)||digest(current)!==digest(saved.map(({name,schema,columns})=>({name,schema,columns}))))throw new HttpError(409,'备份结构与当前版本不一致，不能直接覆盖还原');
   const [foreignKeys]=await connection.query('SELECT table_name AS child,referenced_table_name AS parent FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND referenced_table_name IS NOT NULL');
   const todo=new Set(current.map(t=>t.name)),order=[];
   while(todo.size){const ready=[...todo].filter(name=>!foreignKeys.some(f=>f.child===name&&todo.has(f.parent)&&f.parent!==name));if(!ready.length)throw new HttpError(409,'存在循环外键，停止自动还原');for(const name of ready){todo.delete(name);order.push(name);}}
   // 确保恢复前有可用回退副本；在任何DELETE之前完成。
   automatic=await create(actor,'before_restore');
   await connection.beginTransaction();
   try{
    for(const name of [...order].reverse())await connection.query('DELETE FROM '+mysql.escapeId(name));
    for(const name of order){const table=saved.find(t=>t.name===name);
     for(const row of table.rows){if(Object.keys(row).some(key=>!table.columns.includes(key)))throw new HttpError(422,'备份包含未知字段');
      await connection.execute('INSERT INTO '+mysql.escapeId(name)+' ('+table.columns.map(c=>mysql.escapeId(c)).join(',')+') VALUES ('+table.columns.map(()=>'?').join(',')+')',table.columns.map(c=>row[c]??null));}
     const [[count]]=await connection.query('SELECT COUNT(*) AS total FROM '+mysql.escapeId(name));if(Number(count.total)!==table.rows.length)throw Error('恢复行数校验失败');
    }
    await connection.commit();
   }catch(e){await connection.rollback();throw e;}
   let audit_warning;try{await audit('backup.restored',actor,{backup_id:id,before_restore_id:automatic.backup_id});}catch{audit_warning='还原已完成，但操作日志写入失败，请检查服务器磁盘';}
   return {restored:true,backup_id:id,before_restore_id:automatic.backup_id,relogin_required:true,...(audit_warning?{audit_warning}:{})};
  }catch(e){await audit('backup.restore_failed',actor,{backup_id:id,code:e.status||e.code||'ERROR'});throw e;}finally{connection.release();}
 }
 return {create,restore,load,audit,
  async list(){await ensure();const names=(await readdir(directory)).filter(n=>/^snapshot-[a-f0-9-]+\.meta\.json$/.test(n));const items=[];for(const name of names)items.push(JSON.parse(await readFile(join(directory,name),'utf8')));return items.sort((a,b)=>b.created_at.localeCompare(a.created_at));},
  async events(){await ensure();try{return(await readFile(join(directory,'operations.jsonl'),'utf8')).trim().split('\n').filter(Boolean).slice(-100).reverse().map(JSON.parse);}catch(e){if(e.code==='ENOENT')return[];throw e;}}
 };
}
