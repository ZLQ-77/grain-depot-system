> 2026-12-01更新：多库多仓、岗位隔离及备份还原以《一号交接-多库多仓与备份还原.md》和最新openapi.json为准。下文监测字段中的depot级接口仅用于旧数据兼容，不能冒充新仓房级业务。

# 最终开发接口约定

此文件与代码中的单一约定 backend/src/contracts/definitions.js 一起使用，替代此前的九表阶段接口约定。机器可读版本为 docs/openapi.json；修改定义后执行 npm run contracts:build。登录后 GET /api/openapi.json 可以读取同一份定义。

原三份第11组报告仍为主体，新增必做库存流水与最低库存预警，以及统计报表/导出、温湿度超限告警。现按老师新要求新增warehouse_id，管理武汉、宜昌、襄阳三个粮库及下属仓房。原粮库运行状态与粮情告警状态分开。

## 一致约定

- URL前缀/api，JSON字段snake_case；BIGINT编号必须是字符串，范围1至9223372036854775807。
- JSON响应为{code:0,message:"成功",data:...}。错误有非零code、message、data及request_id；字段错误在data.fields中。
- 401未登录/停用，403角色无权限，400字段错误，404对象或方法不存在，409业务冲突，422导出过多，501业务入口尚待实现。
- 除health/login外需要Authorization: Bearer <token>。登录及/auth/me的user.permissions是前端菜单依据；后端统一校验权限，不能只隐藏按钮。
- POST/PUT传application/json；不接受请求中任意额外字段。例如operator_user_id、updated_by由登录用户产生，前端不得提交。
- 数量单位吨，最多2位小数，建议传"12.50"；返回数值。价格预警按后续3号接口统一为元/吨，库存不混用kg。
- 时间必须是带时区的ISO8601，如2026-11-30T10:00:00+08:00；数据库DATETIME按北京时间。筛选[start_time,end_time)，end必须晚于start。
- page默认1，page_size默认20，范围1至100。返回items,total,page,page_size。未知查询字段、数组/重复参数返回400。
- 完整请求schema、必填项、枚举和响应字段见openapi.json的components.schemas。

## 权限矩阵

| 能力 | 系统管理员admin | 粮库管理员keeper | 调度员dispatcher |
| --- | --- | --- | --- |
| 读取业务/GIS/阈值/告警/报表，导出 | 是 | 是 | 是 |
| 用户与角色管理 | 是 | 否 | 否 |
| 粮库、品种维护 | 是 | 否 | 否 |
| 创建零余额库存组合 | 是 | 否 | 否 |
| 出入库登记 | 否 | 是 | 否 |
| 人工/模拟采集录入 | 否 | 是 | 否 |
| 库存最低值、温湿度上下限修改 | 是 | 否 | 否 |
| 车辆、路线维护 | 是 | 是 | 否 |

这里的admin不是“所有作业都能代替仓管员执行”。开发和演示时切换keeper登记出入库。角色变更和停用后，下次请求即读取当前用户状态，旧令牌不保留旧权限。002升级后仓管按所属粮库隔离；调度办理权限需管理员开通。

## 模块接口与负责人

| 地址 | 方法 | 负责人 | 当前状态 |
| --- | --- | --- | --- |
| /auth/login、/auth/me、/auth/logout | POST、GET、POST | 1号 | 已实现，登录/me包含permissions |
| /health、/meta/permissions、/openapi.json | GET | 1号 | 已实现 |
| /gis/overview | GET | 1号 | 原GIS聚合已实现；告警摘要后续联调 |
| /depots、/materials及/:id | GET/POST/PUT/DELETE | 2号 | GET只读已实现，写入口已实现 |
| /inventories、/inventories/:id | GET；集合POST | 2号 | GET已实现，POST创建零余额组合已实现 |
| /stock-flows、/stock-flows/:id | GET；集合POST | 2号 | 已挂载带权限/参数校验入口，已实现（001兼容接口） |
| /inventory-thresholds | GET | 2号 | 已实现（001兼容接口） |
| /inventory-thresholds/:inventory_id | PUT | 2号 | 已实现（001兼容接口） |
| /collections/iot、/weather、/locations及/:id | GET；集合POST | 3号 | 旧只读查询已实现，写入口已实现 |
| /collections/iot/simulate | POST | 3号 | 已实现（001兼容接口） |
| /vehicles、/routes及/:id | GET/POST/PUT/DELETE | 3号 | GET已实现，写入口已实现 |
| /monitoring/thresholds | GET | 3号 | 已实现（001兼容接口） |
| /monitoring/thresholds/:depot_id | PUT | 3号 | 已实现（001兼容接口） |
| /monitoring/latest | GET | 3号 | 已实现（001兼容接口） |
| /alarms、/alarms/:id | GET | 3号，库存事件由2号产生 | 已实现（001兼容接口） |
| /reports/inventory、/stock-flows、/alarms | GET | 6号 | 已实现（001兼容接口） |
| 上述三个/reports地址后加/export | GET | 6号 | 已实现（001兼容接口） |
| /users、/users/:id | GET/POST/PUT，具体见OpenAPI | 用户管理接手人 | 已有权限入口，已实现（001兼容接口） |

