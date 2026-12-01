// 本机统一部署编排器：后端 + MySQL 一起启动、检查、停止、备份。
// 用法：node deploy/unified.mjs start|stop|status|check|backup|help
import mysql from 'mysql2/promise';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, openSync, closeSync, statSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../backend/src/config.js';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const runtimeDir = path.join(root, 'deploy', '.runtime');
const pidFile = path.join(runtimeDir, 'backend.pid');
const outLog = path.join(runtimeDir, 'backend.out.log');
const errLog = path.join(runtimeDir, 'backend.err.log');
const backupDir = path.join(root, '.local-backups', 'deploy');
const service = process.env.MYSQL_SERVICE || 'MySQL';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const msg = error => (error && (error.stderr?.toString().trim() || error.message)) || String(error);

function exec(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...options });
}

function preflight() {
  if (!existsSync(path.join(root, '.env'))) {
    throw new Error('缺少根目录 .env：先复制 .env.example 为 .env，填写 DB_* 与 SEED_PASSWORD，并把 DATA_MODE 设为 mysql');
  }
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) throw new Error(`Node ${process.versions.node} 过低，项目要求 Node 20+`);
  if (config.mode !== 'mysql') throw new Error(`DATA_MODE=${config.mode}，统一部署要求 DATA_MODE=mysql`);
  mkdirSync(runtimeDir, { recursive: true });
}

function serviceState() {
  // 用进程判断而非 sc query：无需管理员权限，也不会因服务显示名不同误判。
  try {
    const list = exec('tasklist', ['/FI', 'IMAGENAME eq mysqld.exe', '/NH']);
    return /mysqld\.exe/i.test(list) ? 'RUNNING' : 'STOPPED';
  } catch {
    return 'UNKNOWN';
  }
}

async function waitForMysql(timeoutMs = 15000) {
  const { connectionLimit, ...options } = config.db;
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    let connection;
    try {
      connection = await mysql.createConnection({ ...options, connectTimeout: 1500 });
      const [[row]] = await connection.query('SELECT VERSION() AS version');
      return row.version;
    } catch (error) {
      lastError = error;
    } finally {
      if (connection) await connection.end().catch(() => {});
    }
    await sleep(500);
  }
  throw new Error(`MySQL 在 ${timeoutMs / 1000} 秒内未就绪：${msg(lastError)}`);
}

async function ensureMysql() {
  const state = serviceState();
  if (state === 'UNKNOWN') throw new Error('无法检测 mysqld.exe 进程，请手动确认 MySQL 状态');
  if (state === 'RUNNING') return waitForMysql();
  console.log(`mysqld.exe 未运行，正在通过服务 ${service} 启动...`);
  try {
    exec('net', ['start', service]);
  } catch (error) {
    throw new Error(`无法启动 MySQL 服务 ${service}：${msg(error)}。请用管理员身份打开终端重试；如服务名不同，在 .env 增加 MYSQL_SERVICE=实际服务名`);
  }
  if (serviceState() !== 'RUNNING') throw new Error(`MySQL 服务启动后状态仍为 ${serviceState()}`);
  return waitForMysql();
}

function portOpen(port = config.port) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(800);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });
}

async function health() {
  try {
    const response = await fetch(`http://127.0.0.1:${config.port}/api/health`, { signal: AbortSignal.timeout(3000) });
    const body = await response.json();
    return {
      ok: response.ok && body.code === 0 && body.data?.status === 'ok' && body.data?.database === 'connected',
      data: body.data,
      message: body.message || `HTTP ${response.status}`
    };
  } catch (error) {
    return { ok: false, message: msg(error) };
  }
}

async function waitForHealth(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await health();
    if (last.ok) return last;
    await sleep(500);
  }
  throw new Error(`后端在 ${timeoutMs / 1000} 秒内未通过健康检查：${last.message}；日志见 ${errLog}`);
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    return /node\.exe/i.test(exec('tasklist', ['/FI', `PID eq ${pid}`, '/NH']));
  } catch {
    return false;
  }
}

function readPid() {
  if (!existsSync(pidFile)) return null;
  const pid = Number(readFileSync(pidFile, 'utf8').trim());
  if (pidAlive(pid)) return pid;
  unlinkSync(pidFile);
  return null;
}

async function stopBackend() {
  const pid = readPid();
  if (!pid) {
    console.log('没有本脚本记录的运行中后端进程（手动启动的进程请自行 Ctrl+C 结束）');
    return;
  }
  try { process.kill(pid, 'SIGTERM'); } catch { /* 可能已退出 */ }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && pidAlive(pid)) await sleep(200);
  if (pidAlive(pid)) {
    exec('taskkill', ['/PID', String(pid), '/T', '/F']);
    await sleep(300);
  }
  unlinkSync(pidFile);
  console.log(pidAlive(pid) ? `PID ${pid} 仍未退出，请手动检查任务管理器` : `已停止后端 PID ${pid}`);
}

async function startBackend() {
  const current = await health();
  if (current.ok) {
    console.log(`后端已在运行：http://127.0.0.1:${config.port}（未重复启动）`);
    return;
  }
  if (await portOpen()) {
    throw new Error(`端口 ${config.port} 已被占用，但不是本系统后端；请先查清占用进程，不要强行启动`);
  }
  const stalePid = readPid();
  if (stalePid) await stopBackend();

  mkdirSync(runtimeDir, { recursive: true });
  const out = openSync(outLog, 'a');
  const err = openSync(errLog, 'a');
  const child = spawn(process.execPath, [path.join(root, 'backend', 'src', 'server.js')], {
    cwd: root,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, err]
  });
  closeSync(out);
  closeSync(err);
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  console.log(`后端已拉起：PID ${child.pid}；日志 ${outLog} / ${errLog}`);
  await waitForHealth();
  console.log(`健康检查通过：http://127.0.0.1:${config.port}/api/health`);
}

