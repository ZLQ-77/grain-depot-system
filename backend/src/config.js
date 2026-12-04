import {readGpsConfig} from './modules/gps/config.js';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });
export const config = {
  mode: process.env.DATA_MODE || 'demo',
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3000),
  origins: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map(s => s.trim()),
  db: { host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'grain_shield', charset: 'utf8mb4', timezone: '+08:00',
    dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, decimalNumbers: true,
    connectionLimit: 5, connectTimeout: 5000 }
};
// 共享全部粮库开关：开启后粮库管理员不再被限制在单个粮库，可查看并操作全部粮库。
// 团队共享模式只放开查询，仓管写入继续按所属粮库限制。
config.allDepotsVisible = process.env.ALL_DEPOTS_VISIBLE === 'true';
if (!['demo', 'mysql'].includes(config.mode)) throw new Error('DATA_MODE 仅允许 demo 或 mysql');
if (!/^[a-zA-Z0-9_]+$/.test(config.db.database)) throw new Error('DB_NAME 仅允许字母数字下划线');

config.gps = readGpsConfig();
