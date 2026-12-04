# 2号交接：主数据、库存、出入库与最低库存预警

适用对象：4号（页面）、6号（报表/导出）、7号（验收）。口径以 `docs/CONTRACT.md` 和 `docs/openapi.json` 为准，本文件只补充“怎么调、怎么报错”。

## 一、我交付的 12 个接口

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | /api/depots | master:write | 新增粮库，编码唯一 |
| PUT | /api/depots/{id} | master:write | 全量修改，总容量不得小于已占用 |
| DELETE | /api/depots/{id} | master:write | 有库存/路线/采集/告警/阈值时 409 |
| POST | /api/materials | master:write | 新增品种，编码唯一 |
| PUT | /api/materials/{id} | master:write | 全量修改 |
| DELETE | /api/materials/{id} | master:write | 有库存记录时 409 |
| POST | /api/inventories | inventory:initialize | 建零余额库存组合，禁止注入数量 |
| GET | /api/stock-flows | stock-flow:read | 流水分页查询 |
| GET | /api/stock-flows/{id} | stock-flow:read | 流水详情 |
| POST | /api/stock-flows | stock-flow:create | 出入库登记（仓管员） |
| GET | /api/inventory-thresholds | threshold:read | 阈值列表，未配置也返回 |
| PUT | /api/inventory-thresholds/{inventory_id} | threshold:write | 设置最低库存，立即重算告警 |

写接口在 `DATA_MODE=demo` 下由统一 `contractGuard` 返回 **503**，`data.reason=DEMO_READ_ONLY`（鉴权、权限、参数校验优先，分别返回 401/403/400）。MySQL 模式下才执行业务。**POST 一律返回 200**，不返回 201。

## 二、出入库请求与响应

请求：

```json
{
  "inventory_id": "1",
  "flow_type": "out",
  "quantity": "12.50",
  "operation_time": "2026-11-30T10:00:00+08:00",
  "request_id": "flow-keeper-20261130-001",
  "remark": "课程演示出库"
}
```

响应（首次 `Idempotency-Replayed: false`，重放 `true`）：

```json
{
  "code": 0, "message": "成功",
  "data": {
    "flow_id": "1", "inventory_id": "1", "depot_id": "1", "material_id": "1",
    "flow_type": "out", "quantity": 12.5,
    "before_stock": 8000, "after_stock": 7987.5,
    "before_available": 7600, "after_available": 7587.5,
    "operation_time": "2026-11-30T02:00:00.000Z",
    "operator_user_id": "2", "operator_name": "粮库管理员",
    "request_id": "flow-keeper-20261130-001", "remark": "课程演示出库",
    "created_at": "2026-11-30T07:05:12.000Z"
  }
}
```

**`request_id` 由前端生成**：8–64 位 `[A-Za-z0-9_-]`。每次新业务生成一个，网络超时重试时**沿用同一个**。

幂等内容比较口径（全部一致才算重放，返回原流水且不重复扣库）：

- `inventory_id`、`flow_type`、两位小数的 `quantity`
- `operation_time` 的**同一时刻**（`+08:00` 与 `Z` 表示同一时刻视为相同）
- `remark`（缺省等于空串）
- **登录经办人**（请求里不能传 `operator_user_id`，取 token 用户）

任一项不同 → **409**。

## 三、错误码与前端提示

| 状态 | 场景 | 建议提示 |
| --- | --- | --- |
| 400 | 字段缺失/格式错，`data.fields` 指出字段 | 按字段标红 |
| 403 | 角色无权（如管理员登记出入库） | 提示切换仓管员账号 |
| 404 | 粮库/物资/库存/流水不存在 | 刷新列表 |
| 409 | 编码重复、库存不足、超库容、request_id 冲突、删除被引用 | 直接显示 `message` |
| 503 | demo 模式写入 | 提示后端需 `DATA_MODE=mysql` |

409 的 `message` 已经是可直接展示的中文，例如“可用库存不足：当前可用 7600 吨，申请出库 8000 吨”。

