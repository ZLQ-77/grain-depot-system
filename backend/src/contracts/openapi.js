import { schemas, apiDefinitions } from './definitions.js';
export function createOpenApi() {
  const paths={};
  const envelope = data => ({type:'object',required:['code','message','data'],properties:{code:{type:'integer',enum:[0]},message:{type:'string'},data}});
  for (const endpoint of apiDefinitions) {
    const path='/api'+endpoint.path;
    const parameters=[];
    for (const match of endpoint.path.matchAll(/\{(\w+)\}/g))
      parameters.push({name:match[1],in:'path',required:true,schema:endpoint.pathParams?.[match[1]] || {$ref:'#/components/schemas/Id'}});
    for (const [name,schema] of Object.entries(endpoint.query || {})) parameters.push({name,in:'query',required:false,schema});
    let data=endpoint.response ? {$ref:'#/components/schemas/'+endpoint.response} : {type:'object',additionalProperties:true,nullable:true};
    if(endpoint.list) data={type:'object',properties:{items:{type:'array',items:data},total:{type:'integer'},page:{type:'integer'},page_size:{type:'integer'}}};
    const responses={
      '200':{description:endpoint.state==='scaffold'?'目标成功响应统一200，新增POST和幂等重放亦如此（业务待实现）':'成功',content:endpoint.csv ? {'text/csv':{schema:{type:'string'}}} : {'application/json':{schema:endpoint.rawJson?data:envelope(data)}}}
    };
    for(const [status,description] of Object.entries({
      400:'字段、格式或边界错误',401:'未登录或会话失效',403:'角色无权限',404:'对象不存在',
      409:'库存不足、重复编码、请求ID冲突或关联删除冲突',422:'导出超过10000条上限',
      501:'MySQL模式下业务尚未实现',503:'demo模式只读禁止写入（data.reason=DEMO_READ_ONLY），或数据库暂不可用'}))
      responses[status]={description,content:{'application/json':{schema:{$ref:'#/components/schemas/Error'}}}};
    if(endpoint.method==='post' && endpoint.path==='/stock-flows')
      responses['200'].headers={'Idempotency-Replayed':{description:'首次登记false，幂等重放true；两者均为200',schema:{type:'string',enum:['false','true']}}};
    paths[path] ||= {};
    paths[path][endpoint.method]={
      summary:endpoint.summary,operationId:endpoint.method+endpoint.path.replace(/[^a-zA-Z0-9]/g,'_'),
      security:endpoint.permission ? [{bearerAuth:[]}] : [],parameters,responses,
      'x-owner':endpoint.owner,'x-permission':endpoint.permission,'x-implementation':endpoint.state,
      ...(endpoint.body?{requestBody:{required:!endpoint.bodyOptional,content:{'application/json':{schema:{$ref:'#/components/schemas/'+endpoint.body}}}}}:{})
    };
  }
  return {openapi:'3.0.3',info:{title:'Grain Shield 最终开发接口约定',version:'1.0.0',
    description:'主数据、库存流水、监测告警及统计导出。x-implementation明确现状；scaffold仍返回501。'},
    servers:[{url:'http://127.0.0.1:3000'}],paths,components:{securitySchemes:{bearerAuth:{type:'http',scheme:'bearer'}},schemas}};
}
