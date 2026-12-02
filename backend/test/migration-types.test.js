// 迁移结构比对在不同MySQL版本下的兼容性测试。
// MySQL 5.5/5.7/MariaDB 返回带显示宽度的整数类型（tinyint(4)/int(11)/bigint(20)），
// MySQL 8.0.19 起返回不带宽度的同类型；两版必须判为同一结构。
// 但 unsigned、decimal精度、varchar长度、enum取值是真实结构差异，必须仍然判为不同。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizedType, verifyStructure } from '../scripts/migration-lib.js';

test('整数类型显示宽度在5.5与8.0之间归一化一致', () => {
  const pairs = [
    ['tinyint(4)', 'tinyint'],
    ['smallint(6)', 'smallint'],
    ['mediumint(9)', 'mediumint'],
    ['int(11)', 'int'],
    ['bigint(20)', 'bigint'],
    ['TINYINT(4)', 'TINYINT'],
    ['bigint(20) unsigned', 'bigint unsigned'],
    ['tinyint(3) unsigned', 'tinyint unsigned']
  ];
  for (const [oldVersion, newVersion] of pairs)
    assert.equal(normalizedType(oldVersion), normalizedType(newVersion),
      `${oldVersion} 与 ${newVersion} 应视为同一类型`);
});

test('归一化不得抹掉unsigned、精度、长度与枚举取值等真实差异', () => {
  const mustDiffer = [
    ['int unsigned', 'int'],
    ['tinyint unsigned', 'tinyint'],
    ['decimal(12,2)', 'decimal(12,4)'],
    ['decimal(12,2)', 'decimal(10,2)'],
    ['varchar(20)', 'varchar(30)'],
    ["enum('in','out')", "enum('in','out','adjust')"],
    ['bigint', 'int']
  ];
  for (const [left, right] of mustDiffer)
    assert.notEqual(normalizedType(left), normalizedType(right),
      `${left} 与 ${right} 是不同结构，不能被归一化抹平`);
});

test('decimal与varchar的精度长度原样保留', () => {
  assert.equal(normalizedType('decimal(12,2)'), 'decimal(12,2)');
  assert.equal(normalizedType('varchar(20)'), 'varchar(20)');
  assert.equal(normalizedType('longtext'), 'longtext');
  assert.equal(normalizedType('datetime'), 'datetime');
});

// 按verifyStructure实际发出的四类元数据查询伪造连接，分别模拟5.5与8.0的返回形态。
function fakeConnection({ columns, indexes = [], fks = [], engine = 'InnoDB', uppercase = false }) {
  const shape = row => {
    if (!uppercase) return row;
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toUpperCase(), value]));
  };
  return {
    async execute(sql) {
      if (sql.includes('FROM information_schema.columns')) return [columns.map(shape)];
      if (sql.includes('FROM information_schema.key_column_usage')) return [fks.map(shape)];
      if (sql.includes('FROM information_schema.tables')) return [[shape({ engine })]];
      throw new Error('未预期的SQL: ' + sql.slice(0, 80));
    },
    async query(sql) {
      if (sql.startsWith('SHOW INDEX FROM')) return [indexes.map(shape)];
      throw new Error('未预期的SQL: ' + sql.slice(0, 80));
    }
  };
}

const expected = [{
  name: 't_external_snapshot',
  columns: [
    { name: 'snapshot_id', type: 'bigint', nullable: false },
    { name: 'available', type: 'tinyint', nullable: false },
    { name: 'payload', type: 'longtext', nullable: false }
  ],
  indexes: [{ name: 'PRIMARY', unique: true, columns: ['snapshot_id'] }],
  fks: []
}];

test('5.5形态元数据（带显示宽度、小写字段名）可通过结构校验', async () => {
  const connection = fakeConnection({
    columns: [
      { column_name: 'snapshot_id', column_type: 'bigint(20)', is_nullable: 'NO' },
      { column_name: 'available', column_type: 'tinyint(4)', is_nullable: 'NO' },
      { column_name: 'payload', column_type: 'longtext', is_nullable: 'NO' }
    ],
    indexes: [{ Key_name: 'PRIMARY', Non_unique: 0, Seq_in_index: 1, Column_name: 'snapshot_id' }]
  });
  await assert.doesNotReject(verifyStructure(connection, 'grain_shield', expected));
});

test('8.0形态元数据（无显示宽度、大写字段名）可通过结构校验', async () => {
  const connection = fakeConnection({
    uppercase: true,
    columns: [
      { column_name: 'snapshot_id', column_type: 'bigint', is_nullable: 'NO' },
      { column_name: 'available', column_type: 'tinyint', is_nullable: 'NO' },
      { column_name: 'payload', column_type: 'longtext', is_nullable: 'NO' }
    ],
    indexes: [{ Key_name: 'PRIMARY', Non_unique: 0, Seq_in_index: 1, Column_name: 'snapshot_id' }]
  });
  await assert.doesNotReject(verifyStructure(connection, 'grain_shield', expected));
});

test('真实结构差异仍然拦截：tinyint被改成tinyint unsigned', async () => {
  const connection = fakeConnection({
    columns: [
      { column_name: 'snapshot_id', column_type: 'bigint(20)', is_nullable: 'NO' },
      { column_name: 'available', column_type: 'tinyint(3) unsigned', is_nullable: 'NO' },
      { column_name: 'payload', column_type: 'longtext', is_nullable: 'NO' }
    ],
    indexes: [{ Key_name: 'PRIMARY', Non_unique: 0, Seq_in_index: 1, Column_name: 'snapshot_id' }]
  });
  await assert.rejects(verifyStructure(connection, 'grain_shield', expected), /迁移结构冲突: t_external_snapshot.available/);
});

test('真实结构差异仍然拦截：可空性被改动', async () => {
  const connection = fakeConnection({
    columns: [
      { column_name: 'snapshot_id', column_type: 'bigint(20)', is_nullable: 'NO' },
      { column_name: 'available', column_type: 'tinyint(4)', is_nullable: 'YES' },
      { column_name: 'payload', column_type: 'longtext', is_nullable: 'NO' }
    ],
    indexes: [{ Key_name: 'PRIMARY', Non_unique: 0, Seq_in_index: 1, Column_name: 'snapshot_id' }]
  });
  await assert.rejects(verifyStructure(connection, 'grain_shield', expected), /迁移结构冲突: t_external_snapshot.available/);
});
