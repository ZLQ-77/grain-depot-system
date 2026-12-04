$ErrorActionPreference = 'Continue'

Write-Output '============================================'
Write-Output '  修复粮库系统 3000 端口防火墙'
Write-Output '============================================'
Write-Output ''

Write-Output '=== 删除旧的 3000 端口入站规则 ==='
$targets = @()
Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue | ForEach-Object {
  $rule = $_
  $filter = $rule | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
  if ($null -ne $filter -and $filter.LocalPort -eq 3000) { $targets += $rule }
}
foreach ($rule in $targets) {
  try {
    Remove-NetFirewallRule -Name $rule.Name -ErrorAction Stop
    Write-Output ('  已删除: ' + $rule.DisplayName)
  } catch {
    Write-Output ('  删除失败: ' + $rule.DisplayName + ' -> ' + $_.Exception.Message)
  }
}

Write-Output ''
Write-Output '=== 新建全网络放行规则 ==='
try {
  New-NetFirewallRule -DisplayName '粮库系统-3000-全网络放行' `
    -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Any -ErrorAction Stop | Out-Null
  Write-Output '  已新建'
} catch {
  Write-Output ('  新建失败: ' + $_.Exception.Message)
}

Write-Output ''
Write-Output '=== 修复后的 3000 端口规则 ==='
Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue | ForEach-Object {
  $rule = $_
  $filter = $rule | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
  if ($null -ne $filter -and $filter.LocalPort -eq 3000) {
    [PSCustomObject]@{ Name = $rule.DisplayName; Profile = $rule.Profile; Enabled = $rule.Enabled; Action = $rule.Action }
  }
} | Format-Table -AutoSize

Write-Output '=== 当前网络类别（校园网通常是 Public）==='
Get-NetConnectionProfile | Select-Object Name, NetworkCategory | Format-Table -AutoSize

Write-Output '=== 把下面地址发给组员 ==='
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } | ForEach-Object {
  Write-Output ('    http://' + $_.IPAddress + ':3000')
}
Write-Output ''
Write-Output '组员排查顺序：'
Write-Output '  1. 确认连的是同一个校园网'
Write-Output '  2. ping 上面的 IP：不通 -> 校园网隔离了无线设备，需换有线或内网穿透'
Write-Output '  3. ping 通但网页打不开 -> 防火墙还没修好，再双击本脚本一次'
Write-Output ''
Write-Output '只要上面的规则 Profile 显示 Any，防火墙这关就过了。'
