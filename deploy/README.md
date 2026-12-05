# 可选统一部署工具

日常前台运行使用根目录“启动粮库系统.cmd”或npm.cmd start。本目录保留后台运行及诊断工具，不需要重复的根目录快捷方式。

安装依赖并配置MySQL模式的.env后，可在项目根目录执行：

- node deploy/unified.mjs start：后台启动并检查健康状态。
- node deploy/unified.mjs status：查看运行状态。
- node deploy/unified.mjs check：演示前检查。
- node deploy/unified.mjs stop：停止该工具启动的后端，不停止MySQL。
- node deploy/unified.mjs backup：通过mysqldump备份至本机.local-backups目录。

也可使用本目录对应的start.cmd、status.cmd、check.cmd、stop.cmd、backup.cmd。不要同时使用两种启动方式重复占用3000端口。后台运行记录写入deploy/.runtime，不作为交付内容。

同网络其他设备需使用服务器的可访问主机名或局域网IP，并配置HOST=0.0.0.0与必要的防火墙规则。localhost仅指访问者自己的电脑。公网长期访问需另行部署服务器。
