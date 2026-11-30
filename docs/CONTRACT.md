> 2026-11-30 范围更新：必做验收及新增统计导出、温湿度告警，以 docs/REQUIREMENTS-ADDENDUM.md 为准。本文原有分工、权限和“预警后续实现”描述发生冲突时，以补充约定为准。新增业务尚待实现。

# 接口与数据约定

## 范围与表

以最新《第11组Grain Shield粮库主数据管理、数据采集与GIS可视化系统报告(1)》为范围依据，结构化报告提供数据库设计基础，可行性报告中的预警调度属于远期规划。

九表：t_grain_depot、t_grain_material、t_grain_inventory、t_weather_data、t_iot_data、t_vehicle、t_vehicle_location、t_route、t_user。字段详见 database/schema.sql。

## 通用规则

- URL统一 /api；请求和响应字段 snake_case，与数据库保持一致。
- BIGINT编号在JSON中返回字符串，避免前端精度损失。
- 数量单位吨、距离千米；DECIMAL在计算汇总时转数值，业务写入时保持小数精度。
- 返回 { code:0, message:"成功", data:... }；错误使用对应HTTP状态及非零code。
- 401未登录，403无权限，400参数错误，404不存在，501接口待模块负责人实现。
- 除健康检查和登录外，均需要 Authorization: Bearer <token>。
- 列表支持page、page_size（1至100）、keyword及对应资源的depot_id/material_id/vehicle_id/area_code/status精确筛选。
- 列表响应data为 {items,total,page,page_size,data_mode}。
- 采集时间范围筛选尚待3号在采集模块实现，不要把只读联调接口当作完整业务查询。
- 数据库DATETIME按北京时间（+08:00）解释；JSON新生成时间使用带Z的ISO8601。
- 权限按最新报告：粮库管理员维护业务，调度员只读，系统管理员负责用户管理。当前无按库数据隔离；如需隔离先补用户-粮库关系。

## 已实现接口

| 方法 | 地址 | 说明 |
| --- | --- | --- |
| GET | /api/health | 健康及数据模式 |
| POST | /api/auth/login | body: username,password；返回token和user |
| GET | /api/auth/me | 当前用户 |
| POST | /api/auth/logout | 撤销当前token |
| GET | /api/gis/overview | 地图聚合，地区前缀area_code，status默认正常，可传全部 |
| GET | /api/depots、/api/materials、/api/inventories | 只读联调列表 |
| GET | /api/vehicles、/api/routes | 只读联调列表 |
| GET | /api/collections/iot、/weather、/locations | 只读采集列表，weather和locations完整前缀同iot |

上述资源列表后加 /:id 可查单条。业务维护POST、PUT、DELETE仅预留并返回501；采集仅预留POST。POST /api/collections/iot/simulate待3号实现。/api/users为用户管理扩展入口，仅系统管理员可访问，当前返回501。

## GIS响应

data包含data_mode、generated_at、coordinate_system、summary、depots、vehicles、routes、warnings和notes。

- depots中每条含基础字段、coordinate_valid、分品种inventory、库存汇总、latest_iot、latest_weather。
- 默认只读运行状态正常的粮库；库存为空返回空数组及“暂无库存数据”。
- 非法坐标仍保留数据，由coordinate_valid=false提示地图不渲染。当前采用近似中国大陆包围框，不是精确国界校验。
- 最新采集按采集时间选取，同时间按自增编号选取；不以入库顺序代替采集时间。
- vehicles包含latest_location、is_stale；超过24小时的最后定位应灰色展示。没有定位返回null。
- 车辆无地区归属，当前返回全部车辆；地区/状态筛选仅作用于粮库，两端均命中的路线随之返回。
- routes.coordinates为[[经度,纬度],[经度,纬度]]，geometry_type=schematic；不能当作道路导航线路。
- 聚合接口用于课程级小数据量；当前读取八表快照，正式大数据量接入前应改为定向SQL分页/聚合。

## 待实现业务约束

2号：同库同物资唯一；库存和可用数量非负且可用不大于库存；各库存占用库容合计不超总库容；关联数据存在；删除受外键限制；写操作使用参数化SQL和事务。禁止在demo模式返回假成功。

3号：温度-60至100、湿度0至100；经纬度合法；时间格式及未来时间校验；只允许既定状态；真实写入后返回新增记录。
报告中“未知粮库也保留IoT记录”与外键存在冲突。本框架保留可空depot_id以容纳关联异常，但未实现写逻辑；3号实现时应将未知关联存为NULL，并保存原始来源编号（需负责人批准补字段），或采用拒绝并提示的简化方案。不要关闭外键。

密码使用scrypt哈希，不存明文。系统状态、粮情异常状态、数据质量状态为不同概念，本框架不判断粮情安全阈值。
