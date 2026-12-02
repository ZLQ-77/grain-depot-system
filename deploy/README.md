# 后端 + MySQL 本机统一部署（组长操作手册）

## 1. 先理解“统一部署”在这里指什么

不是把代码重新搬一次家，而是把**两个原本各自为政的进程**纳入同一套操作入口：

- MySQL 服务（本机 `MySQL` 服务，`mysqld.exe`）
- Node 后端（`backend/src/server.js`，默认 3000 端口）

统一之后，组员只需要记 5 个动作：启动、查看状态、演示前验收、停止、备份。核心脚本是 `deploy/unified.mjs`；**仓库根目录有中文命名的双击入口**（`统一部署-启动.cmd` 等），`deploy/` 目录里另有英文同名入口，两者调用同一套逻辑。

> 根目录原来的 `启动粮库系统.cmd` 是前台启动，关掉窗口服务就没了，也没有健康检查。新的 `统一部署-启动.cmd` 会后台拉起、记录 PID、等健康接口通过才算成功。旧脚本可以先留着做调试用。

## 2. 组长第一次配置（只做一次）

1. 确认依赖已装：`npm ci`（Node 20+）。
2. 确认根目录 `.env` 的关键项：

   ```ini
   DATA_MODE=mysql
   HOST=0.0.0.0
   PORT=3000
   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=你的本机MySQL密码
   DB_NAME=grain_shield
   SEED_PASSWORD=至少8位，仅首次建库用
   CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
   ```

   `.env` 不提交 Git。组员需要连同一个库时，由你私下分发填写好的 `.env`，不要贴到群聊或提交记录里。

3. 按数据库情况二选一，**不要两条都做**：

   - 已有 `grain_shield` 库：`npm run db:migrate` → `npm run db:check`（应显示 14 张表）。
   - 全新空库：`npm run db:init`（会自动建表、种子账号 3 个、并应用迁移）。

4. 试跑一次根目录的 `统一部署-状态.cmd`，看到“MySQL 进程 RUNNING / 数据库 14 张表 / 后端健康 正常”即可。

## 3. 日常五个动作

| 操作 | 命令（在仓库根目录） | 根目录双击入口 | 做什么 |
| --- | --- | --- | --- |
| 启动 | `node deploy/unified.mjs start` | `统一部署-启动.cmd` | 必要时启动 MySQL 服务 → 等 MySQL 可连 → 拉起后端 → 等 `/api/health` 通过；已在运行则不会重复启动 |
| 状态 | `node deploy/unified.mjs status` | `统一部署-状态.cmd` | 打印进程、数据库版本、表数量、后端健康 |
| 验收 | `node deploy/unified.mjs check` | `统一部署-验收.cmd` | 同 status，但任一项异常返回失败码，适合演示前跑 |
| 停止 | `node deploy/unified.mjs stop` | `统一部署-停止.cmd` | 停止由脚本启动的后端进程；不会动 MySQL 服务，不会误杀手动启动的后端 |
| 备份 | `node deploy/unified.mjs backup` | `统一部署-备份.cmd` | `mysqldump` 导出到 `.local-backups/deploy/库名-时间戳.sql` |

如果看不到这些文件，在文件夹里按 F5 刷新；英文同名入口仍在 `deploy/` 子目录中。

备份目录和 `deploy/.runtime/`（PID、日志、临时凭据文件）都已在 `.gitignore` 中，不会被提交。备份里含账号密码哈希和业务数据，不要外传。

## 4. 组员怎么拿到同一套环境

1. `git clone` 后进入仓库根目录。
2. 从组长处拿到 `.env` 放到根目录（或按第 2 节自建）。
3. `npm ci`。
4. 已有库跳过建库；只跑根目录的 `统一部署-启动.cmd`。
5. 浏览器打开 `http://127.0.0.1:3000`，用 `.env` 里 `SEED_PASSWORD` 对应的账号登录（不是演示密码 `GrainDemo123!`，那个只在 demo 模式有效）。

## 5. 演示前验收清单

- `deploy/check.cmd` 全绿，`/api/health` 返回 `database: connected`。
- 三个角色分别登录：admin 维护主数据/阈值，keeper 登记出入库，dispatcher 只读；越权返回 403。
- 做一次入库 + 出库，核对库存余额与 `t_stock_flow` 流水同事务。
- 跑 `deploy/stop.cmd` 再 `deploy/start.cmd`，重新登录后业务数据仍在（重启持久化验收）。
- 演示前先 `deploy/backup.cmd` 留一份 SQL 备份。

## 6. 常见问题

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `DATA_MODE=demo` 报错 | `.env` 没改成 mysql | 改 `DATA_MODE=mysql` 后重跑 start |
| 提示无法启动 MySQL 服务 | `net start` 需要管理员权限 | 用管理员身份打开终端重试，或先手动 `net start MySQL` |
| 提示找不到服务 | 服务名不是 `MySQL` | 在 `.env` 加一行 `MYSQL_SERVICE=实际服务名` |
| 端口被占用但不是本系统后端 | 3000 被别的程序占用 | 关掉占用程序，或改 `.env` 的 `PORT` 后重跑 |
| 表数量少于 14 | 迁移没做或建库失败 | 已有库跑 `npm run db:migrate`；空库跑 `npm run db:init`，不要混用 |
| 后端拉起后健康检查失败 | 后端启动异常 | 看 `deploy/.runtime/backend.err.log` |
| 找不到 mysqldump | 工具不在常见路径 | `.env` 加 `MYSQLDUMP=C:\...\mysqldump.exe` |
| 登录失败 | 用了 demo 模式密码 | MySQL 模式用 `SEED_PASSWORD` 初始化时的密码 |

## 7. 什么时候再升级到容器化

如果老师明确要求“一条命令在任何机器跑起来”或要部署到 Linux 服务器，再做 Docker Compose：后端写 Dockerfile，MySQL 用官方镜像 + 数据卷，`docker compose up -d`，首次用一次性 init 容器跑 `npm run db:init`。本机方案的数据可用第 3 节的备份导入容器。现在不做这一步，是因为本机没有 Docker，强行引入会增加安装和数据迁移两个不必要的风险点。

## 2026-12-02 收尾后的账号分离

不要向组员分发.env。组员访问统一后端网址，用系统账号登录。公开注册账号须先由管理员审核。

初始化/升级后运行node backend/scripts/setup-app-user.js，将业务连接改为仅有当前库CRUD权限的grain_app。管理员配置仅保存在本机.env.admin（Git忽略）。db:migrate、db:init及test:mysql入口自动加载该本机管理配置；正常业务服务只加载.env。

项目演示阈值补齐命令：node backend/scripts/configure-monitoring.js --apply-project-defaults，仅补缺失配置，不作为行业保管标准。验收记录见docs/CLOSEOUT_ACCEPTANCE_2026-12-02.md。