表中的简写均以/api为前缀。例如气象列表是/api/collections/weather，报表流水是/api/reports/stock-flows。库存禁止PUT直接改数量或DELETE；历史库存变化通过不可变流水记录。用户停用使用PUT，不提供物理删除接口。

## 2号请求与返回

POST /api/inventories传depot_id、warehouse_id、material_id和可选remark（旧页省略warehouse_id时兼容默认仓），初始数量为零；现有初始化数据作为期初余额保留。002后库存以(warehouse_id,material_id)唯一。不允许通过创建或编辑直接注入库存数量。

POST /api/stock-flows示例：
```json
{
  "inventory_id":"1",
  "flow_type":"out",
  "quantity":"12.50",
  "operation_time":"2026-11-30T10:00:00+08:00",
  "request_id":"flow-keeper-20261130-001",
  "remark":"课程演示出库"
}
```
request_id为8至64位字母数字下划线或连字符，前端每次新业务生成、重试沿用。相同request_id且相同业务返回原记录且不重复扣库，内容不同返回409。以当前登录用户为经办人；请求中不含operator_user_id。
成功data为StockFlow：flow_id、inventory_id、depot_id、material_id、flow_type、quantity、before_stock、after_stock、before_available、after_available、operation_time、operator_user_id、operator_name、request_id、remark、created_at。
流水筛选depot_id、material_id、flow_type、start_time、end_time及分页。

库存行锁/条件原子更新和流水写入使用同一连接同一事务；入库增加库存与可用量，出库同时扣减且不得超过可用量。storage_capacity随实物数量同步变更，不作为另一个任意可编辑数值。容量总和校验须避免并发超库容：统一先锁粮库行，再锁库存行。

PUT /api/inventory-thresholds/1：
```json
{"min_quantity":"1000.00"}
```
最低阈值按库存组合，不是一个粮库只设一个最低值。库存严格小于最低值触发，等于或高于解除；阈值改动后重新计算。未配置返回configured=false，不能默认为低库存。返回InventoryThreshold；列表可补depot_id、material_id及当前is_low。

## 3号请求与返回

POST /api/collections/iot：
```json
{"depot_id":"1","device_code":"S-WH-01","temperature":31.5,"humidity":72,"collect_time":"2026-11-30T10:00:00+08:00"}
```
temperature范围-60至100，humidity范围0至100。collect_time可省略，由后端按接收时间补填并记data_status=时间补填；提供却无效时400。未来超过5分钟拒绝。未知粮库拒绝404，不关闭外键也不伪造关联。原表允许NULL保留为未来异常暂存扩展，不影响本次拒绝策略。

POST /api/collections/iot/simulate：{"depot_id":"1","count":1}，count默认1、最多100。只生成模拟温湿度并实际落库，不提供任意强制告警参数。手动录入可用于边界验收。

PUT /api/monitoring/thresholds/1：
```json
{"temperature_min":5,"temperature_max":30,"humidity_min":30,"humidity_max":70}
```
上下限可相等但不能倒置。按depot_id设置，原传感器无品种归属，不假装实现按品种粮情监测。阈值是演示配置，不是行业标准。

GET /monitoring/latest返回MonitoringLatest分页列表：depot_id、latest_iot、threshold、temperature_status、humidity_status、is_stale、active_alarms。
状态normal/low/high/unconfigured/no_data/stale，不用运行状态字段表示告警。超过24小时标记stale；无有效数据或数据过期时不得自动清除历史活跃告警。
最新样本按collect_time、iot_id选择；迟到旧样本不得覆盖较新状态。温湿度分别产生事件。阈值修改后基于最新有效样本重新评估；事件保留触发时阈值快照。

告警kind=stock/temperature/humidity，status=active/recovered。返回Alarm字段见OpenAPI。同类别同对象只有一条活跃事件：stock:inventory_id、temperature:depot_id、humidity:depot_id作为active_key。正常恢复置active_key=NULL并填recovered_at；持续异常只更新latest_value、last_seen_at、last_sample_time，不反复新增。不得手动删除或把“已查看”当作恢复。
跨模块约定：2号产生/恢复stock事件，3号产生/恢复temperature和humidity事件；查询由3号统一提供，双方复用同一个告警service避免各写一套。

## 6号报表与导出

库存报表按depot_id、material_id及分页，返回InventoryReport；不接受时间区间，因为它是当前库存快照。流水报表接受上述字段加flow_type、start_time、end_time，返回FlowReport。告警报表接受上述告警筛选，返回AlarmReport。summary基于全部筛选结果，不能只算当前页。

