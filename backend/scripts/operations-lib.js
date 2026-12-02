// 003：盘存作废与调拨取消的审计字段。
// 001/002 已执行的文件不得改写，本步骤单独升级，并记录到 t_foundation_migration。
import { createHash } from 'node:crypto';

export const OPERATIONS_VERSION = '003_stocktake_transfer_ops';

const CHANGES = [
  ['t_stocktake', 'cancelled_by', 'BIGINT NULL'],
  ['t_stocktake', 'cancelled_at', 'DATETIME NULL'],
  ['t_stocktake', 'cancel_reason', 'VARCHAR(200) NULL'],
  ['t_transfer', 'cancelled_by', 'BIGINT NULL'],
  ['t_transfer', 'cancelled_at', 'DATETIME NULL'],
  ['t_transfer', 'cancel_reason', 'VARCHAR(200) NULL']
];
const FOREIGN_KEYS = [
  ['t_stocktake', 'fk_stocktake_canceller', 'FOREIGN KEY(cancelled_by) REFERENCES t_user(user_id)'],
  ['t_transfer', 'fk_transfer_canceller', 'FOREIGN KEY(cancelled_by) REFERENCES t_user(user_id)']
];

// MySQL 8.0 的 information_schema 列名是大写，5.5/5.7 是小写；本步骤只按表名/列名等值查询，不读取元数据列值。

export async function upgradeOperations(connection, { log = console.log } = {}) {
  const [[current]] = await connection.query('SELECT DATABASE() AS db');
  const database = current.db;
  if (!database) throw new Error('未选择数据库');
  // 002 未执行时没有盘存/调拨表，旧库只跑001，跳过本步骤。
  const [tables] = await connection.execute(
    'SELECT table_name FROM information_schema.tables WHERE table_schema=? AND table_name IN (?,?,?)',
    [database, 't_stocktake', 't_transfer', 't_foundation_migration']);
  if (tables.length < 3) return { applied: false, reason: '002 未执行，跳过003' };

  const [done] = await connection.execute(
    'SELECT version FROM t_foundation_migration WHERE version=?', [OPERATIONS_VERSION]);
  if (done.length) return { applied: false, reason: '已是最新版本' };

  for (const [table, column, definition] of CHANGES) {
    const [columns] = await connection.execute(
      'SELECT column_name FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?',
      [database, table, column]);
    if (!columns.length) await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
  for (const [table, name, clause] of FOREIGN_KEYS) {
    const [keys] = await connection.execute(
      'SELECT constraint_name FROM information_schema.table_constraints WHERE table_schema=? AND table_name=? AND constraint_name=?',
      [database, table, name]);
    if (!keys.length) await connection.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${name}\` ${clause}`);
  }
  const checksum = createHash('sha256')
    .update(JSON.stringify([CHANGES, FOREIGN_KEYS])).digest('hex');
  await connection.execute(
    'INSERT INTO t_foundation_migration(version,checksum,applied_at) VALUES(?,?,NOW())',
    [OPERATIONS_VERSION, checksum]);
  log('003盘存作废与调拨取消审计字段: 已完成');
  return { applied: true };
}
