# 3号：外部数据源接入方案（组长2026-12-02调研定稿）

> 依据：组长对"路况/粮价数据源"两个问题的调研答复及 2026-12-02 收尾反馈。
> **状态口径（按组长要求登记）**：路况为 **"适配完成，真实数据联调待完成"**（高德 Key 未到位，不记为已接通）；天气已真实接入；粮价本轮采用公开报价审核录入，不宣称实时 API 接入。**尚未取得密钥、未开通付费服务**。
> 统一约定：返回来源、更新时间、可用/失败状态；失败时 `available=false`，绝不伪造实时值，也不把失败默认成"畅通"。密钥只放服务器 `.env`，不发群、不提交 GitHub。

---

## 一、天气（已真实接入，无需密钥）

- **来源**：Open-Meteo 公开预报 API
- **地址**：`https://api.open-meteo.com/v1/forecast`
- **鉴权**：无（公开接口）
- **请求**：`latitude`、`longitude`（粮库真实坐标）、`current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code`、`timezone=Asia/Shanghai`
- **字段映射**：temperature→temperature_2m，humidity→relative_humidity_2m，rainfall→precipitation，wind_speed→wind_speed_10m，weather_type→weather_code，collect_time→current.time+08:00
- **状态**：已接入，实测 HTTP 200 返回真实数据。

---

## 二、实时路况（首选高德路径规划2.0，代码适配完成，待 Key）

- **来源**：高德地图 Web服务 API「路径规划 2.0」
- **地址**：`https://restapi.amap.com/v5/direction/driving`
- **参数**：`key`、`origin`（起点粮库经纬度）、`destination`（终点粮库经纬度）、`show_fields=cost,tmcs`
- **鉴权**：Web服务 Key（个人认证开发者驾车规划月配额约 15 万次、QPS 3；最终以实际账号权限与控制台为准；未认证账号无配额）
- **适配链路（已实现）**：内部 `route_id` → 查 `start_depot_id`/`end_depot_id` → 取两粮库 WGS84 经纬度 → **转 GCJ02** 拼装 origin/destination → 请求规划 → **折线转回 WGS84** → 转统一字段
- **坐标系（组长2026-12-02收尾要求，已落地）**：系统内部统一 WGS84；请求高德前经 `backend/src/shared/coordinates.js` 的 `wgs84ToGcj02` 转换；高德返回的分段折线 `tmcs[].polyline`（GCJ02）经 `gcj02ToWgs84` 转回后写入 `segments[].polyline_wgs84`，返回值带 `coordinate_system: 'WGS84'` 与 `origin_wgs84`/`destination_wgs84`，叠加地图不偏移。境外坐标不转换。
- **返回样例**（节选）：
  ```json
  { "status": "1", "infocode": "10000",
    "route": { "distance": "65000", "cost": { "duration": "3600" },
      "tmcs": [ { "status": "畅通", "direction": "东", "distance": "20000" },
                { "status": "缓行", "direction": "北", "distance": "15000" } ] } }
  ```
- **字段映射**：
  | 本系统字段 | 高德字段 / 换算 |
  |---|---|
  | distance_km | `route.distance` ÷ 1000 |
  | duration_min | `route.cost.duration` ÷ 60 |
  | segments[] | `route.tmcs[]`：status/direction/distance_m |
  | status | 分段中最严重状态（严重拥堵>拥堵>缓行>畅通>未知） |
  | congestion_index | 分段严重度均值 ÷ 4 |
  | data_source | 固定 "高德路径规划2.0" |
  | manual_status / manual_reason | 人工维护状态与原因（供应商数据时为 null） |
  | supplier_status | 供应商路况状态（人工封闭时为 null），与人工结论分别保留便于解释差异 |
  | segments[].polyline_wgs84 | 高德 GCJ02 折线转回的 WGS84 点位，供地图叠加 |
- **关键约束（已落地）**：
  1. **普通驾车规划 ≠ 货车导航**：返回带 `navigation_note`，明确"未考虑限高限重"。
  2. **人工临时封闭优先**：`route_status='临时封闭'` 时直接返回人工状态，不请求外部 API、不被覆盖；人工状态与供应商状态分字段保留（`manual_status` / `supplier_status`）。
  3. **失败不默认畅通**：请求失败返回 `available=false` + `error_message`，不伪造路况。
  4. **缓存 5 分钟**：每条路线内存缓存，刷新加 `?refresh=1` 强制重取。
  5. **强制刷新限频**：`refresh=1` 受 30 秒最小间隔限制，间隔内的强刷返回缓存并标 `refresh_throttled: true`，避免绕过缓存耗尽 Key 额度（项目策略，按账号额度调整）。
