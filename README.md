# Grain Shield 粮库管理系统

面向某民营粮油企业的武汉、宜昌、襄阳三个自营粮库，实现基础资料、仓房库存、出入库、盘存调拨、粮情监测、风险预警、运输配载与定位模拟、GIS展示、统计导出及备份还原。

## 运行环境

Node.js 20及以上、npm、MySQL。后端为Node.js + Express，数据库为MySQL，前端为原生HTML/CSS/JavaScript和Leaflet。网页与API由同一个后端提供。

## 首次运行

1. 在项目根目录执行 npm.cmd ci 安装依赖。
2. 仅查看只读演示：不创建.env，执行 npm.cmd start，打开 http://127.0.0.1:3000 。演示账号admin、keeper、dispatcher的密码为GrainDemo123!；演示模式不支持写入。
3. 验收完整业务：复制.env.example为.env，设置DATA_MODE=mysql、DB_HOST、DB_PORT、DB_USER、DB_PASSWORD、DB_NAME及SEED_PASSWORD。MySQL账号密码由运行者本机配置，SEED_PASSWORD为初始化系统账号的密码，二者不同。
4. 新数据库执行 npm.cmd run db:init；已有数据库先备份再执行 npm.cmd run db:migrate，禁止重复初始化已有库。
5. 执行 npm.cmd run db:check 检查连接，再执行 npm.cmd start，或双击“启动粮库系统.cmd”。前台启动时保留终端窗口。
6. 进入首页右侧登录；控制台地址为 http://127.0.0.1:3000/console.html 。不要直接双击HTML或使用静态预览打开业务页面。

已有库需要补充演示车队时执行 npm.cmd run db:vehicles:setup。每个粮库默认配置30吨、40吨演示车辆各15辆；重复执行不重置原车状态。500吨调拨可安排13辆40吨车，多车分别配载，发运和收货仍按整单核算。

## 账号与权限

系统管理员维护账号、权限及授权范围内的系统资料；粮库管理员按所属粮库办理仓储业务；获授权调度员安排调拨、配载及定位模拟。实际操作以服务端权限校验为准。真实数据库账号密码取初始化配置，不能把演示密码当作通用密码。新注册账号权限受限，由管理员授权。

## 外部接口与定位

高德服务密钥仅配置在服务器.env，未配置或请求失败时明确显示不可用。天气、路况展示来源与更新时间；人工封闭状态优先。粮价采用公开报价审核录入。GPS为基于道路规划的轨迹模拟，需显式开启并发运后启动，不代表接入真实车载硬件；模拟到达不会自动收货。种子点位、车辆及业务数据用于课程演示。

## 验证命令

- npm.cmd test：单元测试。
- npm.cmd run test:mysql：独立临时数据库集成测试，需要具有创建和删除测试库权限的本机数据库账号；测试不修改正式业务库。
- npm.cmd run check：基础语法检查。
- npm.cmd run contracts:build：重新生成OpenAPI。

## 目录

- backend/src：后端接口与业务逻辑。
- backend/scripts：初始化、迁移、启动和测试工具。
- backend/test、backend/integration：单元和数据库集成测试。
- database：建表、种子数据及增量迁移。
- frontend：前端页面、样式、脚本和本地资源。
- deploy：可选统一部署工具，详见deploy/README.md。
- docs：接口契约、迁移与功能验收说明。

提交包不包含.env、.env.admin、node_modules、Git记录、本机备份或运行日志。收到代码后先安装依赖，再按上述步骤配置数据库。数据库连接失败时系统不会静默降级为演示模式。

## 本机统一访问

双击根目录“统一部署-启动.cmd”可后台启动共享服务。本机访问http://127.0.0.1:3000；同网络组员访问http://ZHENGLIQI:3000（主机名需可解析，防火墙需允许）。所有人使用服务器同一MySQL数据库中的账号，不需要在各自电脑启动项目，也不需要取得数据库密码。保持服务器电脑开机且不休眠。
