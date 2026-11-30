import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyStructure} from '../scripts/migration-lib.js';
const expected=[{
 name:'t_case_test',
 columns:[{name:'id',type:'bigint',nullable:false},{name:'parent_id',type:'bigint',nullable:true}],
 indexes:[{name:'PRIMARY',unique:true,columns:['id']},{name:'idx_parent',unique:false,columns:['parent_id']}],
 fks:[{name:'fk_parent',column:'parent_id',table:'t_parent',referenced:'id'}]
}];
function fixture(casing,change=()=>{}) {
 const rows={
 columns:[{column_name:'id',column_type:'bigint(20)',is_nullable:'NO'},{column_name:'parent_id',column_type:'bigint',is_nullable:'YES'}],
 indexes:[{Key_name:'PRIMARY',Seq_in_index:'1',Non_unique:'0',Column_name:'id'},{Key_name:'idx_parent',Seq_in_index:'1',Non_unique:'1',Column_name:'parent_id'}],
 fks:[{constraint_name:'fk_parent',column_name:'parent_id',referenced_table_name:'t_parent',referenced_column_name:'id'}],
 engine:[{engine:'InnoDB'}]
 };
 change(rows);
 const convert=row=>Object.fromEntries(Object.entries(row).map(([key,value],i)=>[
   casing==='upper'?key.toUpperCase():casing==='lower'?key.toLowerCase():i%2?key.toUpperCase():key.toLowerCase(),value]));
 for(const key of Object.keys(rows))rows[key]=rows[key].map(convert);
 return {
   async execute(sql) {
     if(sql.includes('information_schema.columns'))return[rows.columns];
     if(sql.includes('key_column_usage'))return[rows.fks];
     if(sql.includes('SELECT engine'))return[rows.engine];
     throw new Error('unexpected SQL');
   },
   async query(sql) {assert.match(sql,/SHOW INDEX/);return[rows.indexes];}
 };
}
for(const casing of ['lower','upper','mixed']){
 test('迁移元数据字段名兼容 '+casing,async()=>{await verifyStructure(fixture(casing),'test',expected);});
}
for(const [label,change,error] of [
 ['列类型错误',rows=>rows.columns[1].column_type='varchar(20)',/迁移结构冲突/],
 ['可空性错误',rows=>rows.columns[1].is_nullable='NO',/迁移结构冲突/],
 ['索引唯一性错误',rows=>rows.indexes[0].Non_unique='1',/迁移索引冲突/],
 ['外键错误',rows=>rows.fks[0].referenced_table_name='wrong',/迁移外键冲突/],
 ['引擎错误',rows=>rows.engine[0].engine='MyISAM',/迁移表必须使用InnoDB/]
]){
 test('大写元数据仍能发现真实问题：'+label,async()=>{await assert.rejects(verifyStructure(fixture('upper',change),'test',expected),error);});
}
