import {quoteColumns} from './market-upgrade.js';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
const migrationDir = new URL('../../database/migrations/',import.meta.url);
export const originalTables = ['t_grain_depot','t_grain_material','t_grain_inventory','t_weather_data','t_iot_data','t_vehicle','t_vehicle_location','t_route','t_user'];
const identifier = value => mysql.escapeId(value);
// MySQL 5.5/5.7/MariaDB 的整数类型带显示宽度（tinyint(4)/smallint(6)/int(11)/bigint(20)），
// MySQL 8.0.19 起已取消显示宽度，同一列在两版会返回不同字符串。
// 显示宽度不影响取值范围，比对前必须归一化；但 unsigned/zerofill 的有无，
// 以及 decimal/varchar/enum 的精度与取值定义属于真实结构差异，必须原样保留。
// 因此这里只剥掉整数类型后面的“显示宽度”，不做通配删除。
export const normalizedType = value => String(value ?? '')
  .toLowerCase()
  .replace(/\s+/g, '')
  .replace(/\b(tinyint|smallint|mediumint|bigint|int)\(\d+\)/g, '$1');
// MySQL/驱动可能以不同大小写返回元数据字段名；只对元数据读取做兼容。
// 保留此修复，不能改回pick(row,'column_name')等直接读取。
function pick(row,name) {
  if (!row || typeof row!=='object') return undefined;
  if (Object.hasOwn(row,name)) return row[name];
  const key=Object.keys(row).find(key=>key.toLowerCase()===name.toLowerCase());
  return key===undefined ? undefined : row[key];
}
export async function fingerprint(connection, names = originalTables) {
  const result = {};
  for (const table of names) {
    const [rows] = await connection.query('SELECT * FROM '+identifier(table));
    const canonical = rows.map(row => JSON.stringify(row)).sort().join('\n');
    result[table] = { count:rows.length, sha256:createHash('sha256').update(canonical).digest('hex') };
  }
  return result;
}
export async function backupDatabase(connection, database) {
  const [tables] = await connection.query('SHOW FULL TABLES');
  if (tables.some(row => Object.values(row)[1] !== 'BASE TABLE'))
    throw new Error('备份工具仅支持本课程基础表；发现视图，请先使用mysqldump备份');
  const [[objects]] = await connection.execute(
    'SELECT (SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema=?) + (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema=?) AS total',
    [database,database]);
  if (Number(objects.total)) throw new Error('发现触发器或存储程序，请先使用mysqldump备份，迁移尚未开始');
  const names = tables.map(row => Object.values(row)[0]);
  // 使用读锁保证结构与数据来自同一个静止时点；写请求会短暂等待。
  await connection.query('LOCK TABLES '+names.map(name => identifier(name)+' READ').join(','));
  let sql = "-- Grain Shield backup. Restore into a NEW EMPTY database, not the existing database.\nSET NAMES utf8mb4;\nSET time_zone = '+08:00';\nSET FOREIGN_KEY_CHECKS=0;\n";
  try {
    for (const table of names) {
      const [[create]] = await connection.query('SHOW CREATE TABLE '+identifier(table));
      sql += pick(create,'Create Table')+';\n';
      const [rows,fields] = await connection.query('SELECT * FROM '+identifier(table));
      for (const row of rows) {
        sql += 'INSERT INTO '+identifier(table)+' ('+fields.map(f => identifier(f.name)).join(',')+') VALUES ('+
          fields.map(f => mysql.escape(row[f.name])).join(',')+');\n';
      }
    }
  } finally { await connection.query('UNLOCK TABLES'); }
  sql += 'SET FOREIGN_KEY_CHECKS=1;\n';
  const directory = new URL('../../.local-backups/',import.meta.url);
  await mkdir(directory,{recursive:true});
  const name=database+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+Math.random().toString(16).slice(2)+'.sql';
  const path=fileURLToPath(new URL(name,directory));
  await writeFile(path,sql,{encoding:'utf8',mode:0o600,flag:'wx'});
  return path;
}
export async function verifyStructure(connection, database, tables) {
  for (const expected of tables) {
    const [columns] = await connection.execute(
      'SELECT column_name,column_type,is_nullable FROM information_schema.columns WHERE table_schema=? AND table_name=? ORDER BY ordinal_position',
      [database,expected.name]);
    const quoteUpgrade=expected.name==='t_market_price'&&columns.some(c=>pick(c,'column_name')==='quote_date');
    const extras=quoteUpgrade?Object.entries(quoteColumns).filter(([name])=>columns.some(c=>pick(c,'column_name')===name)).map(([name,definition])=>({name,type:definition.split(/ NULL| NOT NULL/)[0],nullable:!definition.includes('NOT NULL')})):[];
    const required=expected.columns.map(c=>quoteUpgrade&&['depot_id','baseline_price','change_rate'].includes(c.name)?{...c,nullable:true}:c).concat(extras,expected.name==='t_alarm_event'&&columns.some(c=>pick(c,'column_name')==='warehouse_id')?[{name:'warehouse_id',type:'bigint',nullable:true}]:[]);
    if (columns.length !== required.length) throw new Error('迁移结构冲突，列数量不符: '+expected.name);
    for (const column of required) {
      const actual = columns.find(row => pick(row,'column_name')===column.name);
      if (!actual || normalizedType(pick(actual,'column_type'))!==normalizedType(column.type) || String(pick(actual,'is_nullable')).toUpperCase()!==(column.nullable?'YES':'NO'))
        throw new Error('迁移结构冲突: '+expected.name+'.'+column.name);
    }
    const [indexes] = await connection.query('SHOW INDEX FROM '+identifier(expected.name));
    for (const originalIndex of expected.indexes) {
      const index=quoteUpgrade&&originalIndex.name==='uk_price_depot_material_time'?{name:'uk_quote_identity',unique:true,columns:['quote_fingerprint']}:originalIndex;
      const rows=indexes.filter(row=>pick(row,'Key_name')===index.name).sort((a,b)=>Number(pick(a,'Seq_in_index'))-Number(pick(b,'Seq_in_index')));
      if (!rows.length || rows.some(row=>(Number(pick(row,'Non_unique'))!==0)===index.unique) ||
        rows.map(row=>pick(row,'Column_name')).join(',')!==index.columns.join(','))
        throw new Error('迁移索引冲突: '+expected.name+'.'+index.name);
    }
    const [fks] = await connection.execute(
      'SELECT constraint_name,column_name,referenced_table_name,referenced_column_name FROM information_schema.key_column_usage WHERE table_schema=? AND table_name=? AND referenced_table_name IS NOT NULL',
      [database,expected.name]);
    for (const fk of expected.fks)
      if (!fks.some(row=>pick(row,'constraint_name')===fk.name && pick(row,'column_name')===fk.column && pick(row,'referenced_table_name')===fk.table && pick(row,'referenced_column_name')===fk.referenced))
        throw new Error('迁移外键冲突: '+expected.name+'.'+fk.name);
    const [[table]] = await connection.execute('SELECT engine FROM information_schema.tables WHERE table_schema=? AND table_name=?',[database,expected.name]);
    if (pick(table,'engine')!=='InnoDB') throw new Error('迁移表必须使用InnoDB: '+expected.name);
  }
}
export async function migrateDatabase(connection, { backup=true, log=console.log } = {}) {
  const [[current]] = await connection.query('SELECT DATABASE() AS db');
  const database=current.db;
  if (!database) throw new Error('未选择数据库');
  const lockName=('grain-migrate:'+database).slice(0,64);
  const [[lock]] = await connection.execute('SELECT GET_LOCK(?,10) AS acquired',[lockName]);
  if (Number(lock.acquired)!==1) throw new Error('其他进程正在迁移，请稍后重试');
  try {
    await connection.query("SET time_zone = '+08:00'");
    const before = await fingerprint(connection);
    const plan=JSON.parse(await readFile(new URL('manifest.json',migrationDir),'utf8'));
    const [tables]=await connection.execute('SELECT table_name FROM information_schema.tables WHERE table_schema=? AND table_name=?',[database,'t_schema_migration']);
    let applied=[];
    if (tables.length) [applied]=await connection.query('SELECT version,checksum FROM t_schema_migration');
    for (const record of applied) if (!plan.some(item=>item.version===record.version)) throw new Error('数据库包含当前代码不认识的迁移版本，请先更新代码: '+record.version);
    const pending=[];
    for (const migration of plan) {
      const sql=await readFile(new URL(migration.file,migrationDir),'utf8');
      const checksum=createHash('sha256').update(sql).digest('hex');
      const existing=applied.find(row=>row.version===migration.version);
      if (existing && existing.checksum!==checksum) throw new Error('已执行迁移内容被改动，禁止继续: '+migration.version);
      if (existing) await verifyStructure(connection,database,migration.tables);
      else pending.push({...migration,sql,checksum});
    }
    if (!pending.length) { log('数据库已是最新版本，无需重复执行。'); return {applied:[],backup:null,before,after:before}; }
    const backupPath=backup ? await backupDatabase(connection,database) : null;
    if (backupPath) log('迁移前备份: '+backupPath);
    await connection.query(`CREATE TABLE IF NOT EXISTS t_schema_migration (
      version VARCHAR(64) NOT NULL PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at DATETIME NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    for (const migration of pending) {
      // 迁移文件仅包含CREATE TABLE；MySQL5.5 DDL会隐式提交，失败后不能假称事务回滚。
      const statements=migration.sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
      for (const statement of statements) await connection.query(statement);
      await verifyStructure(connection,database,migration.tables);
      await connection.execute('INSERT INTO t_schema_migration(version,checksum,applied_at) VALUES(?,?,NOW())',[migration.version,migration.checksum]);
      log('已应用迁移: '+migration.version);
    }
    const after=await fingerprint(connection);
    if (JSON.stringify(before)!==JSON.stringify(after))
      throw new Error('检测到原表数据发生变化（包括并发业务写入）；请核对备份与业务操作，迁移未执行原表UPDATE/DELETE');
    return {applied:pending.map(m=>m.version),backup:backupPath,before,after};
  } finally { await connection.execute('SELECT RELEASE_LOCK(?)',[lockName]); }
}
