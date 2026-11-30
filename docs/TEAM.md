> 2026-11-30 范围更新：必做验收及新增统计导出、温湿度告警，以 docs/REQUIREMENTS-ADDENDUM.md 为准。本文原有分工、权限和“预警后续实现”描述发生冲突时，以补充约定为准。新增业务尚待实现。

# 七人协作与交接

## 分工入口

|成员|负责路径和任务|
|---|---|
|1号|config、app、auth、gis、database、部署、合并、接口约定|
|2号|backend/src/modules/master；粮库、物资、库存业务写入及校验|
|3号|backend/src/modules/collection、logistics；三类采集、车辆、路线|
|4号|frontend/index.html、style.css、pages/master；页面框架与主数据界面|
|5号|frontend/pages/collection、logistics；采集及物流界面|
|6号|frontend/pages/gis；地图组件、图层、弹窗、筛选|
|7号|测试、验收、演示、文档修正；反馈到模块负责人|

1号基础已提供只读列表，方便前端先接真实响应；业务负责人替换对应写路由中的 notImplemented 即可。后续业务SQL放模块内 service.js/repository.js，不要把所有逻辑塞进 app.js。

## Git 流程

每位成员首次：

```text
git clone https://github.com/ZLQ-77/grain-depot-system.git
cd grain-depot-system
npm ci
git switch -c feature/member2-master
```

分支示例：feature/member2-master、feature/member3-collection、feature/member4-ui、feature/member5-pages、feature/member6-gis、test/member7-acceptance。

每天先提交自己的修改，再 fetch origin 并合并 origin/main。不要多人同时修改 schema.sql、app.js 和公共api封装；确有必要先协调1号。不要使用强制推送。1号审查功能分支并运行 npm test 后合并，不等第4天才首次联调。

## 四天节点

第1天：基础工程、建表及字段约定、地图聚合接口、一个页面请求成功。
第2天：粮库/物资/库存、采集录入接通，开始异常输入验收。
第3天：车辆与路线、正式GIS联调，晚上冻结功能。
第4天：回归、部署、说明、排练、录屏、备份。

## 验收清单

- [ ] demo/mysql模式在页面与健康接口明确区分。
- [ ] 登录失败返回401，调度员写入返回403，退出后旧token不可用。
- [ ] 粮库新增后刷新仍在，修改后地图一致；重名编码冲突提示清楚。
- [ ] 库存同库同物资唯一；不能负数，可用量不能大于总量。
- [ ] 关联库存、采集记录、路线存在时删除粮库被拒绝或停用。
- [ ] 三类采集数据真正落库，模拟采集刷新后仍可查询。
- [ ] 缺失/未知归属/错误时间按确定的业务策略明确提示。
- [ ] 地图跳过异常坐标但列表保留；无库存、无定位不报错。
- [ ] 每辆车仅显示最新定位，24小时以前的位置显示过期。
- [ ] 地图坐标系统一，路线示意与实际道路区分。
- [ ] 重启后MySQL数据仍在；演示模式不得作为持久化验收。
- [ ] 在最终演示电脑重新初始化空库并跑通流程。