## 四、4号必须知道的五个约束

1. **库存没有 PUT/DELETE**。数量只能通过出入库流水改变，不要做“直接改库存”的表单，该路径返回 404。
2. **库存组合 = 粮库 × 品种**，同一组合只能有一条。第一次入库前必须先 `POST /api/inventories` 建零余额行，否则没有 `inventory_id` 可用。
3. **`storage_capacity` 是已占用库容，不是分配上限**。出入库后它等于新库存数，由后端赋值，**表单里不要给用户编辑**；容量上限是粮库的 `total_capacity`，入库校验 `SUM(stock_quantity) + 入库量 <= total_capacity`，等于上限允许。
4. **列表字段名是 snake_case**，ID 全是字符串，数量是数字（吨，最多两位小数）。时间返回带时区 ISO8601，展示时自行 `new Date(x).toLocaleString()`。
5. **`available_quantity` 是冗余字段，不要单独展示**。系统没有预留/冻结机制（草稿单不占库存，见 9.3），该值与 `stock_quantity` 恒等。接口仍返回它用于兼容，但页面只展示“库存/吨”，否则用户会误以为存在已锁定数量。

## 五、给 6号的复用入口

报表与 CSV 不要另写筛选逻辑，直接 import（全部来自 `backend/src/modules/master/service.js`）：

```js
import { queryStockFlows, queryInventoryRows, queryInventoryThresholds } from '../modules/master/service.js';
```

| 函数 | 签名 | 返回 |
| --- | --- | --- |
| `queryStockFlows` | `(repository, filters)` | **数组**，全量流水，已 JOIN 好 `depot_id`/`material_id`/`operator_name` |
| `queryInventoryRows` | `(repository, filters)` | **数组**，库存行 + `depot_code/depot_name/material_code/material_name` + `min_quantity` + `configured` + `is_low` |
| `queryInventoryThresholds` | `(repository, filters)` | **数组**，阈值视图，含 `configured`/`is_low` |

- 三个函数都是 `(repository, filters)`，**没有分页参数，返回数组不是 `{items,total}`**；需要分页请用 HTTP 接口。
- `filters` 只接受 `depot_id`、`material_id`，流水另加 `flow_type`、`start_time`、`end_time`，其余字段一律忽略。
- 时间区间为 `[start_time, end_time)`，按 `operation_time` 过滤；`start_time`/`end_time` 传带时区 ISO8601。
- `repository` 就是 `createRepository()` 的返回值（`app.js` 里已经有一个），demo 模式返回空数组。
- CSV 列顺序见 `docs/CONTRACT.md` 的“固定CSV列”，库存与流水两部分字段全部由上面三个函数提供。
- 导出上限 10000 条、超限 422、BOM 与公式注入处理仍是 6号 的职责。

库存报表的 `summary.low_inventory_count` 直接数 `queryInventoryRows(...).filter(row => row.is_low).length`；`summary.stock_quantity` 是同一批行的 `stock_quantity` 求和，**不要只算当前页**。


## 六、库存告警

- 2号 在出入库事务内调用共用入口 `modules/alarms/service.js#syncAlarm(connection, event)`，**不在库存模块另建一套**。
- 该入口目前由 3号 维护，生命周期尚未实现（返回 501）；`modules/master/stock-alarm.js` 仅在收到 501 时回退到等价本地实现，其他错误照常抛出。3号 实现后删除回退分支即可，调用点不变。
- `active_key` 固定为 `stock:<inventory_id>`，同一库存组合同时只有一条活跃事件。
- 库存**严格小于**最低值触发；**等于或高于**即恢复（`status=recovered`、`recovered_at` 写入、`active_key` 置 NULL）。
- 持续低于阈值只更新 `latest_value/last_seen_at/last_sample_time`，不新增事件；恢复后再次低于阈值生成新事件。
- 触发阈值快照写入 `lower_limit_snapshot`，后续改阈值不改历史记录。
- 查询入口在 3号 的 `GET /api/alarms?kind=stock`；2号 只负责产生与恢复事件。

