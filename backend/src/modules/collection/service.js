// 3号：采集写入统一入口。
// 高优先级整改：
// 1) mysql 模式把「采集记录 + 温度告警 + 湿度告警」放进同一事务，任一步失败全部回滚；
// 2) 告警统一走共用入口 syncAlarm（不再由采集模块自行逐条写告警表）；
// 3) 批量采集采用"整批回滚"语义，SUCCESS 才落库，避免部分成功造成数据不一致。
// demo 模式在内存 state 上按同样顺序写入（内存操作本身同步、不可部分失败）。
import { withTransaction, toDbDateTime } from '../../data/writer.js';
import { syncAlarm, isFutureSample, isStaleSample } from '../alarms/service.js';
import { evaluateSample } from '../monitoring/service.js';
import { HttpError } from '../../shared/http.js';
import { parseTime } from '../gis/service.js';

// 采集入口的时间防御：拒绝超出设备时钟误差的未来时间（异常时间不能参与当前状态计算）。
export function validateCollectTime(value, now = Date.now(), label = '采集时间') {
  const time = parseTime(value);
  if (!Number.isFinite(time)) throw new HttpError(400, label + '格式不正确');
  if (isFutureSample(time, now)) throw new HttpError(400, label + '超出允许的设备时钟误差（未来时间）');
  return time;
}

function readThresholdDemo(snapshot, depotId) {
  return (snapshot.envThresholds || []).find(row => String(row.depot_id) === String(depotId)) || null;
}

async function readThresholdMySql(connection, depotId) {
  const [rows] = await connection.execute('SELECT * FROM t_environment_threshold WHERE depot_id=?', [depotId]);
  return rows?.[0] || null;
}

// 在调用方事务连接内：写采集 + 两条告警。不自行 commit/rollback。
async function writeOneMySql(connection, record, threshold) {
  const collectTime = toDbDateTime(record.collect_time);
  const applied = [];
  const [result] = await connection.execute(
    'INSERT INTO t_iot_data (depot_id,device_code,temperature,humidity,collect_time,data_status) VALUES (?,?,?,?,?,?)',
    [record.depot_id, record.device_code, record.temperature ?? null, record.humidity ?? null, collectTime, record.data_status || '正常']);
  const iotId = String(result.insertId);
  for (const kind of ['temperature', 'humidity']) {
    const value = record[kind];
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) continue;
    applied.push(await syncAlarm(connection, {
      kind, depot_id: String(record.depot_id), source_iot_id: iotId,
      value: String(Number(value)),
      lower_limit: threshold ? String(Number(threshold[kind + '_min'])) : null,
      upper_limit: threshold ? String(Number(threshold[kind + '_max'])) : null,
      sample_time: collectTime
    }));
  }
  return { ...record, iot_id: iotId, alarms: applied };
}

async function writeOneDemo(repository, record, snapshot, now) {
  const inserted = await repository.insertRow('iot', record);
  await evaluateSample(repository, record, now);
  return inserted;
}

// 单条采集：采集记录与告警同一事务（mysql），失败全部回滚。
export async function recordIotSample(repository, record, { now = Date.now(), snapshot = null } = {}) {
  validateCollectTime(record.collect_time, now);
  if (repository.mode !== 'mysql') {
    const snap = snapshot || await repository.getSnapshot();
    return writeOneDemo(repository, record, snap, now);
  }
  return withTransaction(repository, async connection => {
    const threshold = await readThresholdMySql(connection, record.depot_id);
    return writeOneMySql(connection, record, threshold);
  });
}

// 保存阈值 + 用最新有效样本重算告警，放在同一个事务（组长第4条口径）。
// MySQL：阈值 upsert 与两条 syncAlarm 共用 connection，任一失败整批回滚。
// demo：内存 state 顺序写入（本身不可部分失败），行为保持一致。
export async function saveThresholdAndReevaluate(repository, record, { existing = false, now = Date.now() } = {}) {
  validateThreshold(record);
  if (repository.mode !== 'mysql') {
    const snapshot = await repository.getSnapshot();
    const found = (snapshot.envThresholds || []).find(row => String(row.depot_id) === String(record.depot_id));
    if (found) await repository.updateRow('envThresholds', 'threshold_id', found.threshold_id, record);
    else await repository.insertRow('envThresholds', record);
    // demo 无真实事务：用内存副本顺序重算，保持与 mysql 相同的对外效果。
    await reevaluateLatestSample(repository, record.depot_id, { now, snapshot });
    return record;
  }
  return withTransaction(repository, async connection => {
    const updateTime = toDbDateTime(record.update_time);
    if (existing) {
      await connection.execute(
        `UPDATE t_environment_threshold
            SET temperature_min=?,temperature_max=?,humidity_min=?,humidity_max=?,updated_by=?,update_time=?
          WHERE threshold_id=?`,
        [record.temperature_min, record.temperature_max, record.humidity_min, record.humidity_max,
          record.updated_by, updateTime, record.threshold_id]);
    } else {
      await connection.execute(
        `INSERT INTO t_environment_threshold
          (threshold_id,depot_id,temperature_min,temperature_max,humidity_min,humidity_max,updated_by,update_time)
         VALUES (?,?,?,?,?,?,?,?)`,
        [record.threshold_id, record.depot_id, record.temperature_min, record.temperature_max,
          record.humidity_min, record.humidity_max, record.updated_by, updateTime]);
    }
    // 仅用最新有效且未过期的样本重算；没有合格样本则跳过（页面显示"待有效采样"）。
    const [iotRows] = await connection.execute(
      'SELECT * FROM t_iot_data WHERE depot_id=? ORDER BY collect_time DESC, iot_id DESC LIMIT 1', [record.depot_id]);
    const latest = iotRows?.[0];
    const latestMs = latest ? parseTime(toDbDateTime(latest.collect_time)) : NaN;
    if (latest && Number.isFinite(latestMs) && !isFutureSample(latestMs, now) && !isStaleSample(latestMs, now)) {
      for (const kind of ['temperature', 'humidity']) {
        const value = latest[kind];
        if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) continue;
        await syncAlarm(connection, {
          kind, depot_id: String(record.depot_id), source_iot_id: String(latest.iot_id),
          value: String(Number(value)),
          lower_limit: String(Number(record[kind + '_min'])),
          upper_limit: String(Number(record[kind + '_max'])),
          sample_time: toDbDateTime(latest.collect_time)
        });
      }
    }
    return record;
  });
}

