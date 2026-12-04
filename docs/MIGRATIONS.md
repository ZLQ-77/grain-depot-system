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

## 3号新增：003_external_risks.sql（真实数据与统一风险）

新增3张表，不修改001/002已执行版本：
- t_market_price：粮价记录（含来源、基准价、采集时间，按 depot+material+time 唯一）。
- t_external_snapshot：外部API上一次成功快照（失败降级时读取，绝不伪造实时值）。
- t_risk_event：统一风险事件（粮价/天气/路况，active_key 唯一）。

迁移由1号审核并在统一环境执行；正式库迁移须在独立测试库六类验收通过后进行。禁止连接正式库做破坏性测试。测试库使用同一MySQL实例下独立命名的数据库。

### 3号新增：004_market_price_audit.sql（粮价公开报价审核录入）
按组长2026-12-02口径，粮价改为"公开报价＋审核录入"，不接实时API。增量 ALTER t_market_price，不修改003已建表：新增品种/等级/价格类型/地区/原文链接/报价日期/审核状态/可比序列键/上一有效报价基准等字段，并建可比序列与审核状态索引。
- 前提：003 执行后再执行 004（004 依赖 t_market_price）。
- 迁移由1号审核并在统一环境执行；正式库须在独立测试库验收通过后执行。

### 3号交付配置项（放服务器 .env，密钥不入库）
详见 docs/EXTERNAL_DATA_SOURCES.md。关键项：
- TRAFFIC_API_KEY（高德路径规划2.0 Web服务Key，由1号申请；未取得前接口降级为 available=false）
- TRAFFIC_API_BASE=https://restapi.amap.com/v5/direction/driving（可选覆盖）
- WEATHER_API_BASE（可选覆盖；天气无需密钥）
- PRICE_ALERT_RATE=0.05（项目默认业务参数，非老师/行业标准）
- 粮价本轮审核录入，无实时API令牌配置。

### 3号测试命令与结果（demo模式，无需数据库）
在仓库根目录执行：
```
node --test backend/test/*.test.js
npm run contracts:build   # 契约变更后需重新生成 docs/openapi.json
```
本次改动后结果：93 项通过、0 失败（含事务回滚、历史补录、未来时间、粮价口径、仓房汇总、路况适配等专项测试）。
真实MySQL事务/并发/跨库越权/六类验收需在独立测试库执行，当前demo模式写操作按既定设计返回503，不能替代真实库验收。

### 2026-12-02 整合修整后的统一升级入口

拉取后运行 `npm.cmd run db:migrate`，再重启后端。不要对现有库重新 db:init，也不要手工重复执行004的ALTER SQL。新库仍可用db:init。升级入口先备份，依次调用兼容迁移、三点位多仓、盘存调拨审计和报价审核升级。

004由backend/scripts/market-upgrade.js逐列检查补齐，兼容旧SQL部分执行。全国报价允许空粮库，无可比基准允许空基准/涨跌幅。报价指纹替代原粮库/品种/时间唯一约束，保留粮库外键索引，允许一份周报录入不同品种等级。仓房告警补充warehouse_id。旧无来源或报价日期记录保留为待审核。

MySQL5.5已实测；8.0元数据兼容已有处理，但本轮未实机复验。

### 005 岗位注册申请

运行npm.cmd run db:migrate，会在自动备份后创建t_user_registration并核对列结构；新库db:init同样包含本次升级。原用户和业务记录不变。申请岗位与实际角色分开保存，管理员通过POST /api/users/{id}/review一次完成审核、所属粮库/调拨权限分配及审核记录。历史待审核账号无申请记录时仍走原管理员维护流程。


## 006：车辆运输与定位模拟基础

通过 npm.cmd run db:gps:migrate 独立升级，或由 db:migrate / db:init 顺序调用。独立升级前自动生成SQL备份；版本与校验值记录在 t_foundation_migration。新增 t_transport_task、t_gps_simulation、t_vehicle_tracking_alarm，并为 t_vehicle_location 增补来源与业务关联字段、唯一约束和复合外键。旧定位时间和原业务数据不覆盖，来源默认为LEGACY。

