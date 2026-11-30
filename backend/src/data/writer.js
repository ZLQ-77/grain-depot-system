// 2号写通道：事务、北京时间互转、行规范化。只读demo模式不允许写入。
import { HttpError } from '../shared/http.js';

const BEIJING_OFFSET = 8 * 3600 * 1000;

// 最终口径：demo模式写入返回503并提示切换MySQL；MySQL模式下尚未实现的接口才返回501。
export function requireMysql(repository) {
  if (repository.mode !== 'mysql' || !repository.pool)
    throw new HttpError(503, '当前为只读演示模式，写操作需切换 DATA_MODE=mysql 并连接数据库');
}

export async function withTransaction(repository, handler) {
  requireMysql(repository);
  const connection = await repository.pool.getConnection();
  try {
    await connection.query("SET time_zone = '+08:00'");
    // 必须READ COMMITTED：默认REPEATABLE READ下，汇总查询读的是事务开始时的旧快照，
    // 即使已锁住粮库行也会漏掉并发事务刚提交的库存，导致两笔入库同时通过总容量校验。
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await connection.beginTransaction();
    const result = await handler(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

// 带时区的ISO8601转为数据库DATETIME（北京时间），不依赖服务器本地时区。
export function toDbDateTime(value) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new HttpError(400, '时间格式不正确');
  return new Date(time + BEIJING_OFFSET).toISOString().slice(0, 19).replace('T', ' ');
}

// 数据库DATETIME按北京时间解析为带时区ISO8601，与现有接口输出保持一致。
export function toIso(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value);
  if (/(?:Z|[+-]\d{2}:\d{2})$/.test(text)) return new Date(text).toISOString();
  return new Date(text.replace(' ', 'T') + '+08:00').toISOString();
}

export function normalizeRow(row) {
  if (!row) return row;
  const result = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.endsWith('_id') && value !== null) result[key] = String(value);
    else if (/(time|_at)$/.test(key)) result[key] = toIso(value);
    else result[key] = value;
  }
  return result;
}

export const normalizeRows = rows => rows.map(normalizeRow);

// 数量统一按两位小数进入DECIMAL列，避免浮点误差和隐式截断。
export function quantity(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new HttpError(400, '数量格式不正确');
  return number.toFixed(2);
}

export const isDuplicate = (error, key) =>
  error?.code === 'ER_DUP_ENTRY' && (!key || String(error.message).includes(key));
export const isForeignKey = error => error?.code === 'ER_ROW_IS_REFERENCED_2';
