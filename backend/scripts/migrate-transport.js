import './load-admin-env.js';
import mysql from 'mysql2/promise';import {config} from '../src/config.js';import {upgradeTransportFleet} from './transport-fleet-upgrade.js';
let db;try{const {connectionLimit,...options}=config.db;db=await mysql.createConnection(options);await upgradeTransportFleet(db);}catch(error){console.error('配载升级失败：',error.code||error.message);process.exitCode=1;}finally{await db?.end();}
