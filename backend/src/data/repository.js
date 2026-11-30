import mysql from 'mysql2/promise';
import { config } from '../config.js';
import { demoSnapshot, demoUsers } from './demo.js';
export const tables = Object.freeze({
  depots:'t_grain_depot', materials:'t_grain_material', inventories:'t_grain_inventory',
  weather:'t_weather_data', iot:'t_iot_data', vehicles:'t_vehicle',
  locations:'t_vehicle_location', routes:'t_route'
});
function normalize(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, key.endsWith('_id') && value !== null ? String(value) : (typeof value==='string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? new Date(value.replace(' ','T')+'+08:00').toISOString() : value)]));
}
export function createRepository(mode = config.mode) {
  const pool = mode === 'mysql' ? mysql.createPool(config.db) : null;
  return {
    mode,
    pool,
    async ping() { if (pool) await pool.query('SELECT 1'); return true; },
    async getSnapshot() {
      if (!pool) return structuredClone(demoSnapshot);
      const connection = await pool.getConnection();
      try {
        await connection.query("SET time_zone = '+08:00'");
        await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        await connection.beginTransaction();
        const snapshot = {};
        for (const [key, table] of Object.entries(tables)) {
          // 表名仅来自上面的固定白名单，不接受用户输入。
          const [rows] = await connection.query('SELECT * FROM ' + table);
          snapshot[key] = rows.map(normalize);
        }
        await connection.commit();
        return snapshot;
      } catch (error) { await connection.rollback(); throw error; }
      finally { connection.release(); }
    },
    async findUser(username) {
      if (!pool) return demoUsers.find(user => user.username === username);
      const [rows] = await pool.execute('SELECT * FROM t_user WHERE username = ? LIMIT 1', [username]);
      return rows[0] && normalize(rows[0]);
    },
    async findUserById(id) {
      if (!pool) return demoUsers.find(user => user.user_id === id);
      const [rows] = await pool.execute('SELECT * FROM t_user WHERE user_id = ? LIMIT 1', [id]);
      return rows[0] && normalize(rows[0]);
    },
    async close() { if (pool) await pool.end(); }
  };
}
