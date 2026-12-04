import test from 'node:test';
import assert from 'node:assert/strict';
import {assignmentFleet} from '../../frontend/pages/master/vehicle-assignment.js';
import {decorateFleet} from '../src/modules/logistics/fleet.js';
import {scopedSnapshot,scopeContext} from '../src/modules/platform/scope.js';
const vehicles=[{vehicle_id:'1',plate_no:'演示甲',capacity:30,status:'空闲'},{vehicle_id:'2',plate_no:'演示乙',capacity:40,status:'空闲'},{vehicle_id:'3',plate_no:'演示丙',capacity:40,status:'空闲'}];
const homes=[{vehicle_id:'1',depot_id:'1',current_depot_id:'1'},{vehicle_id:'2',depot_id:'1',current_depot_id:'1'},{vehicle_id:'3',depot_id:'2',current_depot_id:'2'}];
const depots=[{depot_id:'1',depot_name:'武汉'},{depot_id:'2',depot_name:'宜昌'}];
test('500吨单据明确提示单车最大40吨，不虚增车辆载重',()=>{
 const fleet=decorateFleet(vehicles,homes,depots,[]);const result=assignmentFleet(fleet,{source_depot_id:'1',quantity:500});
 assert.equal(result.eligible.length,0);assert.match(result.message,/500.*最大 40.*分批/);assert.equal(result.options.length,2);assert.ok(result.options.every(([,label])=>label.includes('载重不足')));
});
test('只选择调出粮库当前驻库且未占用的车辆，归属不同的到库车辆可周转',()=>{
 const fleet=decorateFleet(vehicles,[...homes.slice(0,2),{...homes[2],current_depot_id:'1'}],depots,[{task_id:'9',active_vehicle_id:'1',source_depot_id:'1',target_depot_id:'2'}]);
 assert.deepEqual(assignmentFleet(fleet,{source_depot_id:'1',quantity:35}).eligible.map(v=>v.vehicle_id),['2','3']);
 const inOtherDepot=decorateFleet(vehicles,[{...homes[0],current_depot_id:'2'},...homes.slice(1)],depots,[]);
 assert.equal(assignmentFleet(inOtherDepot,{source_depot_id:'1',quantity:20}).eligible.some(v=>v.vehicle_id==='1'),false);
});
test('车辆归属、当前驻库、当前任务任一与本库相关才在仓管范围中',()=>{
 const fleet=decorateFleet(vehicles,homes,depots,[{task_id:'9',active_vehicle_id:'1',source_depot_id:'1',target_depot_id:'2'}]);
 const snapshot={depots,warehouses:[],vehicles:fleet};
 const scoped=scopeContext.run({depotId:'2'},()=>scopedSnapshot(snapshot));assert.deepEqual(scoped.vehicles.map(v=>v.vehicle_id),['1','3']);
});