- **备选**：百度 `https://api.map.baidu.com/traffic/v1/road`（按城市+道路名，个人日配额约 2000 次）。单条道路状态不能代表跨城整条路线；仅留适配位，未取得服务端 AK 前不接入。
- **不采用**：高德旧版"交通态势"接口，官方已注明不向新用户开放。
- **阻塞项**：需 1 号申请并提供高德 Web服务 Key（`TRAFFIC_API_KEY`）；武汉/宜昌/襄阳是否在覆盖范围需 Key 到位后实测。

---

## 三、粮价（本轮采用"公开报价＋审核录入"，不宣称实时 API）

- **结论**：未核实到满足条件的免费实时 API（公开文档完整、覆盖三地、匹配"一级小麦/一级稻谷"口径均不满足）。**不拿网页行情或其他地区价格冒充三库实时报价。**
- **参考来源（仅作录入出处，非自动接口）**：
  - 首选：国家粮食和物资储备局价格周报（全国原粮市场参考、周期变化监测，公开周报非开放 API）
  - 备选：湖北粮网（湖北市场行情与交易结果，需逐条核实品种/等级/成交条件与使用权限）
- **落地方式（已实现）**：
  - 管理员录入或审核公开报价，保存 **原文链接、报价日期、地区、品种等级、价格类型、单位、来源**。
  - 页面统一标注 **"公开市场参考价"**，不称"实时粮价"。
  - **去重粒度（组长2026-12-02调整，已落地）**：按 **来源文档＋报价日期＋品种＋等级＋地区＋价格类型＋单位** 七项识别重复，只有七项全相同才拒绝；同一份周报含多个品种/等级/地区报价时允许逐项录入。全国参考价仍以 `region='全国'`、`depot_id=null` 保持全国口径，不复制为三地本地报价。
  - **可比性**：同品种、同等级、同单位、同来源、同价格类型、同地区才可比；稻谷≠大米、小麦≠面粉、现货≠期货；等级不匹配不自动映射为"一级"。
  - **审核门禁（已落地）**：仅 `audit_status='approved'` 的报价进入正式展示与预警；未审核/驳回/缺字段数据不触发价格风险，也不作为基准。基准取同序列、报价时间严格早于本条的上一已审核报价；历史补录、审核顺序颠倒、驳回、重复审核均按此规则并有测试覆盖。
  - **涨跌幅**：按同一可比序列的"上一有效报价"计算并显示基准时间；无基准/基准为零显示 **"暂不可计算"**，不产生预警。
  - **预警措辞中性**："关注采购成本，结合库存评估采购／销售计划"，不下买卖指令、不自动交易。
- **接口**：`GET /market/prices`（已审核参考价）、`POST /market/prices`（管理员录入，待审核）、`PUT /market/prices/{id}/audit`（管理员审核）。
- **状态**：适配与审核流程已完成；需 5 号做录入/查询页面，6 号做预警展示。

---

## 四、环境变量模板（放服务器 `.env`，不入库）

```env
# 数据模式：demo（只读演示） / mysql（真实数据库）
DATA_MODE=mysql

# 天气：无需密钥，可选覆盖地址
WEATHER_API_BASE=https://api.open-meteo.com/v1/forecast

# 路况：高德路径规划2.0（密钥仅放服务器环境变量，未取得前留空则降级）
TRAFFIC_API_BASE=https://restapi.amap.com/v5/direction/driving
TRAFFIC_API_KEY=

# 粮价：本轮审核录入，无外部接口密钥；阈值是项目默认业务参数（非老师/行业标准）
PRICE_ALERT_RATE=0.05
```

---

## 五、尚未接通的数据源清单

| 数据源 | 代码适配 | 阻塞项 | 负责人 |
|---|---|---|---|
| 天气 Open-Meteo | 已完成并实测 | 无 | 已完成 |
| 路况 高德路径规划2.0 | 已完成 | 需 1 号申请并提供高德 Web服务 Key；覆盖城市实测 | 1号配置、3号联调 |
| 路况 百度道路路况（备选） | 预留接口 | 需服务端 AK；跨城路线代表性存疑 | 暂不接入 |
| 粮价 实时 API | 不采用 | 无满足条件的免费实时 API | 本轮改审核录入；5号页面、6号展示 |

> 未接通前，路况接口返回 `available=false` 并携带 `error_message`，不伪造实时值；前端/大屏需判断 `available` 后再展示。人工临时封闭状态始终以人工维护为准，不被外部数据覆盖。
