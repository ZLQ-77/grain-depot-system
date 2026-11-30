import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
let connection;
try {
  connection = await mysql.createConnection(config.db);
  const [[row]] = await connection.query('SELECT VERSION() AS version, DATABASE() AS db');
  const [tables] = await connection.query('SHOW TABLES');
  console.log('MySQL连接成功',row,'表数量:',tables.length);
} catch(error) { console.error('MySQL检查失败:',error.code || error.message); process.exitCode=1; }
finally { if(connection) await connection.end(); }
