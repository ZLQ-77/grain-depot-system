import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createMaintenanceGate} from '../src/modules/platform/maintenance.js';
import {validateContract} from '../src/contracts/guard.js';
import {apiDefinitions} from '../src/contracts/definitions.js';
test('还原维护闸门等待已进入的业务完成，拒绝新请求，结束后恢复接入',async()=>{
 const gate=createMaintenanceGate(),business={},restore={},a=new EventEmitter(),b=new EventEmitter();
 gate.middleware(business,a,error=>assert.equal(error,undefined));gate.middleware(restore,b,error=>assert.equal(error,undefined));
 let ran=false;const task=gate.exclusive(restore,async()=>{ran=true;return 'restored';});
 assert.equal(ran,false);
 let denied;gate.middleware({},new EventEmitter(),error=>{denied=error;});assert.equal(denied.status,503);
 a.emit('finish');assert.equal(await task,'restored');b.emit('finish');
 let accepted=false;const response=new EventEmitter();gate.middleware({},response,error=>{assert.equal(error,undefined);accepted=true;});assert.equal(accepted,true);response.emit('finish');
});
test('备份UUID路径、布尔授权与调拨请求合同有实际校验',()=>{
 const restore=apiDefinitions.find(e=>e.path==='/system/backups/{backup_id}/restore');
 assert.doesNotThrow(()=>validateContract(restore,{query:{},body:{password:'Password123!',confirm_database:'grain_shield'}},{backup_id:'12345678-1234-4234-8234-123456789abc'}));
 assert.throws(()=>validateContract(restore,{query:{},body:{password:'Password123!',confirm_database:'grain_shield'}},{backup_id:'../../.env'}),{status:400});
 const access=apiDefinitions.find(e=>e.path==='/users/{id}/dispatch-access');
 assert.throws(()=>validateContract(access,{body:{enabled:'true'}},{id:'1'}),{status:400});
 const transfer=apiDefinitions.find(e=>e.path==='/transfers'&&e.method==='post');
 assert.doesNotThrow(()=>validateContract(transfer,{body:{source_inventory_id:'1',target_warehouse_id:'2',quantity:'1.25',request_id:'transfer-valid-001'}}));
});
