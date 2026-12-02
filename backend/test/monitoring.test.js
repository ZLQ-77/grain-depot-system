import test from 'node:test';
import assert from 'node:assert/strict';
import { applySample, buildMonitoringLatest, listAlarms } from '../src/modules/monitoring/service.js';
import { createRepository } from '../src/data/repository.js';
const threshold = { temperature_min:10, temperature_max:20, humidity_min:40, humidity_max:60 };
const sample = (overrides={}) => ({ iot_id:'9', depot_id:'1', temperature:15, humidity:50,
  collect_time:'2026-11-30T10:00:00+08:00', data_status:'正常', ...overrides });
let serial = 0;
const nextId = () => String(1000 + serial++);

test('严格超限才告警，等于阈值视为正常',()=>{
  const edge = applySample([], threshold, sample({ temperature:20, humidity:40 }), Date.now(), nextId);
  assert.equal(edge.inserts.length,0);
  const high = applySample([], threshold, sample({ temperature:20.01 }), Date.now(), nextId);
  assert.equal(high.inserts.length,1);
  assert.equal(high.inserts[0].kind,'temperature');
  assert.equal(high.inserts[0].upper_limit_snapshot,20);
});

test('温湿度为两个独立事件，持续超限只更新不新增',()=>{
  const first = applySample([], threshold, sample({ temperature:25, humidity:30 }), Date.now(), nextId);
  assert.deepEqual(first.inserts.map(a=>a.kind).sort(),['humidity','temperature']);
  const active = first.alarms;
  const second = applySample(active, threshold, sample({ temperature:26, humidity:31, iot_id:'10', collect_time:'2026-11-30T10:01:00+08:00' }), Date.now(), nextId);
  assert.equal(second.inserts.length,0);
  assert.equal(second.updates.length,2);
  assert.equal(second.alarms.length,2);
  assert.equal(second.alarms.find(a=>a.kind==='temperature').latest_value,26);
});

test('恢复正常记录恢复时间并清空active_key，恢复后再超限生成新事件',()=>{
  const raised = applySample([], threshold, sample({ temperature:25 }), Date.now(), nextId);
  const recovered = applySample(raised.alarms, threshold, sample({ temperature:15, iot_id:'11', collect_time:'2026-11-30T10:02:00+08:00' }), Date.now(), nextId);
  const alarm = recovered.alarms[0];
  assert.equal(alarm.status,'recovered');
  assert.equal(alarm.active_key,null);
  assert.equal(alarm.recovered_at,'2026-11-30T10:02:00+08:00');
  const again = applySample(recovered.alarms, threshold, sample({ temperature:26, iot_id:'12', collect_time:'2026-11-30T10:03:00+08:00' }), Date.now(), nextId);
  assert.equal(again.inserts.length,1);
  assert.equal(again.alarms.length,2);
});

test('迟到历史数据不清除较新告警',()=>{
  const raised = applySample([], threshold, sample({ temperature:25, collect_time:'2026-11-30T10:05:00+08:00' }), Date.now(), nextId);
  const late = applySample(raised.alarms, threshold, sample({ temperature:15, iot_id:'8', collect_time:'2026-11-30T10:01:00+08:00' }), Date.now(), nextId);
  assert.equal(late.updates.length,0);
  assert.equal(late.alarms[0].status,'active');
});

test('【复现修复】告警恢复后补录更早的超限样本不得重新打开告警',()=>{
  // 报警 -> 恢复正常（今天10:05） -> 补录昨天的高温超限样本 -> 当前仍应为 recovered。
  const raised = applySample([], threshold, sample({ temperature:25, collect_time:'2026-11-30T10:00:00+08:00' }), Date.now(), nextId);
  const recovered = applySample(raised.alarms, threshold, sample({ temperature:15, iot_id:'11', collect_time:'2026-11-30T10:05:00+08:00' }), Date.now(), nextId);
  assert.equal(recovered.alarms[0].status,'recovered');
  const backfill = applySample(recovered.alarms, threshold, sample({ temperature:30, iot_id:'12', collect_time:'2026-11-29T09:00:00+08:00' }), Date.now(), nextId);
  assert.equal(backfill.inserts.length,0,'补录历史超限不应创建新告警');
  assert.equal(backfill.updates.length,0,'补录历史超限不应改动当前告警');
  assert.equal(backfill.alarms[0].status,'recovered','当前状态应保持恢复');
});

