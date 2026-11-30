import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { migrateDatabase } from './migration-lib.js';
let connection;
try {
  const {connectionLimit,...options}=config.db;
  connection=await mysql.createConnection(options);
  const result=await migrateDatabase(connection);
  console.log('迁移完成，原九表数据核对一致。新增版本:',result.applied.length);
} catch(error) {
  console.error('迁移失败:',error.code || error.message);
  console.error('未删除现有数据。MySQL DDL不支持整体回滚，部分新增表可能保留；检查结构后可重试，不要重新执行db:init。');
  process.exitCode=1;
} finally {if(connection) await connection.end();}
