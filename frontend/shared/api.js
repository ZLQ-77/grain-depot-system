// 公共请求入口：4/5/6号统一复用。path可传 /gis/overview 或 /api/gis/overview。
export function setToken(token) {
  if(token) sessionStorage.setItem('grain_token',token);
  else sessionStorage.removeItem('grain_token');
}
export async function api(path, options = {}) {
  const {withResponse=false,rawJson=false,asBlob=false,...requestOptions}=options;
  const token=sessionStorage.getItem('grain_token');
  const body=requestOptions.body===undefined ? undefined : typeof requestOptions.body==='string' ? requestOptions.body : JSON.stringify(requestOptions.body);
  let response;
  try {
    response=await fetch(path.startsWith('/api/') ? path : '/api'+path, {
      ...requestOptions,body,headers:{
        ...(body!==undefined ? {'Content-Type':'application/json'} : {}),
        ...(token ? {Authorization:'Bearer '+token} : {}),
        ...requestOptions.headers
      }
    });
  }catch{
    throw new Error('无法连接后端，请确认已启动系统，并通过系统地址访问。');
  }
  if (response.status===401) setToken(null);
  if (response.ok && asBlob) {
    const file=await response.blob();
    return withResponse ? {data:file,status:response.status,headers:response.headers} : file;
  }
  let payload;
  try{payload=await response.json();}
  catch{
    const error=new Error('接口没有返回有效数据，请通过系统启动地址访问，不要使用HTML静态预览。');
    error.status=response.status;throw error;
  }
  if (response.ok && rawJson) return withResponse ? {data:payload,status:response.status,headers:response.headers} : payload;
  if(!response.ok || payload.code!==0) {
    const error=new Error(payload.message || '请求失败');
    error.status=response.status;
    error.details=payload.data;
    throw error;
  }
  return withResponse ? {data:payload.data,status:response.status,headers:response.headers} : payload.data;
}
