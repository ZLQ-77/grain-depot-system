import './load-admin-env.js';
import mysql from 'mysql2/promise';
import {config} from '../src/config.js';
import {upgradeVehicleFleet,seedDepotVehicles} from './vehicle-fleet-upgrade.js';
import {backupDatabase} from './migration-lib.js';
let connection;
try{const {connectionLimit,...options}=config.db;connection=await mysql.createConnection(options);const result=await upgradeVehicleFleet(connection);if(!result.backup)console.log('车辆配置前备份：'+await backupDatabase(connection,config.db.database));await seedDepotVehicles(connection);}
catch(error){console.error('车辆配置失败：',error.code||error.message);process.exitCode=1;}finally{await connection?.end();}
