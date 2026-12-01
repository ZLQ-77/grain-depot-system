# 测试归属

1号维护api.test.js、framework.test.js、contracts-permissions.test.js及MySQL迁移测试，负责统一行为：200成功响应、鉴权、403权限、400输入、503只读demo、路由契约和数据库结构。不要两个成员同时修改这些共享文件。

2号新增库存/出入库模块测试；3号新增采集/温湿度/告警测试，并接手alarm-contract.test.js中的告警服务约定；6号新增报表/CSV测试；7号根据测试场景补验收记录及跨模块回归。实现新业务时，业务负责人在同一PR更新definitions.js对应state并提交自己的测试，1号审核后合并。

不再把demo写接口永久断言为501：正确授权和有效参数下，demo写接口始终503。501仅表示真实数据库模式中尚未实现的handler。用户管理与统计导出已实现，不再断言其GET返回501。用户管理真实MySQL测试见backend/integration/mysql-users.test.js。

业务成功（包含新增POST）统一200。出入库首次成功和幂等重放均200，通过Idempotency-Replayed响应头false/true区分。相同request_id不同内容409。用模块测试验证真实行为，不要仅放宽框架断言让它“通过”。

业务测试在独立临时库中执行，不针对已有grain_shield做出入库或清表。MySQL迁移测试由npm run test:mysql单独运行。