## 七、自测

```powershell
npm.cmd test              # 66项，含demo模式503、权限、参数校验、文档同步
npm.cmd run test:mysql    # 真实库：出入库同事务、幂等、库存不足、超库容、并发库容、阈值边界、告警恢复、盘存调账、调拨守恒
```

两个命令都经 `backend/scripts/run-tests.js` 展开目录下的 `*.test.js` 再交给 `node --test`。不要改回 `node --test backend/test` 或 `backend/test/*.test.js`：前者在部分 Node 版本会把目录当成模块入口，后者的 `*` 在 cmd / PowerShell / bash 下展开行为不一致。

`test:mysql` 只创建 `grain_master_*`、`grain_flow_*`、`grain_test_*` 临时库并在结束时删除，不动 `grain_shield`。

## 八、环境注意

- **出入库事务使用 `READ COMMITTED`**。默认 `REPEATABLE READ` 下，入库前的 `SUM(stock_quantity)` 汇总读的是事务开始时的旧快照，即使已 `FOR UPDATE` 锁住粮库行，也会漏掉并发事务刚提交的库存，导致两笔入库同时通过总容量校验。已由并发用例锁定该行为，不要改回默认隔离级别。
- **库存告警**已直接调用 `modules/alarms/service.js#syncAlarm`，本地回退分支已删除，不要再加回第二套。

- `.env` 里 `DB_PASSWORD` 含 `#` 时必须用双引号包裹，否则 dotenv 会把 `#` 之后当注释截断。
- MySQL 8.0 的 `information_schema` 列名是大写（`COLUMN_NAME`），`migration-lib.js` 已改为不区分大小写读取；MySQL 5.5/5.7 仍兼容。
- Node 22 下 `node --test <目录>` 会报 `MODULE_NOT_FOUND`，测试脚本已改为 glob 形式。

## 九、盘存与调拨（002 多仓阶段新增）

10 个接口已从 `scaffold` 改为 `implemented`。表沿用 1号 的 `t_stocktake`、`t_transfer`、`t_business_flow_ref`，**没有新建第二套单据表**；权限沿用 `stocktake:*` / `transfer:*`，没有新增权限码。

### 9.1 盘存

| 接口 | 权限 | 说明 |
|---|---|---|
| `GET /api/stocktakes` | `stocktake:read` | 分页，可带 `depot_id`；仓管自动限制到本库 |
| `POST /api/stocktakes` | `stocktake:create` | 制单，只快照账面数，**不改库存** |
| `GET /api/stocktakes/{id}` | `stocktake:read` | 详情 |
| `POST /api/stocktakes/{id}/confirm` | `stocktake:confirm` | 确认并调账 |
| `POST /api/stocktakes/{id}/cancel` | `stocktake:create` | 作废草稿单，不动库存、不写流水；请求体 `{reason}` 可省略 |

请求：

```json
{"inventory_id":"12","actual_quantity":"7950.00","reason":"实测短少50吨","request_id":"stocktake-20261202-001"}
```

- `book_quantity`、`difference_quantity` 由后端计算，**请求里不能传**（schema 里没有这两个字段，传了返回 400）。
- 制单只写 `status='draft'`，库存、流水都不变。
- 确认时重新锁库存：账面数与制单时不一致返回 **409**「账面库存已变化」，必须重新盘存。
- 差额为 0：只置为 `confirmed`，**不写流水**；差额不为 0：写一条 `in`/`out` 流水（`request_id=STK-<盘存单ID>-ADJ`），并写入 `t_business_flow_ref`（`business_type='stocktake'`、`phase='adjustment'`）。
- 同一单不能重复确认（状态条件更新 + 关联唯一键双保险），第二次返回 **409**。
- 盘盈受仓房容量和粮库总容量限制，超限返回 **409**。

