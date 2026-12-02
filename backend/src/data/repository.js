import {scopedSnapshot} from '../modules/platform/scope.js';
import mysql from 'mysql2/promise';
import { config } from '../config.js';
import { demoSnapshot, demoUsers } from './demo.js';
import { toDbDateTime } from './writer.js';
export const tables = Object.freeze({
  depots:'t_grain_depot', materials:'t_grain_material', inventories:'t_grain_inventory',
  weather:'t_weather_data', iot:'t_iot_data', vehicles:'t_vehicle',
  locations:'t_vehicle_location', routes:'t_route',
  envThresholds:'t_environment_threshold', alarms:'t_alarm_event'
});
export const foundationTables={enterprises:'t_enterprise',warehouses:'t_warehouse',warehouseThresholds:'t_warehouse_environment_threshold'};
const dateColumns = new Set(['collect_time', 'update_time', 'triggered_at', 'last_seen_at', 'last_sample_time', 'recovered_at']);
function dbValue(column, value) {
  return dateColumns.has(column) && typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    ? toDbDateTime(value) : value ?? null;
}
function normalize(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, key.endsWith('_id') && value !== null ? String(value) : (typeof value==='string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? new Date(value.replace(' ','T')+'+08:00').toISOString() : value)]));
}
export function createRepository(mode = config.mode) {
  const pool = mode === 'mysql' ? mysql.createPool(config.db) : null;
  // demo 模式也要可写，因此保留一份可变副本；mysql 模式仍以数据库为准。
  const state = structuredClone(demoSnapshot);
  let sequence = 0;
  let ready=false;
  async function hasFoundation(){if(!pool)return false;if(ready)return true;const [tables]=await pool.execute('SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',['t_foundation_migration']);if(!tables.length)return false;const [rows]=await pool.execute('SELECT version FROM t_foundation_migration WHERE version=?',['002_multi_depot_warehouse']);ready=!!rows.length;return ready;}
  async function withDepot(user){if(!user||!await hasFoundation())return user;const [rows]=await pool.execute('SELECT depot_id FROM t_user_depot_access WHERE user_id=?',[user.user_id]);const [dispatch]=await pool.execute('SELECT enabled FROM t_user_dispatch_access WHERE user_id=?',[user.user_id]);return {...user,depot_id:rows.length?String(rows[0].depot_id):null,dispatch_enabled:!!dispatch[0]?.enabled};}

  function nextId(key, idKey) {
    if (pool) return String(Date.now() * 1000 + (sequence++ % 1000));
    let max = 0;
    for (const row of state[key] || []) { const n = Number(row[idKey]); if (Number.isFinite(n) && n > max) max = n; }
    return String(max + 1);
  }
  async function selectTable(key) {
    if (!pool) return structuredClone(state[key] || []);
    const [rows] = await pool.query('SELECT * FROM ' + tables[key]);
    return rows.map(normalize);
  }
  async function selectRow(key, idKey, id) {
    const rows = await selectTable(key);
    return rows.find(row => String(row[idKey]) === String(id)) || null;
  }
  async function insertRow(key, row) {
    if (!pool) {
      const copy = structuredClone(row);
      (state[key] ||= []).push(copy);
      return structuredClone(copy);
    }
    const columns = Object.keys(row);
    await pool.execute(`INSERT INTO ${tables[key]} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`,
      columns.map(column => dbValue(column, row[column])));
    return row;
  }
  async function updateRow(key, idKey, id, patch) {
    if (!pool) {
      const row = (state[key] || []).find(item => String(item[idKey]) === String(id));
      if (!row) return null;
      Object.assign(row, patch);
      return structuredClone(row);
    }
    const columns = Object.keys(patch);
    if (!columns.length) return selectRow(key, idKey, id);
    await pool.execute(`UPDATE ${tables[key]} SET ${columns.map(column=>column+'=?').join(',')} WHERE ${idKey}=?`,
      [...columns.map(column => dbValue(column, patch[column])), id]);
    return selectRow(key, idKey, id);
  }
  async function deleteRow(key, idKey, id) {
    if (!pool) {
      const index = (state[key] || []).findIndex(item => String(item[idKey]) === String(id));
      if (index < 0) return false;
      state[key].splice(index, 1);
      return true;
    }
    const [result] = await pool.execute(`DELETE FROM ${tables[key]} WHERE ${idKey}=?`, [id]);
    return result.affectedRows > 0;
  }
  return {
    mode, pool, tables, nextId, hasFoundation,
    async ping() { if (pool) await pool.query('SELECT 1'); return true; },
    async getSnapshot() {
      if (!pool) return structuredClone(state);
      const connection = await pool.getConnection();
      try {
        await connection.query("SET time_zone = '+08:00'");
        await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        await connection.beginTransaction();
        const snapshot = {};
        for (const [key, table] of Object.entries(await hasFoundation()?{...tables,...foundationTables}:tables)) {
          // 表名仅来自上面的固定白名单，不接受用户输入。
          const [rows] = await connection.query('SELECT * FROM ' + table);
          snapshot[key] = rows.map(normalize);
        }
        await connection.commit();
        return scopedSnapshot(snapshot);
      } catch (error) { await connection.rollback(); throw error; }
      finally { connection.release(); }
    },
    async findUser(username) {
      if (!pool) return demoUsers.find(user => user.username === username);
      const [rows] = await pool.execute('SELECT * FROM t_user WHERE username = ? LIMIT 1', [username]);
      return withDepot(rows[0] && normalize(rows[0]));
    },
    async findUserById(id) {
      if (!pool) return demoUsers.find(user => user.user_id === id);
      const [rows] = await pool.execute('SELECT * FROM t_user WHERE user_id = ? LIMIT 1', [id]);
      return withDepot(rows[0] && normalize(rows[0]));
    },
    selectTable, selectRow, insertRow, updateRow, deleteRow,
    async close() { if (pool) await pool.end(); }
  };
}
