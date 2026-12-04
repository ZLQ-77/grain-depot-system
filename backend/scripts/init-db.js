import {upgradeTransportFleet} from './transport-fleet-upgrade.js';
import {upgradeVehicleFleet,seedDepotVehicles} from './vehicle-fleet-upgrade.js';
import {upgradeGps} from './gps-upgrade.js';
import {upgradeRegistration} from './registration-upgrade.js';
import './load-admin-env.js';
import {upgradeMarket} from './market-upgrade.js';
import {upgradeFoundation} from './foundation-lib.js';
import {upgradeOperations} from './operations-lib.js';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { migrateDatabase } from './migration-lib.js';
import { config } from '../src/config.js';
import { hashPassword } from '../src/shared/password.js';
let connection;
try {
  const password = process.env.SEED_PASSWORD || '';
  if (password.length < 8) throw new Error('请先在本地 .env 中设置至少8位 SEED_PASSWORD');
  const { database, connectionLimit, ...options } = config.db;
  connection = await mysql.createConnection({ ...options, multipleStatements:true });
  await connection.query('CREATE DATABASE IF NOT EXISTS `' + database + '` CHARACTER SET utf8mb4');
  await connection.changeUser({ database });
  const [existing] = await connection.execute('SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = ?', [database]);
  if (Number(existing[0].total) > 0) throw new Error('数据库已有表，初始化已停止以保护现有数据。请使用新的专用数据库名，或由负责人手动迁移。');
  await connection.query(await readFile(new URL('../../database/schema.sql', import.meta.url),'utf8'));
  await connection.beginTransaction();
  try {
    await connection.query(await readFile(new URL('../../database/seed.sql', import.meta.url),'utf8'));
    for (const [username,realName,role] of [['admin','系统管理员','系统管理员'],['keeper','粮库管理员','粮库管理员'],['dispatcher','调度员','调度员']])
      await connection.execute('INSERT INTO t_user (username,password,real_name,role,status,create_time) VALUES (?,?,?,?,?,NOW())',
        [username,hashPassword(password),realName,role,'正常']);
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
  await migrateDatabase(connection,{backup:false});
  await upgradeFoundation(connection,{backup:false});
  await upgradeOperations(connection,{log:()=>{}});
  await upgradeMarket(connection);
  await upgradeRegistration(connection);
  await upgradeGps(connection,{backup:false});
  await upgradeVehicleFleet(connection,{backup:false});
  await upgradeTransportFleet(connection,{backup:false});
  await seedDepotVehicles(connection);
  console.log('初始化完成：企业、三点位、多仓房及扩展业务表，admin/keeper/dispatcher 密码取自本地 SEED_PASSWORD。');
} catch (error) {
  console.error('初始化失败：',error.code || error.message);
  console.error('若建表阶段失败，可能留有部分空表；请检查后使用新数据库名重试，不要盲目重复初始化。');
  process.exitCode=1;
} finally { if (connection) await connection.end(); }