返回字段：`stocktake_id`、`inventory_id`、`depot_id`、`depot_name`、`warehouse_id`、`warehouse_name`、`material_id`、`material_name`、`book_quantity`、`actual_quantity`、`difference_quantity`、`reason`、`status`、`created_by`、`created_by_name`、`confirmed_by`、`confirmed_by_name`、`created_at`、`confirmed_at`、`request_id`、`adjust_flow_id`、`cancelled_by`、`cancelled_by_name`、`cancelled_at`、`cancel_reason`。

确认成功额外返回 `flow_id`（差额为 0 时为 `null`）。

### 9.2 调拨

| 接口 | 权限 | 说明 |
|---|---|---|
| `GET /api/transfers` | `transfer:read` | 分页，可带 `depot_id`；按“调出或调入属于该库”过滤，并返回 `summary.in_transit_quantity` |
| `POST /api/transfers` | `transfer:create` | 建草稿，**不扣库存** |
| `GET /api/transfers/{id}` | `transfer:read` | 详情 |
| `POST /api/transfers/{id}/dispatch` | `transfer:dispatch` | 发运：扣来源库存并写 `out` 流水 |
| `POST /api/transfers/{id}/receive` | `transfer:receive` | 收货：增目标库存并写 `in` 流水 |
| `POST /api/transfers/{id}/cancel` | `transfer:create` | 仅草稿可取消 |

请求：

```json
{"source_inventory_id":"12","target_warehouse_id":"8","quantity":"1000.00","request_id":"transfer-20261202-001","remark":"武汉调宜昌"}
```

- 状态机：`draft → in_transit → received`；只有 `draft` 可 `cancel`。
- 取消会记录 `cancelled_by`、`cancelled_at`、`cancel_reason`（请求体 `{reason}` 可省略），详情与列表都会返回 `cancelled_by_name`。
- 同仓调拨直接 **409**；跨库与仓间共用同一流程。
- 品种取来源库存的 `material_id`，**不由前端传**；目标库存按（目标仓房 × 同品种）自动查找，不存在时建零余额行。
- 发运扣 `stock_quantity` 与 `available_quantity`，可用不足返回 **409**；收货按目标仓房容量、目标粮库总容量校验，超限返回 **409**。
- 发运与收货各写一条流水（`TRF-<调拨单ID>-OUT` / `TRF-<调拨单ID>-IN`）并挂 `t_business_flow_ref` 的 `dispatch` / `receipt`。
- **发运与收货是两个独立事务，不是在途两端包在一个事务里**：发运事务保证「来源库存 + 出库流水 + 单据状态」一致；收货事务保证「目标库存 + 入库流水 + 单据状态」一致；两阶段通过在途状态衔接。任一步失败只回滚该步，单据保持进入该步前的状态。
- 发运前会做接收条件**预检查**（目标仓房状态、目标仓房剩余容量、目标粮库剩余容量）。预检查只读、不加锁、**不预留容量**，不保证最终一定收得动；收货阶段会重新校验容量与状态，失败返回 409，单据留在在途。
- 锁顺序固定为「粮库→仓房→库存」；预检查不加锁，避免与收货互等。

返回字段：`transfer_id`、`source_inventory_id`、`source_depot_id`、`source_depot_name`、`source_warehouse_id`、`source_warehouse_name`、`material_id`、`material_name`、`target_warehouse_id`、`target_depot_id`、`target_depot_name`、`target_warehouse_name`、`quantity`、`status`、`created_by`、`created_by_name`、`dispatched_by`、`dispatched_by_name`、`received_by`、`received_by_name`、`created_at`、`dispatched_at`、`received_at`、`request_id`、`remark`、`dispatch_flow_id`、`receipt_flow_id`、`cancelled_by`、`cancelled_by_name`、`cancelled_at`、`cancel_reason`。

发运成功额外返回 `flow_id`；收货成功额外返回 `flow_id` 与 `target_inventory_id`。

