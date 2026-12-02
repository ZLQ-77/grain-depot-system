import test from 'node:test';
import assert from 'node:assert/strict';
import { buildActiveKey,syncAlarm } from '../src/modules/alarms/service.js';

// 用内存中的假事务连接验证生命周期；syncAlarm 只使用调用方连接，不 commit/rollback。
function fakeConnection() {
  const rows = [];
  let sequence = 0;
  return {
    rows,
    async execute(sql, params = []) {
      const text = sql.replace(/\s+/g,' ').trim();
      if(/^SELECT depot_id FROM t_grain_depot/i.test(text)) {
        return [[], []]; // 对象级行锁：测试连接无需真实加锁，返回空结果即可
      }
      if(/^SELECT MAX\(last_sample_time\)/i.test(text)) {
        const depotId = params[0], kind = params[1], inventoryId = params[2];
        let latest = null;
        for (const row of rows) {
          if (String(row.depot_id) !== String(depotId) || row.kind !== kind) continue;
          if (inventoryId !== undefined && String(row.inventory_id) !== String(inventoryId)) continue;
          if (row.last_sample_time && (!latest || row.last_sample_time > latest)) latest = row.last_sample_time;
        }
        return [[{ latest }], []];
      }
      if(/^SELECT/i.test(text)) {
        const key = params[0];
        return [rows.filter(row => row.active_key === key).map(row => ({...row})), []];
      }
      if(/^INSERT INTO t_alarm_event/i.test(text)) {
        const columns = text.match(/INSERT INTO t_alarm_event \(([^)]+)\)/i)[1].split(',').map(item => item.trim());
        const tokens = text.match(/VALUES \(([^)]+)\)/i)[1].split(',').map(item => item.trim());
        let position = 0;
        const row = {};
        columns.forEach((name,index) => {
          const token = tokens[index];
          if(token === '?') row[name] = params[position++];
          else if(token === 'NULL') row[name] = null;
          else row[name] = token.replace(/^'|'$/g,'');
        });
        row.alarm_id = String(++sequence);
        rows.push(row);
        return [{insertId:Number(row.alarm_id)},[]];
      }
      if(/^UPDATE t_alarm_event/i.test(text)) {
        const row = rows.find(item => String(item.alarm_id) === String(params.at(-1)));
        if(!row) return [{affectedRows:0},[]];
        if(text.includes("status='recovered'")) {
          Object.assign(row,{status:'recovered',recovered_at:params[0],active_key:null,
            latest_value:params[1],last_seen_at:params[2],last_sample_time:params[3]});
        } else {
          Object.assign(row,{latest_value:params[0],last_seen_at:params[1],last_sample_time:params[2]});
        }
        return [{affectedRows:1},[]];
      }
      throw new Error('非预期的SQL：'+text);
    }
  };
}
const event = (overrides={}) => ({ kind:'temperature',depot_id:'1',value:'25',
  lower_limit:'10',upper_limit:'20',sample_time:'2026-11-30 10:00:00',...overrides });

test('2/3号共用活跃告警键：库存按库存组合，温湿度按粮库',()=>{
 assert.equal(buildActiveKey({kind:'stock',inventory_id:'12',depot_id:'1'}),'stock:12');
 assert.equal(buildActiveKey({kind:'temperature',depot_id:'1'}),'temperature:1');
 assert.equal(buildActiveKey({kind:'humidity',depot_id:'1'}),'humidity:1');
 assert.throws(()=>buildActiveKey({kind:'stock',inventory_id:'0'}),{status:400});
 assert.throws(()=>buildActiveKey({kind:'humidity',depot_id:'01'}),{status:400});
 assert.throws(()=>buildActiveKey({kind:'other',depot_id:'1'}),{status:400});
});

test('共用入口要求传入调用方事务连接',async()=>{
 await assert.rejects(syncAlarm(null,event()),TypeError);
 await assert.rejects(syncAlarm({},event()),TypeError);
 await assert.rejects(syncAlarm(fakeConnection(),event({kind:'other'})),{status:400});
});

test('严格超限创建，持续超限只更新，恢复正常后再次超限新建事件',async()=>{
 const connection = fakeConnection();
 assert.deepEqual(await syncAlarm(connection,event()),{action:'created',alarm_id:'1'});
 assert.deepEqual(await syncAlarm(connection,event({value:'26',sample_time:'2026-11-30 10:01:00'})),{action:'updated',alarm_id:'1'});
 assert.equal(connection.rows.length,1);
 assert.equal(connection.rows[0].latest_value,'26');
 assert.deepEqual(await syncAlarm(connection,event({value:'15',sample_time:'2026-11-30 10:02:00'})),{action:'recovered',alarm_id:'1'});
 assert.equal(connection.rows[0].status,'recovered');
 assert.equal(connection.rows[0].active_key,null);
 assert.equal(connection.rows[0].recovered_at,'2026-11-30 10:02:00');
 assert.deepEqual(await syncAlarm(connection,event({value:'27',sample_time:'2026-11-30 10:03:00'})),{action:'created',alarm_id:'2'});
 assert.equal(connection.rows.length,2);
});

test('等于阈值与迟到数据不产生变化，未配置阈值不触发事件',async()=>{
 const connection = fakeConnection();
 assert.deepEqual(await syncAlarm(connection,event({value:'20',upper_limit:'20'})),{action:'unchanged',alarm_id:null});
 await syncAlarm(connection,event());
 assert.deepEqual(await syncAlarm(connection,event({value:'15',sample_time:'2026-11-30 09:59:00'})),{action:'unchanged',alarm_id:null});
 assert.equal(connection.rows[0].status,'active');
 assert.deepEqual(await syncAlarm(connection,event({value:'30',lower_limit:null,upper_limit:null,sample_time:'2026-11-30 10:04:00'})),{action:'unchanged',alarm_id:null});
 assert.equal(connection.rows.length,1);
});

test('【复现修复】恢复后补录历史超限不重开告警（共用入口）',async()=>{
 const connection = fakeConnection();
 assert.deepEqual(await syncAlarm(connection,event()),{action:'created',alarm_id:'1'});
 assert.deepEqual(await syncAlarm(connection,event({value:'15',sample_time:'2026-11-30 10:02:00'})),{action:'recovered',alarm_id:'1'});
 // 补录更早的超限样本：应被历史补录防御拦截，不新建、不改动已恢复告警。
 assert.deepEqual(await syncAlarm(connection,event({value:'30',sample_time:'2026-11-29 09:00:00'})),{action:'unchanged',alarm_id:null});
 assert.equal(connection.rows.length,1);
 assert.equal(connection.rows[0].status,'recovered');
});

test('【复现修复】未来时间的告警事件不参与状态计算',async()=>{
 const connection = fakeConnection();
 assert.deepEqual(await syncAlarm(connection,event({value:'30',sample_time:'2099-01-01 00:00:00'})),{action:'unchanged',alarm_id:null});
 assert.equal(connection.rows.length,0);
});

test('库存告警只用下限，温湿度同库两个类别各自独立',async()=>{
 const connection = fakeConnection();
 assert.deepEqual(await syncAlarm(connection,event({kind:'stock',depot_id:'1',inventory_id:'3',value:'8',lower_limit:'10',upper_limit:null})),{action:'created',alarm_id:'1'});
 assert.equal(connection.rows[0].active_key,'stock:3');
 assert.equal(connection.rows[0].upper_limit_snapshot,null);
 assert.deepEqual(await syncAlarm(connection,event({kind:'humidity',value:'70'})),{action:'created',alarm_id:'2'});
 assert.equal(connection.rows[1].active_key,'humidity:1');
});
