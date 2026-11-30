> 2026-11-30 范围更新：必做验收及新增统计导出、温湿度告警，以 docs/REQUIREMENTS-ADDENDUM.md 为准。本文原有分工、权限和“预警后续实现”描述发生冲突时，以补充约定为准。新增业务尚待实现。

# Grain Shield 粮库系统

根据第11组最新综合报告搭建：主数据管理、模拟数据采集、GIS数据展示。技术栈为 Node.js 20+、Express、MySQL、原生 HTML/CSS/JS。

## 快速启动

在 VS Code 中打开本仓库文件夹，在终端执行：

```powershell
npm.cmd install
npm.cmd start
```

打开 http://127.0.0.1:3000 。默认是只读演示模式，无需配置数据库。账号为 admin / keeper / dispatcher，演示密码均为 `GrainDemo123!`。页面和接口会明确标注数据模式。

## 连接 MySQL

```powershell
Copy-Item .env.example .env
```

修改 .env 的 DB_HOST、DB_PORT、DB_USER、DB_PASSWORD、DB_NAME、SEED_PASSWORD（至少8位）。使用专用于课程项目的空数据库名，执行：

```powershell
npm.cmd run db:init
npm.cmd run db:check
```

初始化会创建九张表及示例数据，创建 admin、keeper、dispatcher 三个账号，密码取自 SEED_PASSWORD。设置 DATA_MODE=mysql 后重新启动。数据库连接失败时服务会停止，不会静默改用模拟数据。初始化遇到已有表会拒绝继续，不删除现有数据。

## 当前完成范围

- 1号基础工程、数据库DDL及初始化脚本、环境配置、统一错误响应、健康检查。
- 三角色登录、令牌鉴权、退出及后端角色检查。会话保存在单进程内存，服务重启后需要重新登录。
- GET /api/gis/overview：粮库点位、分品种库存汇总、最新粮情、地区气象、最新车辆定位及示意路线。
- 各模块只读列表、详情供联调，业务写接口返回501，明确留给2/3号实现。
- 基础联调页面供4/5/6号接手；不等同于正式GIS地图和完整管理页面。

本阶段按最新报告使用九张表，不沿用先前六表草案。出入库流水、阈值告警不是本次九表报告的实现内容；若小组决定增加，应先更新模型和接口约定。

示例粮库点位取城市附近的近似位置，坐标声明为WGS84，名称、库存、车辆和路线均为虚构数据，不是实际储备粮库资料。高德/百度接入时由6号统一处理坐标系统。路线是起终点示意连线，不代表实际道路。

## 目录与接手

- backend/src/modules/master：2号，粮库/物资/库存写接口。
- backend/src/modules/collection、logistics：3号，采集/车辆/路线写接口。
- frontend：4/5/6号，正式页面和地图；api.js是公共请求入口。
- database：负责人维护表结构，其他人不自行改表。
- docs/CONTRACT.md：接口和字段约定。
- docs/COLLABORATION.md：Git分支、人员边界和联调节点。

## 验证

```powershell
npm.cmd test
npm.cmd run check
```

真实MySQL验证需要本机可连接的数据库配置。demo测试通过不代表MySQL已建库或SQL已执行。