### 9.3 库存与流水一致的约束

1. 库存数量只有三条写入口：出入库流水、盘存确认、调拨发运/收货；**没有** `PUT /inventories`。
2. 每条库存变动必定对应一条 `t_stock_flow`；盘存差额为 0 是唯一不产生流水的情况。
3. 盘存、调拨产生的流水通过 `t_business_flow_ref` 与单据一一对应，`(business_type,business_id,phase)` 唯一，重复办理会被数据库挡住。
4. 企业总量 = 各仓 `stock_quantity` 之和 + 在途量；在途量 = `t_transfer.status='in_transit'` 的 `quantity` 之和。
5. **建草稿不是库存预留**：草稿不扣库存、不占可用量，同一库存可以建出合计超过可用量的多张草稿，最终在发运时按当时可用量校验。页面必须写明这一点，不能把“已创建调拨单”当成“库存已锁定”。
6. 作废盘存单、取消调拨单都只改状态与审计字段，**不产生流水、不改库存**；已确认盘存单与已发运调拨单不可作废/取消。
7. **盘盈盘亏的流水必须保留**。它同时是库存账的连续性凭证（`before_stock`/`after_stock` 首尾相接），删掉会让前后流水对不上、库存无法自证。因此不能“从流水里删掉盘存调整”，正确做法是**按业务类别区分显示**：`GET /api/stock-flows` 在 002 及以上库会带出 `business_type` / `business_phase`，前端据此把盘盈显示为“盘盈调整”、盘亏显示为“盘亏调整”，内部调拨显示为“调拨入库/调拨出库”，只有真实进出才显示“入库/出库”。
8. `flow_type` 只表示**库存方向**（`in` 增加、`out` 减少），不代表业务类型；页面筛选应标注为“库存方向”，不要用“入库/出库”去筛，否则盘盈盘亏会被混进来。

### 9.4 给 4号

- 页面：盘存单列表/新建/确认/作废；调拨单列表/新建/发运/收货/取消。
- 列表筛选（两端一致，汇总与列表用同一份条件）：
  - 盘存：`status`、`warehouse_id`、`material_id`、`start_time`、`end_time`、`keyword`（单号或原因）
  - 调拨：`status`、`direction`（`in`=待本库收货、`out`=本库调出，必须与 `depot_id` 同时用）、`source_warehouse_id`、`target_warehouse_id`、`material_id`、`start_time`、`end_time`、`keyword`（单号或备注）
- “待本库收货”= `direction=in&status=in_transit`；“草稿盘存”= `status=draft`。
- 按钮按权限显示：盘存制单与确认 = 粮库管理员；调拨创建与发运 = 已授权调度员；收货 = **目标粮库**仓管；系统管理员对这两块只有只读权限。
- 新建盘存单只需选库存记录 + 填实盘数 + 原因；账面数和差额由后端返回，不要自己算。
- 调拨单要同时显示调出仓房和调入仓房（`source_warehouse_name` / `target_warehouse_name`），不能只显示粮库。
- `request_id` 规则同出入库：前端生成、重试复用、重放返回 `Idempotency-Replayed: true`。
- **出入库登记页的“业务类型”列不要再用 `flow_type` 直接判断**。请调用 `common.js` 里已提供的 `flowTypeLabel(row)`：盘盈→“盘盈调整”、盘亏→“盘亏调整”、内部调拨→“调拨入库/调拨出库”、其余才是“入库/出库”。筛选框按 `flow_type` 筛的是**库存方向**（增加/减少），标签也相应改成“库存方向”。`overview.js` 的“最近出入库流水”已同步改用该函数。
- **数据库未升级时，盘存/调拨接口统一返回 503**，`message` 为"数据库未升级，请先执行 npm run db:migrate（缺少盘存/调拨作废审计字段）"。前端请原样把这句话显示给用户（不要显示成"网络错误"），其它接口不受影响。升级执行后无需重启即可恢复。

