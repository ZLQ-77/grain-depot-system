import {decorateFleet} from '../modules/logistics/fleet.js';
import {scopedSnapshot,scopeContext} from '../modules/platform/scope.js';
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
// 3号：003迁移新增的外部数据与统一风险表；demo模式用state内存副本，mysql模式走真实表。
export const riskTables={prices:'t_market_price',externalSnapshots:'t_external_snapshot',risks:'t_risk_event'};
const dateColumns = new Set(['quote_date','baseline_time','audit_time','enter_time','updated_at','collect_time', 'received_at', 'update_time', 'triggered_at', 'last_seen_at', 'last_sample_time', 'recovered_at']);
function dbValue(column, value) {
  return dateColumns.has(column) && typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    ? toDbDateTime(value) : value ?? null;
}
const tableFor=key=>{const table=({...tables,...foundationTables,...riskTables})[key];if(!table)throw new Error('未知数据集合');return table;};
function normalize(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, key.endsWith('_id') && value !== null ? String(value) : (typeof value==='string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? new Date(value.replace(' ','T')+'+08:00').toISOString() : value)]));
}
export function createRepository(mode = config.mode) {
  const pool = mode === 'mysql' ? mysql.createPool(config.db) : null;
  // demo 模式也要可写，因此保留一份可变副本；mysql 模式仍以数据库为准。
  const state = structuredClone(demoSnapshot);
  // 3号：003新增表在demo快照里默认补齐空集合，保证新接口在demo模式返回空数据而不是报错。
  for (const key of ['warehouses', 'warehouseThresholds', 'enterprises', 'prices', 'externalSnapshots', 'risks'])
    if (!Array.isArray(state[key])) state[key] = [];
  // demo模式补一组三点位仓房与价格样本，便于无数据库时演示新接口（明确标注模拟来源）。
  if (mode !== 'mysql' && !state.warehouses.length) {
    state.enterprises = [{ enterprise_id: '1', enterprise_name: '示例民营粮油企业', enterprise_type: '民营粮油企业' }];
    state.warehouses = [
      { warehouse_id: '1', depot_id: '1', warehouse_code: 'LEGACY-1', warehouse_name: '武汉一号仓', total_capacity: 12000, status: '正常', update_time: state.depots[0]?.update_time },
      { warehouse_id: '2', depot_id: '1', warehouse_code: 'WH-WH-02', warehouse_name: '武汉二号仓', total_capacity: 8000, status: '正常', update_time: state.depots[0]?.update_time },
      { warehouse_id: '3', depot_id: '2', warehouse_code: 'LEGACY-2', warehouse_name: '宜昌一号仓', total_capacity: 15000, status: '正常', update_time: state.depots[1]?.update_time },
      { warehouse_id: '4', depot_id: '3', warehouse_code: 'LEGACY-3', warehouse_name: '襄阳一号仓', total_capacity: 18000, status: '正常', update_time: state.depots[2]?.update_time }
    ];
    state.warehouseThresholds = [
      { threshold_id: '1', warehouse_id: '1', temperature_min: 10, temperature_max: 25, humidity_min: 40, humidity_max: 70, updated_by: '1', update_time: state.depots[0]?.update_time },
      { threshold_id: '2', warehouse_id: '3', temperature_min: 10, temperature_max: 28, humidity_min: 40, humidity_max: 68, updated_by: '1', update_time: state.depots[1]?.update_time }
    ];
    // 价格基准时间=采集时间前一天，明确标注为演示样本（来源不是真实行情，不可冒充实时数据）。
    // 组长口径：公开市场参考价，必须带原文出处/地区/等级/价格类型，涨跌幅基于同序列上一有效报价。
    const dayBefore = iso => new Date(Date.parse(iso) - 24 * 3600 * 1000).toISOString();
    const quoteDate = iso => String(iso || '').slice(0, 10);
    const demoPrice = (id, depotId, materialId, price, base, rate, material, region, iso) => ({
      price_id: id, depot_id: depotId, material_id: materialId, price, baseline_price: base, change_rate: rate,
      grain_type: material.grain_type, grade: material.grade, price_type: '现货', unit: '元/吨', region,
      source: '演示样本（非真实行情）', source_url: 'https://example.invalid/public-quote/' + id,
      quote_date: quoteDate(iso), collect_time: iso, baseline_time: dayBefore(iso), audit_status: 'approved',
      change_status: 'computed', comparable_key: [material.grain_type, material.grade, '元/吨',
        '演示样本（非真实行情）', '现货', region].join('|')
    });
    state.prices = [
      demoPrice('1', '1', '1', 2680, 2500, 0.072, { grain_type: '小麦', grade: '一级' }, '武汉', state.depots[0]?.update_time),
      demoPrice('2', '2', '2', 3120, 3300, -0.0545, { grain_type: '稻谷', grade: '一级' }, '宜昌', state.depots[1]?.update_time)
    ];
  }
  let sequence = 0;
  let ready=false;
  async function hasFoundation(){if(!pool)return false;if(ready)return true;const [tables]=await pool.execute('SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',['t_foundation_migration']);if(!tables.length)return false;const [rows]=await pool.execute('SELECT version FROM t_foundation_migration WHERE version=?',['002_multi_depot_warehouse']);ready=!!rows.length;return ready;}
  // 003盘存/调拨审计字段是否就绪：按实际列判断，而不是只看版本号，
  // 这样手工改过表结构或只跑了一半迁移也能被发现。缺列时接口给出明确指引，避免直接抛缺列500。
  let operationsReady=false;
  async function hasOperations(){
    if(!pool)return false;
    if(operationsReady)return true;
    const [rows]=await pool.execute(
      `SELECT COUNT(*) AS total FROM information_schema.columns
        WHERE table_schema=DATABASE() AND column_name IN ('cancelled_by','cancelled_at','cancel_reason')
          AND table_name IN ('t_stocktake','t_transfer')`);
    operationsReady=Number(rows[0]?.total)===6;
    return operationsReady;
  }
  async function withDepot(user){if(!user||!await hasFoundation())return user;const [rows]=await pool.execute('SELECT depot_id FROM t_user_depot_access WHERE user_id=?',[user.user_id]);const [dispatch]=await pool.execute('SELECT enabled FROM t_user_dispatch_access WHERE user_id=?',[user.user_id]);return {...user,depot_id:rows.length?String(rows[0].depot_id):null,dispatch_enabled:!!dispatch[0]?.enabled};}

  function nextId(key, idKey) {
    if (pool) return String(Date.now() * 1000 + (sequence++ % 1000));
    let max = 0;
    for (const row of state[key] || []) { const n = Number(row[idKey]); if (Number.isFinite(n) && n > max) max = n; }
    return String(max + 1);
  }
  async function selectTable(key) {
    if (!pool) return structuredClone(state[key] || []);
    const [rows] = await pool.query('SELECT * FROM ' + tableFor(key));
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
    await pool.execute(`INSERT INTO ${tableFor(key)} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`,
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
    await pool.execute(`UPDATE ${tableFor(key)} SET ${columns.map(column=>column+'=?').join(',')} WHERE ${idKey}=?`,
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
    const [result] = await pool.execute(`DELETE FROM ${tableFor(key)} WHERE ${idKey}=?`, [id]);
    return result.affectedRows > 0;
  }
  return {
    mode, pool, tables, nextId, hasFoundation, hasOperations,
    async ping() { if (pool) await pool.query('SELECT 1'); return true; },
    async getSnapshot() {
      if (!pool) return structuredClone(state);
      const connection = await pool.getConnection();
      try {
        await connection.query("SET time_zone = '+08:00'");
        await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        await connection.beginTransaction();
        const snapshot = {};
        const available = await hasFoundation() ? { ...tables, ...foundationTables, ...riskTables } : tables;
        const [present]=await connection.execute('SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE()');
        const existing=new Set(present.map(row=>String(row.table_name??row.TABLE_NAME)));
        for (const [key, table] of Object.entries(available)) {
          if(!existing.has(table)){snapshot[key]=[];continue;}
          // 表名仅来自上面的固定白名单，不接受用户输入。
          const [rows] = await connection.query('SELECT * FROM ' + table);
          snapshot[key] = rows.map(normalize);
        }
        if(existing.has('t_vehicle_depot')){
          const [homes]=await connection.query('SELECT * FROM t_vehicle_depot');
          const [tasks]=existing.has('t_transport_task')?await connection.query('SELECT task_id,active_vehicle_id,source_depot_id,target_depot_id FROM t_transport_task WHERE active_vehicle_id IS NOT NULL'):[[]];
          snapshot.vehicles=decorateFleet(snapshot.vehicles||[],homes,snapshot.depots||[],tasks);
        }
        await connection.commit();
        const tracking=scopeContext.getStore();
        if(tracking?.restrictTracking&&snapshot.locations){
          const byTask=new Set();
          if(existing.has('t_transport_task')&&tracking.trackingDepotId){
            const [tasks]=await connection.execute('SELECT task_id FROM t_transport_task WHERE source_depot_id=? OR target_depot_id=?',[tracking.trackingDepotId,tracking.trackingDepotId]);
            for(const task of tasks)byTask.add(String(task.task_id));
          }
          snapshot.locations=snapshot.locations.filter(row=>row.task_id==null||byTask.has(String(row.task_id)));
        }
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
