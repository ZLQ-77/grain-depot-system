# 车辆定位模拟：1号基础交接

本文保留 `62e4f5a` 基础交接时的状态。后续已接入运输任务与模拟引擎，最新部署及验收流程见 [运输关联与模拟定位验收](TRANSPORT_TRACKING_ACCEPTANCE.md)。

项目定位：某民营粮油企业的武汉、宜昌、襄阳三个自营粮库。技术栈保持 Node.js、Express、MySQL、Leaflet；高德只提供道路规划，车辆位置由明确标注的模拟引擎产生。

## 本次交付边界

已交付：006增量迁移与结构检查、服务器环境配置、权限、OpenAPI、接口路由骨架、后台任务注册与维护锁、还原后暂停、按库访问辅助函数、人工定位来源兼容。

已实现接口：GET /api/gps/capabilities。运输单关联、模拟启停、轨迹与告警接口的 x-implementation 均为 scaffold；业务尚未完成时返回501，绝不返回虚假的成功或GPS坐标。

worker.js 暂时返回null。即使把开关改为true，也不会自动产生位置。3号须实现并注册worker，更新自己已实现接口的契约状态，联调通过后再开启。

## 升级与启动

已有数据库不要执行 db:init。先更新代码并安装已有依赖，再运行：

~~~powershell
cd D:\grain-depot-system
npm.cmd run db:gps:migrate
npm.cmd run db:check
~~~

也已接入完整 db:migrate 和新库 db:init。独立GPS升级使用本机被忽略的 .env.admin 获取DDL权限；业务服务继续使用 .env 中的低权限数据库账号。不要向组员发送这些文件或高德Key。

升级前生成 .local-backups 中的SQL备份；006在 t_foundation_migration 中记录校验值，支持重复执行和部分DDL完成后的继续检查。已执行的006 SQL/JSON不得改写，后续变化新增迁移。DDL不能假称整体回滚；遇到结构冲突停止检查，不跳过校验或重建正式数据库。

.env.example 已列出全部参数。本机已有 .env 不会被覆盖，缺少GPS配置时默认关闭。负责人在3号、5号、6号联调通过后设置 GPS_SIMULATION_ENABLED=true，再重启后端。

~~~ini
GPS_SIMULATION_ENABLED=false
GPS_TICK_INTERVAL_MS=3000
GPS_DEFAULT_TIME_SCALE=60
GPS_DEFAULT_SPEED_KMH=60
GPS_SPEED_ALERT_KMH=90
GPS_DEVIATION_ALERT_M=500
GPS_STALE_AFTER_SECONDS=120
GPS_MAX_POINTS_PER_TASK=10000
GPS_MAX_ACTIVE_TASKS=5
~~~

这些是课程项目参数，不是道路法定限速或粮运行业标准。刷新间隔、位置时效、倍速由capabilities读取，不在前端另写一份常量。

## 表和字段归属

| 表 | 使用人 | 约定 |
|---|---|---|
| t_transport_task | 2号 | 一张调拨单关联一辆车和一条路线；保存来源库、目标库、创建人、请求指纹、关闭时间和原因 |
| t_gps_simulation | 3号 | 保存道路规划快照、规划来源及时间、进度米数、倍速、模拟时间、点序号和状态 |
| t_vehicle_location | 3号 | 保留原主键/字段和历史记录；增补任务、调拨、模拟任务、来源、坐标系、点序号、服务器接收时间 |
| t_vehicle_tracking_alarm | 3号 | 保存超速、偏航、定位过期事件；触发阈值和证据快照；异常恢复与人工处理分别记录 |

SQL与JSON结构清单是精确字段定义，接口文档见 docs/openapi.json。

source_type：LEGACY=历史来源未核实，MANUAL=人工补录，GPS_SIMULATOR=演示模拟，GPS_DEVICE=将来实际设备接入保留。本次不提供能让客户端自称GPS_DEVICE的上报入口。旧记录不补写虚假的采集/接收时间；原有人工补录接口在升级后由服务器写MANUAL。

update_time 是设备/模拟采集时间，received_at 是服务器实际接收时间；界面按北京时间显示。simulated_at 是推进所用的虚拟时钟，不能覆盖真实接收时间。ID及点序号在API中用字符串，避免JavaScript大整数失真。

geometry_wgs84 保存 JSON 数组 [[经度,纬度],...]，不存Leaflet顺序。系统统一WGS84，高德返回GCJ02必须使用现有 shared/coordinates.js 转换一次；Leaflet渲染再交换为[纬度,经度]。高德原始Key不得存表、返回接口或提交Git。

## 2号：运输任务关联

维护 backend/src/modules/transport/routes.js，复用原调拨事务，不在GPS模块实现第二套库存账。