test('【复现修复】未来时间的样本不参与当前状态计算',()=>{
  const future = '2099-01-01T00:00:00+08:00';
  const result = applySample([], threshold, sample({ temperature:99, humidity:99, collect_time:future }), Date.now(), nextId);
  assert.equal(result.inserts.length,0,'未来时间不应触发告警');
  // 监测查询也须把未来脏数据排除在"最新采样"之外。
  const snapshot = { depots:[{ depot_id:'1' }], envThresholds:[{ ...threshold, threshold_id:'1', depot_id:'1', updated_by:'1', update_time:'' }],
    iot:[{ iot_id:'9', depot_id:'1', temperature:99, humidity:99, collect_time:future, data_status:'正常' }], alarms:[] };
  const view = buildMonitoringLatest(snapshot, {}, Date.now());
  assert.equal(view.items[0].latest_iot,null,'未来时间的脏采样不应成为最新采样');
  assert.notEqual(view.items[0].temperature_status,'high');
});

test('未配置阈值返回unconfigured，无数据返回no_data',()=>{
  const data = buildMonitoringLatest({ depots:[{ depot_id:'1' }], iot:[], envThresholds:[], alarms:[] });
  assert.equal(data.items[0].temperature_status,'unconfigured');
  const configured = buildMonitoringLatest({ depots:[{ depot_id:'1' }], iot:[], envThresholds:[{ ...threshold, threshold_id:'1', depot_id:'1', updated_by:'1', update_time:'' }], alarms:[] });
  assert.equal(configured.items[0].temperature_status,'no_data');
});

test('告警列表视图带material_id并按时间倒序',()=>{
  const snapshot = { inventories:[{ inventory_id:'1', material_id:'2' }], alarms:[
    { alarm_id:'1', kind:'stock', depot_id:'1', inventory_id:'1', source_iot_id:null, trigger_value:1, latest_value:1, lower_limit_snapshot:null, upper_limit_snapshot:5, status:'active', triggered_at:'2026-11-30T08:00:00Z', last_seen_at:'2026-11-30T08:00:00Z', last_sample_time:'2026-11-30T08:00:00Z', recovered_at:null },
    { alarm_id:'2', kind:'temperature', depot_id:'1', inventory_id:null, source_iot_id:null, trigger_value:30, latest_value:30, lower_limit_snapshot:10, upper_limit_snapshot:20, status:'active', triggered_at:'2026-11-30T09:00:00Z', last_seen_at:'2026-11-30T09:00:00Z', last_sample_time:'2026-11-30T09:00:00Z', recovered_at:null }
  ]};
  const result = listAlarms(snapshot,{});
  assert.equal(result.items[0].alarm_id,'2');
  assert.equal(result.items[1].material_id,'2');
  assert.equal(result.items[0].material_id,null);
});

test('模拟采集在demo模式落库并生成活跃告警',async()=>{
  const repository = createRepository('demo');
  const before = await repository.getSnapshot();
  const depotId = before.depots[0].depot_id;
  const count = 4;
  const base = before.envThresholds.find(row => String(row.depot_id) === String(depotId));
  for (let i=0;i<count;i++) {
    const over = i%2===1;
    const record = { iot_id:repository.nextId('iot','iot_id'), depot_id:String(depotId), device_code:'SIM-'+depotId,
      temperature:over ? Number(base.temperature_max)+2 : 15, humidity:over ? Number(base.humidity_min)-2 : 50,
      collect_time:new Date(Date.now()-(count-1-i)*1000).toISOString(), data_status:'正常' };
    await repository.insertRow('iot',record);
    const { evaluateSample } = await import('../src/modules/monitoring/service.js');
    await evaluateSample(repository,record);
  }
  const after = await repository.getSnapshot();
  assert.equal(after.iot.length,before.iot.length+count);
  const active = after.alarms.filter(a=>a.status==='active');
  assert.ok(active.length>0);
  assert.equal(new Set(active.map(a=>a.active_key)).size,active.length);
  await repository.close();
});
