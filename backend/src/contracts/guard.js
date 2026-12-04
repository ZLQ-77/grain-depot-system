import { apiDefinitions, schemas } from './definitions.js';
import { HttpError } from '../shared/http.js';
const resolve = schema => schema.$ref ? schemas[schema.$ref.split('/').pop()] : schema;
export function validTimestamp(value) {
  if(typeof value!=='string') return false;
  const match=value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-](\d{2}):(\d{2}))$/);
  if(!match) return false;
  const [,y,m,d,h,minute,second,,oh,om]=match;
  const days=new Date(Date.UTC(Number(y),Number(m),0)).getUTCDate();
  return Number(y)>=1000 && Number(m)>=1 && Number(m)<=12 && Number(d)>=1 && Number(d)<=days &&
    Number(h)<24 && Number(minute)<60 && Number(second)<60 &&
    (!oh || (Number(oh)<=14 && Number(om)<60 && (Number(oh)!==14 || Number(om)===0))) &&
    Number.isFinite(Date.parse(value));
}
function valid(value, rawSchema) {
  const schema=resolve(rawSchema);
  if(schema.type==='array')return Array.isArray(value)&&(schema.minItems===undefined||value.length>=schema.minItems)&&(schema.maxItems===undefined||value.length<=schema.maxItems)&&value.every(item=>!schema.items||valid(item,schema.items));
  if(schema.type==='object')return value!==null&&typeof value==='object'&&!Array.isArray(value)&&(schema.required||[]).every(name=>Object.hasOwn(value,name))&&Object.entries(value).every(([name,v])=>schema.properties?.[name]?valid(v,schema.properties[name]):schema.additionalProperties!==false);
  if (schema.oneOf) return schema.oneOf.some(option=>valid(value,option)) && (!rawSchema.$ref?.endsWith('/PositiveQuantity') || Number(value)>0);
  if(schema.type==='boolean' && typeof value!=='boolean') return false;
  if(schema.type==='string' && typeof value!=='string') return false;
  if(schema.type==='number' && (typeof value!=='number' || !Number.isFinite(value))) return false;
  if(schema.type==='integer' && !Number.isSafeInteger(value)) return false;
  if(schema.enum && !schema.enum.includes(value)) return false;
  if(schema.minLength!==undefined && value.length<schema.minLength) return false;
  if(schema.maxLength!==undefined && value.length>schema.maxLength) return false;
  if(schema.pattern && !new RegExp(schema.pattern).test(value)) return false;
  if(schema.minimum!==undefined && value<schema.minimum) return false;
  if(schema.maximum!==undefined && value>schema.maximum) return false;
  if(schema.multipleOf && Math.abs(value/schema.multipleOf-Math.round(value/schema.multipleOf))>0.00001) return false;
  if(schema.format==='date-time' && !validTimestamp(value)) return false;
  if(rawSchema.$ref?.endsWith('/Id') && (BigInt(value)>9223372036854775807n)) return false;
  if(rawSchema.$ref?.endsWith('/PositiveQuantity') && Number(value)<=0) return false;
  return true;
}
const compiled = apiDefinitions.filter(endpoint=>endpoint.permission).map(endpoint=>{
  const names=[];
  const parts=endpoint.path.split('/').map(part=>{
    const match=part.match(/^\{(\w+)\}$/);
    if(match){names.push(match[1]);return '([^/]+)';}
    return part.replace(/[.*+?^$()|[\]\\]/g,'\\$&');
  });
  return {endpoint,names,pattern:new RegExp('^'+parts.join('/')+'/?$')};
});
export function validateContract(endpoint,req,pathValues={}) {
  const fields={};
  for(const [name,value] of Object.entries(pathValues))
    if(!valid(value,endpoint.pathParams?.[name] || {$ref:'#/components/schemas/Id'})) fields[name]='路径编号格式不正确';
  for(const [name,value] of Object.entries(req.query || {})){
    const schema=endpoint.query?.[name];
    if(!schema){fields[name]='该接口不支持此查询字段';continue;}
    if(typeof value!=='string'){fields[name]='只允许传入单个查询值';continue;}
    if(value==='') continue;
    const raw=resolve(schema);
    const parsed=raw.type==='integer' && /^\d+$/.test(value) ? Number(value) : value;
    if(!valid(parsed,schema)) fields[name]='格式或范围不正确';
  }
  if(endpoint.body){
    const schema=schemas[endpoint.body],body=req.body;
    // 取消类接口允许省略请求体；带了就按schema校验，不能借空对象绕过字段检查。
    const empty=body===undefined||body===null||(typeof body==='object'&&!Array.isArray(body)&&!Object.keys(body).length);
    if(endpoint.bodyOptional&&empty){ /* 允许不带请求体 */ }
    else if(!body || typeof body!=='object' || Array.isArray(body)) fields.body='必须为JSON对象';
    else {
      for(const name of schema.required || [])
        if(body[name]===undefined || (typeof body[name]==='string' && !body[name].trim())) fields[name]='必填';
      for(const [name,value] of Object.entries(body)){
        if(!Object.hasOwn(schema.properties,name)) fields[name]='不允许的字段';
        else if(!valid(value,schema.properties[name])) fields[name]='格式或范围不正确';
      }
      if(['EnvironmentThresholdWrite','WarehouseThresholdWrite'].includes(endpoint.body)){
        if(body.temperature_min>body.temperature_max) fields.temperature_min='下限不得大于上限';
        if(body.humidity_min>body.humidity_max) fields.humidity_min='下限不得大于上限';
      }
      if(endpoint.body==='RouteWrite' && body.start_depot_id===body.end_depot_id) fields.end_depot_id='起终点不能相同';
      if(endpoint.body==='UserUpdate' && !Object.keys(body).length) fields.body='至少提供一个可修改字段';
      for(const key of ['collect_time','update_time','operation_time'])
        if(body[key] && validTimestamp(body[key]) && Date.parse(body[key])>Date.now()+300000) fields[key]='不能超过当前时间5分钟';
    }
  }
  const {start_time,end_time}=req.query || {};
  if(validTimestamp(start_time) && validTimestamp(end_time) && Date.parse(start_time)>=Date.parse(end_time))
    fields.end_time='end_time必须晚于start_time，区间为[start_time,end_time)';
  if(Object.keys(fields).length) throw new HttpError(400,'请求参数不符合接口约定',{fields});
}
export function contractGuard(auth, {dataMode} = {}) {
  return (req,res,next)=>{
    const route=compiled.find(item=>item.endpoint.method===req.method.toLowerCase() && item.pattern.test(req.path));
    if(!route) return next(new HttpError(404,'接口不存在或不支持此方法'));
    auth.allowPermissions(route.endpoint.permission)(req,res,error=>{
      if(error) return next(error);
      try {
        const matches=req.path.match(route.pattern);
        validateContract(route.endpoint,req,Object.fromEntries(route.names.map((name,i)=>[name,matches[i+1]])));
        if(dataMode==='demo' && ['post','put','delete','patch'].includes(route.endpoint.method))
          throw new HttpError(503,'演示模式只读，请切换MySQL模式完成写入联调',{reason:'DEMO_READ_ONLY',data_mode:'demo'});
        req.apiContract=route.endpoint;
        next();
      } catch(error){next(error);}
    });
  };
}
