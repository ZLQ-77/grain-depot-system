# 1号车辆定位模拟基础验收记录

日期：2026-12-04。基础版本main 9706056，验证范围为本次GPS基础架构。

## 自动化结果

- npm.cmd test：161项通过，0失败，含新增17项GPS基础验证。
- npm.cmd run test:mysql：9组通过，0失败；各组使用独立临时数据库。
- GPS专用MySQL用例在最终加强后单独复验通过，准确验证uk_transport_vehicle、uk_transport_transfer和uk_gps_active_task，避免只撞到主键而误判其他唯一约束有效。
- MySQL实机版本为5.5.28；MySQL8仅做元数据大小写、整数显示宽度兼容单元验证，没有宣称8.0实机通过。
- 完整旧迁移在006之后重复执行通过；006重复升级通过，修改默认值的真实结构冲突被拒绝。

## 本机上线结果

- 已自动生成SQL备份并执行006；正式库由28表变为31表。
- 原t_user、t_grain_inventory、t_stock_flow、t_transfer、t_vehicle_location使用升级前字段逐表核对行数和SHA256，一致；校验记录保存在被Git忽略的.local-backups/gps006-verification.json。
- 已重启本机后端。/api/health返回200、database=connected。
- /api/gps/capabilities：未登录401；登录后200，schema_ready=true、enabled=false、worker_registered=false、scheduler_running=false。
- /api/transport-tasks明确返回501，不伪造业务已完成。原/api/gis/overview正常返回200。
- 本次未在正式库恢复备份、创建运输任务或生成模拟定位。备份还原和异常构造在独立测试库完成。

## 维护与权限验证

- 后台worker不重入，维护还原等待已进入的轮次完成，关闭服务等待worker退出。
- 还原后running模拟转paused，运行器停止；库存和调拨数据不因动画变化。
- 有发运授权的调度员和企业管理员可获模拟/关联权限，仓管与系统管理员不新增这两项权限；收回调度授权后即时撤销。
- 任务轨迹查询按调出或调入库授权；伪造GPS_DEVICE来源的人工请求被400拒绝，正常人工定位以MANUAL入库。

## 待组员完成

1. 2号实现运输任务绑定及与发运、收货的状态联动。
2. 3号实现高德完整道路折线、worker、模拟控制与异常业务。
3. 4号接导航和公共状态，5号接控制页，6号接道路/车辆/轨迹图层，7号验收端到端。

这些业务接口目前仍标记scaffold。本记录证明1号基础结构与维护机制已验证，不代表完整GPS模拟或真实GPS设备已接通。具体约定见[GPS_HANDOFF.md](GPS_HANDOFF.md)。
