import './load-admin-env.js';
import mysql from 'mysql2/promise';
import {config} from '../src/config.js';
import {upgradeGps} from './gps-upgrade.js';
let connection;
try{const {connectionLimit,...options}=config.db;connection=await mysql.createConnection(options);await upgradeGps(connection);}
catch(error){console.error('006升级失败：',error.code||error.message);console.error('未删除业务数据。DDL可能已部分完成，修复结构后可重试；不要重新建库。');process.exitCode=1;}
finally{await connection?.end();}
