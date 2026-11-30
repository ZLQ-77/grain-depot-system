import test from 'node:test';
import assert from 'node:assert/strict';
import { buildActiveKey,syncAlarm } from '../src/modules/alarms/service.js';
test('2/3号共用活跃告警键：库存按库存组合，温湿度按粮库',()=>{
 assert.equal(buildActiveKey({kind:'stock',inventory_id:'12',depot_id:'1'}),'stock:12');
 assert.equal(buildActiveKey({kind:'temperature',depot_id:'1'}),'temperature:1');
 assert.equal(buildActiveKey({kind:'humidity',depot_id:'1'}),'humidity:1');
 assert.throws(()=>buildActiveKey({kind:'stock',inventory_id:'0'}),{status:400});
 assert.throws(()=>buildActiveKey({kind:'humidity',depot_id:'01'}),{status:400});
 assert.throws(()=>buildActiveKey({kind:'other',depot_id:'1'}),{status:400});
});
test('共用告警入口要求传入事务连接，不伪装已实现',async()=>{
 await assert.rejects(syncAlarm(null,{kind:'stock',inventory_id:'1'}),TypeError);
 await assert.rejects(syncAlarm({execute(){}},{kind:'stock',inventory_id:'1'}),{status:501});
});
