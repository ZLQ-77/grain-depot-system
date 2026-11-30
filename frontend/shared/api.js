// 公共请求入口：4/5/6号统一复用。path可传 /gis/overview 或 /api/gis/overview。
export function setToken(token) {
  if(token) sessionStorage.setItem('grain_token',token);
  else sessionStorage.removeItem('grain_token');
}
export async function api(path, options = {}) {
  const token=sessionStorage.getItem('grain_token');
  const body=options.body===undefined ? undefined : typeof options.body==='string' ? options.body : JSON.stringify(options.body);
  const response=await fetch(path.startsWith('/api/') ? path : '/api'+path, {
    ...options, body, headers:{
      ...(body!==undefined ? {'Content-Type':'application/json'} : {}),
      ...(token ? {Authorization:'Bearer '+token} : {}),
      ...options.headers
    }
  });
  const payload=await response.json();
  if(!response.ok || payload.code!==0) {
    if(response.status===401) setToken(null);
    const error=new Error(payload.message || '请求失败');
    error.status=response.status;
    error.details=payload.data;
    throw error;
  }
  return payload.data;
}
