# Grain Shield 粮库系统

以某民营粮油企业的武汉、宜昌、襄阳三个自营粮库为主体，采用企业—粮库—仓房—分品种库存层级。基于第11组三份报告，保留主数据、模拟采集、车辆路线与GIS，加入必做出入库/最低库存预警及统计导出、温湿度告警。Node.js 20+、Express、MySQL，前端原生HTML/CSS/JS。

## 启动

```powershell
npm.cmd ci
npm.cmd start
```

打开http://127.0.0.1:3000进入粮食安全展示首页，右侧登录后跳转到/console.html管理后台。MySQL模式可自助注册，默认角色为只读调度员；管理员可在用户管理中调整角色。注册需姓名、有效用户名、包含字母和数字的8至128位密码及一致的确认密码，重复用户名返回409，注册请求按IP限流。忘记密码请联系管理员重置，不提供虚构的短信或邮件找回。无.env时默认只读demo模式，admin/keeper/dispatcher的演示密码均为GrainDemo123!。

连接真实数据库：复制.env.example为.env并填写DB_HOST、DB_PORT、DB_USER、DB_PASSWORD、DB_NAME，设置SEED_PASSWORD（新建账号密码，至少8位）。已有.env不要覆盖。真实账号密码取初始化时配置，不一定与演示密码相同。

- 空数据库：npm.cmd run db:init，自动创建九张基础表、四张扩展表和迁移记录。
- 已有数据库：npm.cmd run db:migrate，不重建库；迁移前自动备份。
- 检查：npm.cmd run db:check，002升级后通常为24张系统表。
- 设置DATA_MODE=mysql后启动；数据库失败不会静默退回demo。

## 002基础工程与组员接入

先阅读[1号交接文档](docs/一号交接-多库多仓与备份还原.md)。已有库停服务后执行db:migrate，先备份再迁移；不重复db:init。仓房、按库隔离、备份还原后端已实现，盘存调拨及真实风险API仍由2/3号接手。新注册调度账号默认只读，管理员可开通调拨权限。只读demo保留旧阶段测试样本，最终三库演示使用升级后的MySQL。

## 组员开工入口

- [最终接口与权限](docs/CONTRACT.md)：地址、请求字段、返回值、边界和三角色矩阵。
- [OpenAPI JSON](docs/openapi.json)：可导入支持OpenAPI的接口工具；代码源为backend/src/contracts/definitions.js。
- [数据库迁移](docs/MIGRATIONS.md)：新增表、保留数据、重试和本地备份。
- [最终分工](docs/COLLABORATION.md)：七人目录、交接及验收。
- [需求补充](docs/REQUIREMENTS-ADDENDUM.md)：老师必做与两项加分范围。

## 已完成的1号基础

后端骨架、九表和四表增量迁移、备份与数据核对、登录与统一权限、所有模块的接口约定与字段校验、原GIS聚合、只读列表、前端联调入口、基础及真实MySQL迁移测试。登录及GET /api/auth/me返回permissions，GET /api/meta/permissions也可查询当前权限。

新业务接口已经挂载但返回501，2/3/6号仍需实现出入库事务、阈值/告警生命周期、报表和导出。用户管理仅有权限入口，完整CRUD需继续接入。正式业务页面由4/5/6号完成。代码有需求和接口约定不等同于功能已验收。

关键权限：admin维护用户/主数据/阈值，keeper登记出入库及采集，dispatcher只读。不要用admin演示仓管员出入库。库存不能PUT直接改数量；原种子库存视为期初余额，后续变更写不可变流水。

本阶段保留现有depot_id作为库存管理单元，不新增另一层仓房。示例点位为城市附近近似WGS84坐标，粮库名称、库存、车辆和路线虚构；路线是示意线，非导航路径。真实GIS坐标适配由6号负责。

## 修改与测试

```powershell
npm.cmd run contracts:build
npm.cmd test
npm.cmd run test:mysql
npm.cmd run check
```

test:mysql仅创建和清理本次生成的临时测试库，需要本地MySQL凭据，不修改grain_shield。已有后端需Ctrl+C后重新npm.cmd start，再重新登录。

.env、node_modules、.local-backups不会提交。备份包含账号哈希和业务数据，不要手动上传。Git推送另行由组长通过GitHub Desktop操作。
哈哈哈哈哈