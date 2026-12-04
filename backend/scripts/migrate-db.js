import {upgradeTransportFleet} from './transport-fleet-upgrade.js';
import {upgradeVehicleFleet,seedDepotVehicles} from './vehicle-fleet-upgrade.js';
import {upgradeGps} from './gps-upgrade.js';
import {upgradeRegistration} from './registration-upgrade.js';
import './load-admin-env.js';
import {upgradeMarket} from './market-upgrade.js';
import {upgradeFoundation} from './foundation-lib.js';
import {upgradeOperations} from './operations-lib.js';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { migrateDatabase,backupDatabase } from './migration-lib.js';
let connection;
try {
  const {connectionLimit,...options}=config.db;
  connection=await mysql.createConnection(options);
  const result=await migrateDatabase(connection);
  if(!result.backup)console.log('增量升级前备份:',await backupDatabase(connection,config.db.database));
  console.log('001兼容迁移完成，原九表核对一致。');
  const foundation=await upgradeFoundation(connection);
  console.log('002三点位多仓升级:',foundation.applied?'已完成':'已是最新版本','升级前备份:',foundation.backup || '本次未生成');
  const operations=await upgradeOperations(connection,{log:()=>{}});
  await upgradeMarket(connection);
  await upgradeRegistration(connection);
  await upgradeGps(connection,{backup:false});
  await upgradeVehicleFleet(connection,{backup:false});
  await upgradeTransportFleet(connection,{backup:false});
  console.log('003盘存作废与调拨取消审计字段:',operations.applied?'已完成':operations.reason);
} catch(error) {
  console.error('迁移失败:',error.code || error.message);
  console.error('未删除现有数据。MySQL DDL不支持整体回滚，部分新增表可能保留；检查结构后可重试，不要重新执行db:init。');
  process.exitCode=1;
} finally {if(connection) await connection.end();}