SQL和结构JSON组成006校验内容，已执行后不要直接改写。迁移核对列类型/可空/默认值、索引唯一性/顺序/前缀、外键映射及InnoDB；大小写和整数显示宽度做兼容，unsigned与精度不忽略。DDL失败后检查部分结构再重试，不重建正式数据库。

GPS开关默认关闭，业务接口仍由2、3号接入，详情见 [GPS_HANDOFF.md](GPS_HANDOFF.md)。升级前的可视化备份结构与升级后不同，不能直接覆盖恢复；保留自动生成的SQL用于新库恢复。


## 007：车辆归属与登记驻库

新增t_vehicle_depot，记录所属粮库、当前驻库及资料维护人；登记驻库不代表GPS定位。db:migrate会升级结构；新库db:init同时配置演示车辆。已有库显式运行npm.cmd run db:vehicles:setup，会先备份、检查007结构，并为武汉、宜昌、襄阳各配置30吨和40吨演示车辆各15辆；重复执行不覆盖旧车或重复插入同名演示车。

旧两辆示例车、历史定位、原调拨单和库存保留。没有明确归属的旧车显示待配置，不根据历史坐标猜归属。实际使用车辆由管理员在车辆管理页维护真实资料。

车辆绑定草稿后即占用；发运时当前驻库置空并显示运输中；人工收货后当前驻库更新至目标粮库、释放占用，所属粮库不变；取消草稿不移动驻库。后端检查载重、当前驻库和占用，绑定500吨调拨不能通过虚增演示车载重绕过；008升级后支持一单多车，按车型和数量配载，逐车校验额定载重。

本次独立测试覆盖每库两车、配置幂等、跨库权限、超载、占用、发运/收货/返程；旧迁移和GPS运输流程保持兼容。已执行的007 SQL不得改写，后续变更另加迁移。

## 008：一单多车配载

负责人升级：先停止后端，运行 npm.cmd run db:migrate（含008），再运行 npm.cmd run db:vehicles:setup 补足三库车队，最后启动后端。只升级配载可运行 npm.cmd run db:transport:migrate。命令会备份，重复执行核验结构；不得修改已执行的006、007 SQL。007车辆配置默认每库30吨、40吨各15辆，共90辆明确标识的演示车；保留原车及原位置状态，不虚构真实车牌、电话、GPS。

008新增 t_transport_plan、t_transport_task_load，将原任务 transfer_id 唯一索引替换成普通索引。保留 task_id 与GPS外键，对原单车任务回填配载计划和每车装载量，库存、调拨量和历史时间不改。MySQL DDL无法整体回滚，若中途失败保持停服并用 db:transport:migrate 检查重试；不要运行 db:init 清空已有库。

POST /api/transport-plans：transfer_id、route_id、request_id，groups 为 vehicle_type、capacity、count 数组。仅具 transport:assign 的调度人员能配车。选择调出库当前驻库空闲车辆，自动分配具体车牌，整批事务提交；数量不足、运力不足、封闭路线、占用冲突均拒绝。同请求同内容返回200且 Idempotency-Replayed=true；不同内容返回409。最多10组/50辆，相同车型和载重合并一组。旧 /transport-tasks 单车入口仍兼容。

每辆车一个 task_id、独立配载量与GPS任务。任务 quantity 现在表示本车装载量，transfer_quantity 表示整单数量，plan_id 关联车队；地图和调拨页按 transfer_id 分组。发运、收货按整单一次性扣增库存，收货前须人工核验全部车辆到货，本次不实现部分车分批入库。模拟到达不自动收货。取消草稿释放全部车辆；收货后车辆当前驻库移至目标库、所属库不变。GPS默认最多20个活动模拟，可配置，始终标注模拟来源。

独立验收：npm.cmd test；npm.cmd run test:mysql。mysql-transport-fleet.test.js 覆盖500吨13车、混合车型、并发幂等、运力/数量不足、占车、故障回滚、GPS按单车载量启动、整单库存及在途汇总、收货释放和取消。可选 FLEET_PLAYWRIGHT_MODULE 指向本机 playwright-core/index.mjs，额外使用Edge验证真实页面配车和提交；未安装时不影响常规测试。
