import './load-admin-env.js';
import mysql from 'mysql2/promise';
import {config} from '../src/config.js';
import {createRepository} from '../src/data/repository.js';
import {backupDatabase} from './migration-lib.js';
import {saveWarehouseThreshold} from '../src/modules/warehouse-monitoring/writer.js';
if(!process.argv.includes('--apply-project-defaults'))throw new Error('必须显式指定 --apply-project-defaults；只补齐未配置仓房，参数为项目演示口径');
const {connectionLimit,...options}=config.db;const db=await mysql.createConnection(options);const repo=createRepository('mysql');
try{
 const [users]=await db.execute("SELECT user_id FROM t_user WHERE role='系统管理员' AND status='正常' ORDER BY user_id LIMIT 1");if(!users.length)throw new Error('没有正常管理员');
 const [rows]=await db.query("SELECT w.warehouse_id FROM t_warehouse w LEFT JOIN t_warehouse_environment_threshold t ON t.warehouse_id=w.warehouse_id WHERE w.status='正常' AND t.warehouse_id IS NULL");
 if(rows.length){console.log('配置前备份:',await backupDatabase(db,config.db.database));for(const row of rows)await saveWarehouseThreshold(repo,String(row.warehouse_id),{temperature_min:0,temperature_max:30,humidity_min:0,humidity_max:70},{user_id:String(users[0].user_id)});}
 console.log('已补齐',rows.length,'个仓房阈值：0～30℃，0～70%RH；项目演示参数，非粮食品种保管标准。未覆盖已有配置。');
}finally{await repo.close();await db.end();}
