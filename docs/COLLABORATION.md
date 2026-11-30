> 2026-11-30 范围更新：必做验收及新增统计导出、温湿度告警，以 docs/REQUIREMENTS-ADDENDUM.md 为准。本文原有分工、权限和“预警后续实现”描述发生冲突时，以补充约定为准。新增业务尚待实现。

# 七人协作与交接

| 人员 | 目录 | 工作 |
| --- | --- | --- |
| 1号 | config、data、shared、gis、database、根配置 | 骨架、九表、聚合、合并、部署 |
| 2号 | backend/src/modules/master | 粮库、物资、库存写接口 |
| 3号 | backend/src/modules/collection、logistics | 三类采集、车辆和路线接口 |
| 4号 | frontend | 正式布局、主数据页面、共用组件 |
| 5号 | frontend | 采集、车辆、路线页面 |
| 6号 | frontend | 真实GIS组件、图层、详情和坐标适配 |
| 7号 | backend/test、验收文档 | 测试、Bug、演示录屏 |

前端三人先协商文件边界，可分别建立 pages/master、pages/collection、pages/gis。共享 api.js 和 style.css 的变更由4号协调。

## Git

远程origin：https://github.com/ZLQ-77/grain-depot-system.git。
每个人从最新main建立自己的feature分支，例如：

```powershell
git switch main
git pull --ff-only origin main
git switch -c feature/member2-master-data
```

只提交自己的文件，推送分支后开PR，由1号合并。不要强推main，不上传.env、node_modules、数据库密码和个人报告文件。首次main尚无提交时，由1号先建立基线提交后再让组员克隆。

## 四天节点

第1天：表与接口冻结、工程启动、地图数据接口可查询。
第2天：模块接入，7号开始测试，1号每日合并。
第3天：完整联调，晚上冻结功能。
第4天：回归、部署、演示排练、录屏及备份。

## 首轮验收

- 启动后首页和健康接口可访问，清楚显示demo/mysql。
- 未登录访问GIS返回401；调度员写接口返回403。
- 登录后GIS库存汇总正确，地区筛选可用。
- 最新定位按时间而不是最大ID选取，过期定位可识别。
- 空库存、缺失坐标和空数据不会导致500。
- demo模式为只读；MySQL连不上不能伪装连接成功。
- 改动通过npm test；业务开发完成后补真实MySQL的增删改查、外键和事务验收。
