import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {access} from 'node:fs/promises';
import {config} from '../src/config.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const host=['0.0.0.0','::'].includes(config.host)?'127.0.0.1':config.host;
const url='http://'+(host.includes(':')?'['+host+']':host)+':'+config.port;
let outdatedServer = false;
async function healthy() {
  try {
    const response=await fetch(url+'/api/health',{signal:AbortSignal.timeout(2000)});
    if(!response.ok)return false;
    const body=await response.json();
    const valid=body.code===0 && body.data?.status==='ok' && ['mysql','demo'].includes(body.data.data_mode);
    if(valid && body.data.api_contract_version!=='1.0') outdatedServer=true;
    return valid && body.data.api_contract_version==='1.0';
  }catch{return false;}
}
function openBrowser() {
  if(process.platform!=='win32') { console.log('请在浏览器打开 '+url); return; }
  const opener=spawn('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command','Start-Process -FilePath $env:GRAIN_SHIELD_OPEN_URL'],{
    env:{...process.env,GRAIN_SHIELD_OPEN_URL:url},windowsHide:true,stdio:'ignore'
  });
  opener.on('error',()=>console.log('浏览器未自动打开，请手动访问 '+url));
}
try {
  await access(new URL('../../node_modules/express/package.json',import.meta.url));
  if(await healthy()){
    console.log('系统服务已运行：'+url);openBrowser();
  }else{
    if(outdatedServer) throw new Error('端口上仍运行旧版后端。请先在原终端按Ctrl+C停止，再重新双击启动。');
    console.log('正在启动粮库系统，请保留此窗口。');
    const child=spawn(process.execPath,[fileURLToPath(new URL('../src/server.js',import.meta.url))],{cwd:root,stdio:'inherit',windowsHide:true});
    let childError;
    child.on('error',error=>{childError=error;});
    let ready=false;
    for(let i=0;i<30;i++){
      if(childError || child.exitCode!==null)break;
      if(await healthy()){ready=true;break;}
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    if(!ready){
      if(child.exitCode===null)child.kill('SIGTERM');
      throw new Error('服务未能就绪。请查看上方错误；端口占用或数据库连接问题需先处理。');
    }
    console.log('已就绪：'+url);openBrowser();
    if(child.exitCode===null)await new Promise(resolve=>child.once('exit',resolve));
    process.exitCode=child.exitCode || 0;
  }
}catch(error){
  console.error('启动失败：'+(error.code==='ENOENT'?'缺少依赖，请在项目目录执行 npm.cmd ci。':error.message));
  process.exitCode=1;
}
