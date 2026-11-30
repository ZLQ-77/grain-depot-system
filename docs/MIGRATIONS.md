# 数据库升级与接手

## 当前结构

原9张表继续保留，新增4张业务表：
- t_stock_flow：出入库不可变流水，含前后库存/可用量、业务时间、经办人和唯一request_id。
- t_inventory_threshold：以inventory_id唯一的最低库存，保存修改人与时间。
- t_environment_threshold：以depot_id唯一的温湿度上下限，保存修改人与时间。
- t_alarm_event：库存/温度/湿度事件，保存触发阈值快照、最新值和采集时间、恢复记录，活跃active_key唯一。

另有t_schema_migration保存已执行版本、SHA256校验和与执行时间。总计13张业务表+1张迁移记录表=14张。
完整列类型、索引与外键见database/migrations/001_inventory_monitoring.sql，manifest.json用于自动核对结构。原表定义在schema.sql。

## 已有数据库

先停止业务写入，再运行：
```powershell
npm.cmd run db:migrate
npm.cmd run db:check
```

脚本从本地.env连接，先备份所有现有基础表，再新增表，不DROP/UPDATE/DELETE原表。原九表行数与内容指纹迁移前后核对一致。并发迁移由数据库命名锁阻止；重复执行校验版本、文件哈希、表列类型、索引及外键后跳过。
备份使用短期读锁保证同一快照，写请求会等待；迁移前后若有其他业务写入导致指纹变化，会报错要求核对，不能误称无损通过。大数据量/触发器/存储程序场景请使用mysqldump及专门运维流程，本工具用于当前课程原型。

备份在.local-backups中，包含账号哈希及业务数据，已经加入.gitignore，禁止上传。备份是可恢复SQL，用于恢复到新空库验证，不直接导入已有库；需要恢复时由1号先创建另一个空库，再通过mysql客户端导入并核对后决定切换.env。

MySQL5.5的DDL会隐式提交；迁移失败时可能留下部分新增表，但不会伪称全事务回滚。CREATE TABLE IF NOT EXISTS与结构核对支持修复问题后重试。已执行迁移文件不能改写，需要新建002版本追加。不要重新运行db:init或删除现有库。
MySQL5.5不可靠执行CHECK约束，因此正数、上下限及余额关系由业务层显式校验和事务保证；外键、唯一键由数据库保证。

## 新成员空数据库

配置.env后运行npm.cmd run db:init。初始化会创建原九表、种子账号、演示数据，并自动应用增量迁移。不要把根目录schema.sql当作包含全部扩展的独立建库文件；统一使用脚本。

不自动给现有库存设置默认阈值，也不伪造历史流水或历史告警。各成员测试时用管理员设置阈值，用仓管员登记新的出入库；现有库存视为期初余额。

## 验证

npm.cmd run test:mysql使用本机MySQL凭据创建grain_test_*与grain_restore_*临时库，验证迁移前后原表不变、重复迁移、外键、活跃告警唯一、流水幂等键、结构冲突及SQL备份恢复。最后只清理本次生成的两个测试库和测试备份，不修改grain_shield。