**口径（9.5补充）：**
- 内部调拨不是对外采购或销售。按 t_business_flow_ref 登记并在 t_stock_flow.request_id 留痕的 `TRF-*-OUT`/`TRF-*-IN`（调拨发运/收货）、`STK-*-ADJ`（盘存调账）单独归类，禁止并入 `in_quantity`/`out_quantity`。对外进出量只统计普通出入库；内部量用 transfer_in_quantity、transfer_out_quantity、adjust_in_quantity、adjust_out_quantity、internal_in_quantity、internal_out_quantity 单独列示。明细行附 `business_category` 字段。
- 在途量 `in_transit_quantity` 直接复用2号 `GET /api/transfers?depot_id=` 的 `summary.in_transit_quantity`（即 `t_transfer.status='in_transit'` 汇总），6号不另写筛选SQL。
- 企业总库存 `total_quantity = stock_quantity + in_transit_quantity`；`stock_quantity` 仍是 `SUM(t_grain_inventory.stock_quantity)` 在库量，两者不可混淆。

导出使用相同查询逻辑，返回text/csv; charset=utf-8，UTF-8 BOM及Content-Disposition附件名称。导出不接受page/page_size，最多10000条，超限422；禁止静默截断。正确转义引号、逗号和换行，并处理文本公式注入。

固定CSV列：
- 库存：粮库编码、粮库名称、物资编码、物资名称、库存吨数、可用吨数、最低库存吨数、是否低库存、库存更新时间。
- 流水：流水编号、粮库名称、物资名称、类型、业务类别、数量吨数、变更前库存、变更后库存、业务时间、经办人、备注。
- 告警：事件编号、粮库名称、物资名称（环境告警留空）、类别、触发值、最新值、下限快照、上限快照、状态、触发时间、最近检测时间、恢复时间。

## 成员接入方式

统一权限是backend/src/shared/permissions.js中的allowPermissions；主应用contractGuard会对所有已登记接口先鉴权，再验字段。未知接口默认404，防止新接口漏权限。新增接口先登记definitions.js。
新模块路由放在各自master/collection/logistics下；2/3/6号接入正式handler时，在app.js里挂在extensionRoutes之前，或从extensionRoutes分离到各自模块。scaffold状态改成implemented后运行contracts:build。禁止把notImplemented改成返回空数组冒充业务完成。


## 五项接口细节定案

| 事项 | 最终约定 |
| --- | --- |
| 成功状态码 | 所有JSON成功请求统一HTTP 200，包括新增POST、更新和删除；不使用201或204。出入库首次与幂等重放均200，Idempotency-Replayed响应头分别为false/true。相同request_id不同内容或不同经办人409。 |
| storage_capacity | 已占用库容（吨），本阶段等于stock_quantity，由出入库赋为新库存数，不允许前端编辑。它不是分配上限。容量上限是粮库total_capacity；入库校验sum(stock_quantity)+入库量<=total_capacity。等于上限允许，减少总库容也不能小于已有库存。 |
| demo写入 | 除登录/退出之外，已登记业务写接口在鉴权、权限、参数检查通过后统一503，data.reason=DEMO_READ_ONLY；401/403/400优先。MySQL模式中未实现handler才是501。前端应提示切换MySQL，不能显示保存成功或库存不足。 |
| 测试归属 | 1号维护backend/test/api.test.js等框架共享测试，已经将demo POST /depots改成503，不再依赖永久501占位。2号提交CRUD/事务/幂等业务测试；3号提交采集告警测试；6号提交报表测试。共享测试变更由1号协调合并。 |
| 共用告警service | 固定backend/src/modules/alarms/service.js，由3号实现和维护，2号只调用。已提供buildActiveKey和syncAlarm(connection,event)固定入口，生命周期仍待实现，不能当作已完成。 |

- active_key格式：stock:<inventory_id>、temperature:<depot_id>、humidity:<depot_id>，仅通过buildActiveKey生成。
- syncAlarm的event包含kind、depot_id、可选inventory_id/source_iot_id、value、lower_limit、upper_limit、sample_time。数值及非空上下限用十进制字符串；sample_time用北京时间YYYY-MM-DD HH:mm:ss。
- stock只用最低值作为lower_limit，upper_limit为null；温湿度用各自上下限。未配置阈值不触发新事件。
- syncAlarm返回{action:created|updated|recovered|unchanged,alarm_id:string|null}。必须使用调用方已有事务连接，不自行connect/commit/rollback。2号在库存流水事务内调用，3号在采集/阈值事务内调用；3号先交付service，再合并2号调用。
- 幂等内容比较规范化的inventory_id、flow_type、两位quantity、同一时刻operation_time、remark（缺省等于空串）和登录经办人，忽略JSON字段顺序。重放返回原流水，不重复扣库。