### 9.5 给 6号

- 内部调拨**不是**对外采购或销售，报表要按 `t_business_flow_ref` 识别 `TRF-*-OUT/IN`、`STK-*-ADJ`，不能与普通出入库一起算成企业进出量。
- 在途量直接取 `GET /api/transfers?depot_id=` 返回的 `summary.in_transit_quantity`，或自行汇总 `t_transfer.status='in_transit'`。
- 企业总库存 = `SUM(t_grain_inventory.stock_quantity)` + 在途量，不要只算在库量。
- **调拨在地图上的精度**：`t_warehouse` 没有经纬度，不要为了画线去补假坐标。跨库调拨用 `source_depot_id → target_depot_id` 连线；同库仓间调拨用同一个粮库点位画一个小环或极短偏移线，并标注“仓间调拨 N 吨”。调拨单不是固定运输路线，**不要写入 `t_route`**（那里是带路况的常态路线，写入会污染路线统计）；用调拨单起终点画示意虚线即可，图例里注明“示意，非导航路径”。

### 9.6 给 7号

可执行验收项：盘亏/盘盈调账后库存与流水一致、差额为 0 不产生流水、重复确认 409、确认前账面变化 409、调拨三状态流转、同仓拒绝、重复发运/收货 409、在途守恒（发运后在库量减少、收货后企业总量不变）、仓管越权 403、管理员无调拨/盘存权限 403。

本轮整改后新增可验收项（`backend/integration/mysql-consistency.test.js` 已覆盖）：

- 同一 `request_id` 同内容并发提交 5 次：全部 200，仅 1 条新建、4 条重放，不出现 500；不同内容 409。
- 粮库总容量不能改到低于仓房分配容量合计（双向约束）。
- 目标仓房停用、目标仓房/粮库剩余容量不足时，发运即 409，库存不动。
- 预检查通过但收货前容量被占用：收货 409，单据留在在途。
- 同一盘存单并发确认、同一调拨单并发发运/收货：一次 200、一次 409。
- 流水写入失败（request_id 冲突）时整笔回滚：库存不变、单据状态不变。
- 盘存作废与调拨取消记录操作人、时间、原因；已确认/已发运单据不可作废/取消。

### 9.7 升级说明（两个 003，必须都执行）

**拉取本轮代码后，所有人必须执行一次 `npm.cmd run db:migrate`。** 本轮有两个编号都是 003 的迁移，它们分属两套登记表，互不覆盖，必须都生效：

| 迁移名称 | 内容 | 登记表 | 负责 |
|---|---|---|---|
| `003_external_risks` | `t_market_price`、`t_external_snapshot`、`t_risk_event` 三张外部数据/风险表 | `t_schema_migration` | 3号 |
| `003_stocktake_transfer_ops` | `t_stocktake`、`t_transfer` 增加 `cancelled_by`、`cancelled_at`、`cancel_reason` 及取消人外键 | `t_foundation_migration` | 2号 |

`npm.cmd run db:migrate` 会依次跑 001 → 002 → 两个 003，正常情况下输出四行"已完成/已是最新版本"。核对办法：

```sql
SELECT version FROM t_schema_migration;      -- 应有 001_inventory_monitoring、003_external_risks
SELECT version FROM t_foundation_migration;  -- 应有 002_multi_depot_warehouse、003_stocktake_transfer_ops
SHOW TABLES;                                 -- 002 之后为 27 张
```

**漏执行的后果**：`t_external_snapshot` 等三张表不存在时，mysql 模式的库存快照与报表会报 `ER_NO_SUCH_TABLE`；审计字段不存在时，盘存/调拨接口返回 **503 并提示"数据库未升级，请先执行 npm run db:migrate"**（已做就绪检查，不会再抛缺列 500）。执行迁移后无需重启即可恢复。

001/002 的 SQL 文件均未改动；迁移器只新增 `003_external_risks` 的清单登记，未跳过任何结构校验。
