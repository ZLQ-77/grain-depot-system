import test from 'node:test';
import assert from 'node:assert/strict';
import { recordIotBatch, validateCollectTime } from '../src/modules/collection/service.js';

// 构造一个"假 mysql 事务仓库"：验证采集批量写入走同一事务，任一步失败则整批回滚。
function fakeMysqlRepository({ failOn = -1, failAlarm = false, collectTime } = {}) {
  const events = [];
  const inserted = [];
  let committed = false, rolledBack = false;
  const connection = {
    async execute(sql, params = []) {
      const text = sql.replace(/\s+/g, ' ').trim();
      events.push(text);
      if (/^SELECT depot_id FROM t_grain_depot/i.test(text)) return [[], []];
      if (/^SELECT \* FROM t_environment_threshold/i.test(text))
        return [[{ temperature_min: 10, temperature_max: 20, humidity_min: 40, humidity_max: 60 }], []];
      if (/^SELECT MAX\(last_sample_time\)/i.test(text)) return [[{ latest: null }], []];
      if (/^SELECT \* FROM t_alarm_event/i.test(text)) return [[], []];
      if (/^INSERT INTO t_iot_data/i.test(text)) {
        const index = inserted.length;
        if (index === failOn) throw new Error('模拟采集写入失败');
        inserted.push(params);
        return [{ insertId: index + 1 }, []];
      }
      if (/^INSERT INTO t_alarm_event/i.test(text)) {
        if (failAlarm) throw new Error('模拟告警写入失败');
        return [{ insertId: 100 + inserted.length }, []];
      }
      if (/^UPDATE t_alarm_event/i.test(text)) return [{ affectedRows: 1 }, []];
      throw new Error('非预期SQL：' + text);
    }
  };
  return {
    mode: 'mysql',
    events, inserted,
    get committed() { return committed; },
    get rolledBack() { return rolledBack; },
    pool: {
      async getConnection() {
        return {
          async query() {}, async execute(sql, params) { return connection.execute(sql, params); },
          async beginTransaction() { events.push('BEGIN'); },
          async commit() { committed = true; events.push('COMMIT'); },
          async rollback() { rolledBack = true; events.push('ROLLBACK'); },
          async release() { events.push('RELEASE'); }
        };
      }
    }
  };
}

const batch = (n, collectTime) => Array.from({ length: n }, (_, i) => ({
  iot_id: String(i + 1), depot_id: '1', device_code: 'SIM-1',
  temperature: 25, humidity: 30, collect_time: collectTime || new Date(Date.now() - i * 1000).toISOString(),
  data_status: '正常'
}));

test('【复现修复】批量采集中途失败：整批回滚，不提交任何采集记录', async () => {
  const repository = fakeMysqlRepository({ failOn: 1 });
  await assert.rejects(() => recordIotBatch(repository, batch(3)), /模拟采集写入失败/);
  assert.equal(repository.rolledBack, true, '失败必须回滚');
  assert.equal(repository.committed, false, '失败不得提交');
});

test('【一致性】告警写入失败：采集记录也整批回滚，不出现"采集已存、告警没更新"', async () => {
  const repository = fakeMysqlRepository({ failAlarm: true });
  await assert.rejects(() => recordIotBatch(repository, batch(2)), /模拟告警写入失败/);
  assert.equal(repository.rolledBack, true, '告警失败必须回滚采集记录');
  assert.equal(repository.committed, false, '不得提交');
});

test('批量采集全部成功：同一事务内提交一次', async () => {
  const repository = fakeMysqlRepository();
  const result = await recordIotBatch(repository, batch(3));
  assert.equal(result.count, 3);
  assert.equal(result.rollback, 'all');
  assert.equal(repository.committed, true, '成功应提交');
  assert.equal(repository.rolledBack, false);
  assert.equal(repository.inserted.length, 3, '三条采集全部写入');
  // 采集与告警共用同一事务连接：COMMIT 只出现一次
  assert.equal(repository.events.filter(e => e === 'BEGIN' || e === 'COMMIT').length, 2);
});

test('采集入口拒绝未来时间', () => {
  assert.throws(() => validateCollectTime('2099-01-01T00:00:00+08:00'), /未来时间/);
  assert.doesNotThrow(() => validateCollectTime(new Date(Date.now() - 1000).toISOString()));
});
