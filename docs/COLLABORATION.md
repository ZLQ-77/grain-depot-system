# 最终七人开发交接

开工依据：docs/CONTRACT.md、docs/openapi.json、database/migrations目录。数据库与权限口径已统一，原三份报告仍为主体，新增功能见REQUIREMENTS-ADDENDUM.md。

| 人员 | 主目录 | 交付 |
| --- | --- | --- |
| 1号 | shared、contracts、auth、gis、database、scripts | 架构、迁移、权限、接口、合并与部署联调 |
| 2号 | modules/master | 管理员主数据、零余额库存组合、仓管员出入库事务、最低阈值、stock告警 |
| 3号 | modules/collection、logistics及新增monitoring/alarms | 模拟采集、物流、温湿度阈值及告警，统一告警查询 |
| 4号 | frontend/pages/master及公共布局 | 主数据、库存、出入库、用户管理及库存阈值页面；公共请求入口 |
| 5号 | frontend/pages/collection、logistics | 采集、物流、温湿度、阈值、告警页面 |
| 6号 | frontend/pages/gis及新增reports模块 | GIS、统计接口/报表页面/CSV，复用2/3号查询 |
| 7号 | 测试与验收文档 | 边界、权限、事务、告警、导出、重启持久化验收与录屏 |

2号交付给4号，3号交付给5号；1号GIS聚合给6号；2/3号共享查询给6号。4/5/6号复用frontend/shared/api.js和user.permissions，不另建鉴权逻辑。
用户管理目前保留权限入口，具体业务由1号协调4号实现；不可误认为已有完整用户CRUD。
已挂载的scaffold接口正确请求返回501，越权403，非法输入400；这些都是框架状态，不算业务验收通过。

## Git与启动

从main创建feature/member2-master等个人分支。PR由1号运行测试后合并，每天集成；不要多人同时改schema、app、contracts、公共请求入口。不提交.env、node_modules和.local-backups。
已有库先npm run db:migrate，新库npm run db:init；npm start前确认.env的DATA_MODE。修改后重启后端（Ctrl+C，再npm.cmd start），原会话内存清空需重新登录。

## 四天节点

第1天表/接口/权限冻结并启动；第2天必做流程闭环；第3天接GIS、统计导出、温湿度告警，晚上冻结；第4天修复、回归、部署、演示录屏。

## 必须保留的验收

出入库余额和流水同事务；非法数量、库存不足、重复请求；管理员/仓管员/调度员越权；
最低库存边界与补货解除；温湿度边界、持续超限去重、恢复和迟到数据；
导出全筛选结果、中文/引号/公式文本、超过上限；重启后MySQL业务数据仍在。
