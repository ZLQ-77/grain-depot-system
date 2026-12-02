# 3号交付说明（组长2026-12-02收尾反馈整改）

> 本文件汇总组长收尾反馈要求的：提交编号、测试命令与结果、接口请求响应样例、尚未接通的数据源清单、待配合事项。
> 状态口径：路况为"适配完成，真实数据联调待完成"，不记为已接通；天气已真实接入；粮价为公开报价审核录入。

## 一、提交编号

- 本轮整改提交（待推送后填入最终编号）：`3号：路况高德/粮价审核收尾整改（坐标转换+审核门禁+去重粒度+限频）`
- 上一批已推送提交：`9a0c200 3号：路况高德2.0适配与粮价审核录入（按组长数据源口径整改）`
- 远程同步提交：`20ff6b7 Merge branch 'main'`（本地与远程一致）

## 二、测试命令与结果

```bash
# 仓库根目录，Node 22
node --test backend/test/*.test.js
# 或
npm test
```

结果：**123 项通过、0 失败**（交付方 demo 模式验证，待组长复验签收）。

本轮新增/强化的专项测试（均在 `backend/test/external-adapters.test.js`）：
- 去重粒度：七项全相同才判重复；同文档不同品种/等级/地区允许逐项录入
- 审核门禁：未审核/驳回/缺字段数据不触发价格预警，审核后才进入
- 基准门禁：未审核/驳回报价不得作为基准，即使报价时间更早
- 审核顺序颠倒与历史补录：基准只取报价时间更早的已审核记录
- 重复审核幂等：已通过的报价再审核不重算基准
- 坐标转换：WGS84↔GCJ02 转换与反解、境外坐标不转换、折线转回 WGS84
- 人工封闭与供应商状态字段分离
- 强制刷新限频：30 秒内二次强刷返回缓存并标 `refresh_throttled`

## 三、接口请求响应样例（demo 模式实测，HTTP 200）

### GET /api/external/weather（已真实接入，Open-Meteo）
```json
{ "code": 0, "data": { "items": [ {
  "depot_id": "1", "area_code": "420100", "weather_type": "51",
  "temperature": 17.5, "humidity": 87, "rainfall": 0.03, "wind_speed": 1.9,
  "collect_time": "2026-12-02T03:15:00.000Z", "data_source": "Open-Meteo",
  "available": true, "update_time": "2026-12-02T03:15:48.459Z"
} ] } }
```

### GET /api/external/traffic?route_id=1（未配 Key，明确降级，不伪造畅通）
```json
{ "code": 0, "data": { "route_id": "1", "available": false,
  "error_message": "未配置 TRAFFIC_API_KEY，无法请求高德路径规划2.0",
  "data_source": "unavailable", "update_time": "2026-12-02T03:15:49.453Z" } }
```

### GET /api/external/traffic?route_id=2（人工临时封闭，人工/供应商字段分离）
```json
{ "code": 0, "data": { "route_id": "2", "start_depot_id": "2", "end_depot_id": "3",
  "status": "临时封闭", "manual_status": "临时封闭", "manual_reason": "点位之间的示意连线",
  "supplier_status": null, "distance_km": 190,
  "coordinate_system": "WGS84", "data_source": "人工维护",
  "navigation_note": "人工临时封闭，未请求外部路况", "available": true } }
```

### GET /api/market/prices（公开市场参考价，审核后可查）
```json
{ "code": 0, "data": { "items": [ {
  "price_id": "1", "material_name": "一级小麦", "price": 2680,
  "baseline_price": 2500, "baseline_time": "2026-12-01T03:04:50.804Z",
  "change_rate": 0.072, "change_display": "7.20%", "price_nature": "公开市场参考价",
  "grain_type": "小麦", "grade": "一级", "unit": "元/吨", "price_type": "现货",
  "region": "武汉", "source_url": "https://example.invalid/public-quote/1",
  "quote_date": "2026-12-02", "audit_status": "approved"
} ] } }
```

### GET /api/risks（统一风险视图：仓房温度 + 价格）
```json
{ "code": 0, "data": { "items": [
  { "risk_id": "1", "kind": "temperature", "depot_id": "1", "warehouse_id": "1",
    "source": "warehouse_iot", "message": "仓温异常", "measurement_scope": "warehouse",
    "migrated_from": "temperature:1" },
  { "risk_id": "price-1", "kind": "price", "depot_id": "1",
    "source": "公开市场参考价", "advice": "关注采购成本，结合库存评估采购／销售计划" }
] } }
```

写接口（管理员录入/审核，需 `master:write`）：
```text
POST /api/market/prices       # 录入公开报价，落库为 pending
PUT  /api/market/prices/{id}/audit   # body: {"action":"approve"|"reject"}
```

## 四、尚未接通的数据源清单

| 数据源 | 状态 | 阻塞项 | 责任 |
|---|---|---|---|
| 天气 Open-Meteo | 已真实接入 | 无 | 3号 |
| 路况 高德路径规划2.0 | 适配完成，真实数据联调待完成 | 需 1 号申请 `TRAFFIC_API_KEY`；覆盖城市实测 | 1号配置、3号联调 |
| 路况 百度道路路况（备选） | 仅留适配位 | 未取得服务端 AK | 1号 |
| 粮价实时 API | 本轮不接（公开报价审核录入） | 无合规免费源；不宣称实时 | 3号 |

## 五、待配合事项

- 1 号：审核并在独立库执行 `004_market_price_audit.sql` 迁移；协调申请高德 Web服务 Key，仅配置在服务器 `.env`，不自行开通付费服务。
- 5 号：接录入、审核、查询和失败状态展示（`available` / `audit_status` / `change_display`）。
- 6 号：接审核通过后的报价与预警（`GET /risks` 的 `kind=price`）。
- 合并后统一复验完整流程；测试通过数先记为交付方验证，组长复验后签收。

## 六、本轮代码改动要点（对应组长收尾反馈）

1. 高德坐标转换：系统 WGS84，请求前转 GCJ02（`shared/coordinates.js`），返回折线转回 WGS84 并带 `coordinate_system`。
2. 粮价去重粒度：改为"来源文档＋报价日期＋品种＋等级＋地区＋价格类型＋单位"七项复合键，同文档多品种/等级/地区允许逐项录入。
3. 审核门禁：仅 `audit_status='approved'` 参与展示与预警，未审核/驳回/缺字段一律不触发，也不作为基准；补历史补录、审核顺序颠倒、驳回、重复审核测试。
4. 路况状态登记：适配完成待 Key；人工封闭与供应商状态分字段保留；`refresh=1` 加 30 秒限频。
