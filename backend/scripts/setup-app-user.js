import './load-admin-env.js';
import mysql from 'mysql2/promise';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {config} from '../src/config.js';
const {connectionLimit,...options}=config.db;const db=await mysql.createConnection(options);
try{
 const appUser='grain_app';const envPath=new URL('../../.env',import.meta.url);let text=await readFile(envPath,'utf8');
 if(/^[ \t]*DB_USER\s*=\s*["']?grain_app["']?\s*$/m.test(text)){console.log('已使用独立业务账号，无需重建');}
 else{
  const adminPath=new URL('../../.env.admin',import.meta.url);const values={DB_HOST:options.host,DB_PORT:String(options.port),DB_USER:options.user,DB_PASSWORD:options.password,DB_NAME:options.database};
  await writeFile(adminPath,Object.entries(values).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n')+'\n',{flag:'wx',mode:0o600}).catch(error=>{if(error.code!=='EEXIST')throw error;});
  const password=randomBytes(32).toString('hex');
  for(const host of ['localhost','127.0.0.1']){const [[exists]]=await db.execute('SELECT COUNT(*) total FROM mysql.user WHERE User=? AND Host=?',[appUser,host]);if(Number(exists.total))throw new Error('已存在 grain_app，请人工核对授权，未覆盖现有账号');}
  for(const host of ['localhost','127.0.0.1']){await db.query('CREATE USER ?@? IDENTIFIED BY ?',[appUser,host,password]);await db.query('GRANT SELECT, INSERT, UPDATE, DELETE ON '+mysql.escapeId(options.database)+'.* TO ?@?',[appUser,host]);}
  const check=await mysql.createConnection({...options,user:appUser,password});try{await check.query('SELECT COUNT(*) FROM t_user');}finally{await check.end();}
  const set=(key,value)=>{const line=key+'='+JSON.stringify(value);const re=new RegExp('^'+key+'=.*$','m');text=re.test(text)?text.replace(re,line):text+'\n'+line;};set('DB_USER',appUser);set('DB_PASSWORD',password);
  await writeFile(envPath,text,{mode:0o600});console.log('业务服务已切换为 grain_app；迁移/独立测试使用本机 .env.admin。密码未输出，请勿分发配置文件。');
 }
}finally{await db.end();}