- POST /api/transport-tasks：transfer_id、vehicle_id、route_id、request_id。服务端计算请求指纹；同编号同内容返回200，同编号异内容409。
- GET /api/transport-tasks：分页，按transfer_id、vehicle_id、depot_id、status查询；GET /{id} 查详情。
- 一张调拨单一条任务由 uk_transport_transfer 保证。业务可先绑定草稿，发运后状态变in_transit；只有in_transit允许3号开始模拟。
- 发运时校验车辆可用、数量不超过额定载重、路线端点匹配调出/调入库、路线未封闭或废弃。路线登记的方向不代表另一方向的规划可直接复用。
- active_vehicle_id 在 assigned/in_transit/arrived 时必须等于vehicle_id；同车占用由唯一索引兜底。closed/cancelled设NULL后才可接下一单。数据库不支持用CHECK替代这些业务判断，必须事务校验。
- 在事务中锁车辆、调拨单和任务，锁序固定；取消、收货后同步关闭任务/停止模拟。若涉及3号表，由2、3号约定固定锁序，补发运/暂停/收货并发测试。
- 不把模拟到达当成收货。发运扣来源，收货加目标，仍走原有库存流水事务。

## 3号：道路、模拟、历史位置、异常

维护 backend/src/modules/gps/routes.js 与 worker.js。worker工厂返回：

~~~js
export function createGpsWorker({ repository, settings }) {
  return {
    async tick({ repository, settings, now_ms, signal }) {
      // 从数据库选已显式启动且仍在途的任务，在事务内锁行并推进。
      // 每轮检查取消信号；无任务则立即返回，不创建虚假任务。
    },
    reset() { /* 清除可选缓存，不修改库存 */ }
  };
}
~~~

- 不再自建第二个setInterval，server.js已统一注册运行器：不重入、维护期间不运行、关机先停止并等待当前worker结束，再关连接池。
- 每次开启新任务时调用高德、保存完整道路折线快照；检查规划字段及坐标有效性、起终点方向、路线状态。规划失败返回明确不可用；不能退回直线后继续称“真实道路”。普通驾车规划要保留未校验货车限高限重提示。
- POST /gps/simulations：task_id、request_id，可选time_scale及speed_kmh；仅在途且关联车辆有效时允许启动。不存在的任务404，状态冲突409，无有效道路规划503；请求重放按200/409处理。
- POST /gps/simulations/{id}/pause、resume 无请求体；stop 必须提供reason。running/paused时active_task_id必须等于task_id，结束时置NULL。暂停仍占用任务，不得同时启动第二个模拟。
- 进度按累计距离推进：模拟秒数=本轮真实间隔×time_scale，米数=速度(km/h)/3.6×模拟秒数；在折线对应路段内插值，不能每轮随意取“下一个点”并另填随机速度。
- 启动/继续必须重置last_tick_at；服务重启不得补算离线期间的巨大位移。单进程运行器只防本进程重入；多进程必须锁行并用last_tick_at/sequence_no做条件更新，避免多扣进度。
- 定位追加INSERT，(simulation_id,sequence_no)唯一索引去重；重复点、事务失败不得只推进进度未保存轨迹。定位与模拟进度在一个事务提交。不得UPDATE覆盖全部历史。
- active_key 约定 gps:{kind}:task:{task_id}:source:{source_type}；同一未恢复事件只更新last_seen_at，恢复后active_key置NULL。人工确认不能把仍超限的状态改成正常；处理人从登录会话取。
- speed阈值比较模拟速度，不能用倍速后的屏幕位移推导超速。偏航比较点到道路折线的最近距离；原始人工记录与模拟记录分来源评估，不能互相覆盖/恢复告警。
- 定位过期按服务器真实时间与有效定位时间判断；暂停显示“模拟已暂停”，不能误报实际设备断线。车辆状态显示必须与位置来源一起呈现。
- GET /gps/locations 使用task_id/vehicle_id/simulation_id及after_location_id，按(location_id)递增提供增量；普通历史查询按(update_time,location_id)稳定排序。绑定任务的记录按任务两端粮库过滤，不能只按车辆ID直接放行。
- GET /gps/alarms 和POST /gps/alarms/{id}/process分别查询及处理。阈值快照、证据、采集时间、来源齐全；新GPS告警不直接混入原温湿度告警表冒充实测。
- 达到 max_points_per_task 或 max_active_tasks 明确暂停/拒绝并返回原因，不静默截断历史，也不无限增长。

## 权限与查询边界

| 身份 | 定位/任务查询 | 关联车辆、启动及控制模拟 | 人工定位补录 |
|---|---|---|---|
| 系统管理员 | 全部 | 无业务操作权限，维护服务器配置 | 沿用原角色权限，无新增授权 |
| 粮库管理员 | 调出或调入端属于本库的任务 | 不允许 | 沿用原采集入口；绑定任务时还需校验本库相关 |
| 有发运授权的调度员 | 全部 | 允许 | 不新增广泛采集权限 |
| 未获发运授权的调度员 | 全部只读 | 不允许 | 不允许 |
| 企业管理员 | 全部 | 允许 | 按既有企业管理员业务权限接入 |

