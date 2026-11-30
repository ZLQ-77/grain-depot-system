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

## 四、4号必须知道的四个约束

1. **库存没有 PUT/DELETE**。数量只能通过出入库流水改变，不要做“直接改库存”的表单，该路径返回 404。
2. **库存组合 = 粮库 × 品种**，同一组合只能有一条。第一次入库前必须先 `POST /api/inventories` 建零余额行，否则没有 `inventory_id` 可用。
3. **`storage_capacity` 是已占用库容，不是分配上限**。出入库后它等于新库存数，由后端赋值，**表单里不要给用户编辑**；容量上限是粮库的 `total_capacity`，入库校验 `SUM(stock_quantity) + 入库量 <= total_capacity`，等于上限允许。
4. **列表字段名是 snake_case**，ID 全是字符串，数量是数字（吨，最多两位小数）。时间返回带时区 ISO8601，展示时自行 `new Date(x).toLocaleString()`。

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
npm.cmd test              # 25项，含demo模式503、权限、参数校验、文档同步
npm.cmd run test:mysql    # 真实库：出入库同事务、幂等、库存不足、超库容、并发库容、阈值边界、告警恢复
```

两个命令都经 `backend/scripts/run-tests.js` 展开目录下的 `*.test.js` 再交给 `node --test`。不要改回 `node --test backend/test` 或 `backend/test/*.test.js`：前者在部分 Node 版本会把目录当成模块入口，后者的 `*` 在 cmd / PowerShell / bash 下展开行为不一致。

`test:mysql` 只创建 `grain_master_*`、`grain_test_*` 临时库并在结束时删除，不动 `grain_shield`。

## 八、环境注意

- **出入库事务使用 `READ COMMITTED`**。默认 `REPEATABLE READ` 下，入库前的 `SUM(stock_quantity)` 汇总读的是事务开始时的旧快照，即使已 `FOR UPDATE` 锁住粮库行，也会漏掉并发事务刚提交的库存，导致两笔入库同时通过总容量校验。已由并发用例锁定该行为，不要改回默认隔离级别。
- **告警仍在回退实现**：`syncAlarm` 返回 501 时走本地等价实现。3号 交付共用服务后必须删除 `stock-alarm.js` 的 `fallbackSync` 分支，不能两套并存。

- `.env` 里 `DB_PASSWORD` 含 `#` 时必须用双引号包裹，否则 dotenv 会把 `#` 之后当注释截断。
- MySQL 8.0 的 `information_schema` 列名是大写（`COLUMN_NAME`），`migration-lib.js` 已改为不区分大小写读取；MySQL 5.5/5.7 仍兼容。
- Node 22 下 `node --test <目录>` 会报 `MODULE_NOT_FOUND`，测试脚本已改为 glob 形式。