async function dbInfo() {
  const { connectionLimit, ...options } = config.db;
  const connection = await mysql.createConnection(options);
  try {
    const [[versionRow]] = await connection.query('SELECT VERSION() AS version');
    const [tableRows] = await connection.query(
      'SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = ?', [config.db.database]);
    return { version: versionRow.version, tables: Number(tableRows[0].total) };
  } finally {
    await connection.end();
  }
}

async function report(strict) {
  let ok = true;
  console.log('===== 统一部署状态 =====');
  console.log(`项目目录：${root}`);
  console.log(`Node：${process.version}；DATA_MODE：${config.mode}`);
  console.log(`后端地址：http://127.0.0.1:${config.port}`);
  console.log(`MySQL 进程（服务 ${service}）：${serviceState()}`);
  try {
    const info = await dbInfo();
    console.log(`数据库 ${config.db.database}：连接正常，MySQL ${info.version}，${info.tables} 张表`);
    if (info.tables < 14) {
      console.log('  警告：少于预期的 14 张表，请运行 npm run db:migrate 或 npm run db:init');
      ok = false;
    }
  } catch (error) {
    console.log(`数据库：连接失败 - ${msg(error)}`);
    ok = false;
  }
  const pid = readPid();
  console.log(`后端进程：${pid ? `PID ${pid}（本脚本启动）` : '未由本脚本启动'}`);
  const result = await health();
  console.log(`后端健康：${result.ok ? '正常' : `异常 - ${result.message}`}`);
  if (!result.ok) ok = false;
  if (strict && !ok) throw new Error('验收未通过，请按上面的提示修复后重试');
  return ok;
}

function findMysqldump() {
  const candidates = [
    process.env.MYSQLDUMP,
    'C:\\Program Files (x86)\\MySQL\\MySQL Server 5.5\\bin\\mysqldump.exe',
    'C:\\Program Files (x86)\\MySQL\\MySQL Server 5.7\\bin\\mysqldump.exe',
    'C:\\Program Files\\MySQL\\MySQL Server 5.7\\bin\\mysqldump.exe',
    'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqldump.exe'
  ].filter(Boolean);
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  try {
    const found = exec('where', ['mysqldump']).split(/\r?\n/).map(line => line.trim()).find(Boolean);
    if (found) return found;
  } catch { /* 继续报统一错误 */ }
  throw new Error('未找到 mysqldump.exe；请在 .env 增加一行 MYSQLDUMP=工具完整路径');
}

async function backup() {
  await ensureMysql();
  const executable = findMysqldump();
  mkdirSync(backupDir, { recursive: true });
  const now = new Date();
  const stamp = [
    now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'), '-',
    String(now.getHours()).padStart(2, '0'), String(now.getMinutes()).padStart(2, '0'), String(now.getSeconds()).padStart(2, '0')
  ].join('');
  const output = path.join(backupDir, `${config.db.database}-${stamp}.sql`);
  const defaultsFile = path.join(runtimeDir, 'mysqldump.cnf');
  const { database, connectionLimit, ...options } = config.db;
  writeFileSync(defaultsFile,
    `[client]\nuser=${options.user}\npassword=${options.password}\nhost=${options.host}\nport=${options.port}\n`, 'utf8');
  try {
    exec(executable, [
      `--defaults-extra-file=${defaultsFile}`,
      '--single-transaction', '--routines', '--triggers', '--default-character-set=utf8mb4',
      '--databases', database, `--result-file=${output}`
    ], { maxBuffer: 10 * 1024 * 1024 });
  } finally {
    if (existsSync(defaultsFile)) unlinkSync(defaultsFile);
  }
  console.log(`备份完成：${output}（${(statSync(output).size / 1024).toFixed(1)} KB）`);
}

const helpText = `用法：node deploy/unified.mjs <命令>
  start   启动 MySQL 服务（如未运行）并拉起后端，等待健康检查通过
  stop    停止由本脚本记录的后端进程（不停止 MySQL 服务）
  status  查看 MySQL、数据库、后端进程和健康状态
  check   同 status，但任一异常时返回失败码（用于演示前验收）
  backup  用 mysqldump 备份当前数据库到 .local-backups/deploy/
  help    显示本说明`;

async function main() {
  const command = (process.argv[2] || 'help').toLowerCase();
  if (command === 'help') {
    console.log(helpText);
    return;
  }
  preflight();
  if (command === 'start') {
    const version = await ensureMysql();
    console.log(`MySQL 就绪：${version}`);
    await startBackend();
  } else if (command === 'stop') {
    await stopBackend();
  } else if (command === 'status') {
    await report(false);
  } else if (command === 'check') {
    await report(true);
  } else if (command === 'backup') {
    await backup();
  } else {
    throw new Error(`未知命令 ${command}；可用：start | stop | status | check | backup | help`);
  }
}

main().catch(error => {
  console.error(`[失败] ${msg(error)}`);
  process.exitCode = 1;
});
