import { writeFile } from 'node:fs/promises';
import { createOpenApi } from '../src/contracts/index.js';
await writeFile(new URL('../../docs/openapi.json',import.meta.url),JSON.stringify(createOpenApi(),null,2)+'\n');
console.log('docs/openapi.json 已根据代码中的单一接口定义生成');
