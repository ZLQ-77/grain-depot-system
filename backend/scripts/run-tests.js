// 跨Node版本与Shell的测试入口：显式展开目录下的 *.test.js 再交给 node --test。
// 原因：node --test <目录> 在部分Node版本/环境下会被当作模块入口，而 shell 的 * 展开在
// cmd、PowerShell、bash 下行为不同，直接把目录交给这个脚本最稳。
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const directory = process.argv[2];
if (!directory) {
  console.error('用法: node backend/scripts/run-tests.js <相对项目根的测试目录>');
  process.exit(2);
}
if(directory.replaceAll('\\','/').endsWith('integration'))await import('./load-admin-env.js');
const base = new URL('../../' + directory.replace(/^[./\\]+/, '') + '/', import.meta.url);
let files;
try {
  files = readdirSync(base).filter(name => name.endsWith('.test.js')).sort()
    .map(name => fileURLToPath(new URL(name, base)));
} catch (error) {
  console.error('无法读取测试目录: ' + directory + ' (' + error.code + ')');
  process.exit(1);
}
if (!files.length) {
  console.error('目录中没有 *.test.js: ' + directory);
  process.exit(1);
}
// 测试始终验证“按库隔离”基线：即使 .env 为团队协作打开了 ALL_DEPOTS_VISIBLE，
// 测试进程也强制关闭它，避免隔离相关断言被开关影响。
const result = spawnSync(process.execPath, ['--test', ...files], {
  stdio: 'inherit',
  env: { ...process.env, ALL_DEPOTS_VISIBLE: 'false' }
});
process.exit(result.status === null ? 1 : result.status);
