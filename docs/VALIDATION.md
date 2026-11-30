# 基础工程验证记录

本次框架的11项自动化测试全部通过，覆盖HTTP登录与退出、角色限制、静态首页、列表分页、预留接口501、地区状态筛选、库存汇总、最新采集与定位、过期定位、缺失数据、无效坐标、密码哈希和北京时间解析。

npm run check已通过；后端和前端各JavaScript文件另作完整语法检查。依赖安装及package-lock.json已完成。

本机MySQL连接检查返回ER_ACCESS_DENIED_ERROR。当前未提供可用数据库凭据，未创建或修改本机数据库。schema.sql、seed.sql和初始化脚本已经写好，但建表及mysql数据模式尚未实机验收。负责人在本地.env填写正确账号密码及SEED_PASSWORD后，运行npm run db:init、npm run db:check并切换DATA_MODE=mysql。

页面通过HTTP静态服务检查，未进行浏览器视觉验收。当前仅为基础联调页面，正式GIS地图和管理编辑页由对应负责人完成。

仓库已连接origin。没有执行远程推送；本地代码与Git状态以最终交接为准。