function validateThreshold(record) {
  for (const key of ['temperature_min', 'temperature_max', 'humidity_min', 'humidity_max']) {
    if (!Number.isFinite(Number(record[key]))) throw new HttpError(400, key + ' 必须是数字');
  }
  if (Number(record.temperature_min) > Number(record.temperature_max)) throw new HttpError(400, '温度下限不能大于上限');
  if (Number(record.humidity_min) > Number(record.humidity_max)) throw new HttpError(400, '湿度下限不能大于上限');
}

// 阈值修改后的重新评估：用该粮库最新有效样本重算告警，使监测状态与活跃告警保持一致。
// 规则：持续越界只更新最新值、保留原告警的触发阈值快照；阈值放宽后由最新样本恢复告警。
export async function reevaluateLatestSample(repository, depotId, { now = Date.now(), snapshot = null } = {}) {
  if (repository.mode !== 'mysql') {
    const snap = snapshot || await repository.getSnapshot();
    const latest = (snap.iot || [])
      .filter(row => String(row.depot_id) === String(depotId) && row.data_status !== '关联异常')
      .filter(row => Number.isFinite(parseTime(row.collect_time)) &&
        !isFutureSample(parseTime(row.collect_time), now) && !isStaleSample(parseTime(row.collect_time), now))
      .sort((a, b) => parseTime(b.collect_time) - parseTime(a.collect_time) ||
        (Number(b.iot_id) - Number(a.iot_id)))[0];
    if (!latest) return { reevaluated: false };
    await evaluateSample(repository, latest, now);
    return { reevaluated: true, sample_time: latest.collect_time };
  }
  return withTransaction(repository, async connection => {
    const [iotRows] = await connection.execute(
      'SELECT * FROM t_iot_data WHERE depot_id=? ORDER BY collect_time DESC, iot_id DESC LIMIT 1', [depotId]);
    const latest = iotRows?.[0];
    const latestMs = latest ? parseTime(toDbDateTime(latest.collect_time)) : NaN;
    if (!latest || !Number.isFinite(latestMs) ||
      isFutureSample(latestMs, now) || isStaleSample(latestMs, now)) return { reevaluated: false };
    const [thresholdRows] = await connection.execute('SELECT * FROM t_environment_threshold WHERE depot_id=?', [depotId]);
    const threshold = thresholdRows?.[0] || null;
    if (!threshold) return { reevaluated: false };
    const collectTime = toDbDateTime(latest.collect_time);
    for (const kind of ['temperature', 'humidity']) {
      const value = latest[kind];
      if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) continue;
      await syncAlarm(connection, {
        kind, depot_id: String(depotId), source_iot_id: String(latest.iot_id),
        value: String(Number(value)),
        lower_limit: String(Number(threshold[kind + '_min'])),
        upper_limit: String(Number(threshold[kind + '_max'])),
        sample_time: collectTime
      });
    }
    return { reevaluated: true, sample_time: collectTime };
  });
}

// 批量采集：整批一个事务，任一条失败整批回滚（返回 rollback:'all' 便于前端展示）。
export async function recordIotBatch(repository, records, { now = Date.now(), snapshot = null } = {}) {
  for (const record of records) validateCollectTime(record.collect_time, now);
  if (repository.mode !== 'mysql') {
    const snap = snapshot || await repository.getSnapshot();
    const created = [];
    for (const record of records) created.push(await writeOneDemo(repository, record, snap, now));
    return { count: created.length, items: created, rollback: 'all' };
  }
  return withTransaction(repository, async connection => {
    const created = [];
    for (const record of records) {
      const threshold = await readThresholdMySql(connection, record.depot_id);
      created.push(await writeOneMySql(connection, record, threshold));
    }
    return { count: created.length, items: created, rollback: 'all' };
  });
}
