$ErrorActionPreference = 'Continue'

Write-Output '============================================'
Write-Output '  修复粮库系统 3000 端口防火墙'
Write-Output '============================================'
Write-Output ''

# 先删掉旧的只针对专用网络的规则（若存在），避免混淆
Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue |
  Where-Object { ($_.DisplayName -like '*粮库系统*3000*') } |
  Remove-NetFirewallRule -ErrorAction SilentlyContinue

# 添加对所有网络类型（公用/专用/域）生效的放行规则
New-NetFirewallRule -DisplayName '粮库系统-3000-全网络放行' `
  -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Any -ErrorAction SilentlyContinue | Out-Null

Write-Output '=== 当前 3000 端口入站放行规则 ==='
Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue |
  Where-Object { $_.Enabled -eq $true -and $_.Action -eq 'Allow' } |
  ForEach-Object {
    $r = $_
    $f = $r | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
    if ($f.LocalPort -eq 3000) {
      [PSCustomObject]@{ Name = $r.DisplayName; Profile = $r.Profile; Protocol = $f.Protocol; Port = $f.LocalPort }
    }
  } | Format-Table -AutoSize

Write-Output '=== 当前网络类别 ==='
Get-NetConnectionProfile | Select-Object Name, NetworkCategory | Format-Table -AutoSize

Write-Output '修好后把地址发给组员：'
Write-Output '    http://10.162.9.41:3000'
Write-Output '（IP 若变了，双击「查看访问地址.cmd」重新查）'
Write-Output ''
Write-Output '让组员先 ping 10.162.9.41：'
Write-Output '  - ping 通但网页打不开 -> 防火墙问题，本脚本已修，再试'
Write-Output '  - ping 都不通 -> 校园网隔离了设备，脚本解决不了'
