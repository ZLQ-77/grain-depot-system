// 仅本机迁移/验收入口加载，不由业务服务导入；文件被 Git 忽略。
import {readFileSync,existsSync} from 'node:fs';
import dotenv from 'dotenv';
const path=new URL('../../.env.admin',import.meta.url);
if(existsSync(path)){const values=dotenv.parse(readFileSync(path));for(const key of ['DB_HOST','DB_PORT','DB_USER','DB_PASSWORD','DB_NAME'])if(values[key]!==undefined)process.env[key]=values[key];}