新增 gps:read、transport:assign、gps:simulate。收回调度授权后后两项即时消失，后端每次请求重查用户权限。新任务/轨迹接口须使用 gps/scope.js 的 trackingScope、assertTrackingTaskAccess；ALL_DEPOTS_VISIBLE不会放开GPS范围。对模拟ID、告警ID先关联task再判断范围。未关联任务的旧定位仍走原查询入口，不伪造其粮库归属。

## 4、5、6号：页面对接

- 4号：沿用既有控制台导航、登录和公共请求，不另建模拟登录账号。先读capabilities和OpenAPI状态；未实现接口显示“模块待接入”，而非一直转圈。
- 5号：运输单先选调拨，再选车辆和路线；只有明确在途的单据显示启动模拟。提供暂停/继续/停止、倍速和来源；失败保留表单，并显示真实原因，禁止重复点击产生多单。
- 6号：规划道路、模拟已行驶轨迹、未规划的粮库联系线分图层，图例标注。定时增量拉定位，不每3秒请求高德，不反复刷新全部粮库/报表；切页时清理计时器和请求，保留地图缩放、选中车辆及当前筛选。
- 模拟车辆标识始终可见；不能把灰色旧手工点称为实时GPS，不能把模拟点展示为北斗在线。没有定位时显示暂无定位，不放到(0,0)。

## 维护、还原与启动边界

运行中的GPS worker参加维护锁。还原请求等待已进入的轮次完成，期间不接受新轮次。成功还原后，数据库中running模拟任务改paused；运行器停止且标记suspended_after_restore，检查后重启后端，再由业务人员明确继续。定位/进度/告警随数据库一起备份和还原；旧版本备份结构不兼容时拒绝覆盖，不删除新表硬恢复。

当前不启动任何模拟，也没有迁移虚构道路或价格。真实GPS设备接入须另外明确终端协议、设备与车辆绑定和鉴权，不能仅把source_type改成GPS_DEVICE。

## 7号验收最低清单

1. 原账号、库存、流水、定位时间在升级前后保留；006重复执行通过，伪造类型/唯一索引/复合外键或默认值时拒绝。
2. 同车双任务、同单双绑定、同任务双模拟、同点序号重复写入被拒绝；失败事务库存不变。
3. 未发运、路线封闭、规划失败、容量不符不能启动；到达仍待人工收货。
4. 仓管只能看任务两端属于本库的轨迹；改task_id、simulation_id、vehicle_id、alarm_id均不能越权。
5. 并发暂停/收货与模拟轮次安全；重启、断网、还原不产生瞬移或补扣库存。
6. 开关关闭、worker未接入及demo只读状态如实展示；人工补录及未来真实终端来源不能被客户端伪造。
7. 图上能看到道路折线、模拟车辆、进度与来源；关闭页面后无残留轮询。

本次新增自动化验证位于 backend/test/gps-foundation.test.js 和 backend/integration/mysql-gps-foundation.test.js。MySQL8仅做元数据兼容单元测试，不能宣称已在MySQL8实机验收。

## 高德适配注意

3号现有路况请求主要使用show_fields=cost,tmcs。实现道路折线时还需显式请求polyline，读取规划steps中的完整道路坐标；不要只依赖可能缺失的分段路况坐标。高德2.0字段以[官方路径规划文档](https://lbs.amap.com/api/webservice/guide/api/newroute)为准，成功状态但没有有效折线同样不能启动道路模拟。保持5分钟规划缓存；定位每3秒刷新不等于每3秒重新调用高德。


## 007车辆配置补充

车辆的depot_id表示所属粮库，current_depot_id表示登记驻库；收货后驻库转到目标粮库，归属不变，允许安排返程。GET /vehicles支持depot_id、current_depot_id、available_only=1、min_capacity查询，并返回归属/驻库名称、active_task_id及available_for_assignment。

已有库运行npm.cmd run db:vehicles:setup配置演示车辆，默认每库30吨、40吨各一辆，保留旧车和业务记录；正式车辆请通过车辆管理维护。仓管维护本库所属车辆，调度员按调出库的当前驻库选未占用车辆。演示速度、演示车牌和额定载重不是对真实车队、道路条件或合法装载量的认证。

如果调拨数量500吨，而可用单车最大40吨，绑定界面会列出车辆并禁用载重不足项，提示分批制单；不会自动修改原单数量或创建新运输单。需要按当前一单一车流程分批，不能选一辆40吨车运输500吨。

本机2026-12-04配置新增6辆车，原5号500吨草稿、账号、库存、流水和定位均保留。166项单元/接口回归、11组独立MySQL集成回归通过；真实后端查询确认每库2辆可用，20吨武汉出库可选武汉两辆车，500吨被拦截。核对记录位于被忽略的.local-backups/vehicle-fleet-verification.json。
