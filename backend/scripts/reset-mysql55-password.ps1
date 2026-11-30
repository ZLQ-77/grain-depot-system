# MySQL 5.5 on this computer. Run interactively; never accepts passwords as command arguments.
$ErrorActionPreference = 'Stop'
$scriptPath = $PSCommandPath
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile','-NoExit','-ExecutionPolicy','Bypass','-File',('"' + $scriptPath + '"'))
    exit
}
$bin = 'C:\Program Files (x86)\MySQL\MySQL Server 5.5\bin'
$configPath = 'C:\Program Files (x86)\MySQL\MySQL Server 5.5\my.ini'
$service = Get-Service -Name 'MySQL'
$mysql = Join-Path $bin 'mysql.exe'
$mysqld = Join-Path $bin 'mysqld.exe'
$mysqladmin = Join-Path $bin 'mysqladmin.exe'
foreach ($path in @($mysql,$mysqld,$mysqladmin,$configPath)) {
    if (-not (Test-Path -LiteralPath $path)) { throw ('Missing file: ' + $path) }
}
Write-Host 'This resets local MySQL root accounts only. Existing databases are preserved.'
Write-Host 'MySQL service will be temporarily stopped.'
$secure = Read-Host 'New MySQL root password (8+ characters)' -AsSecureString
$confirm = Read-Host 'Repeat new password' -AsSecureString
function Read-Plain($value) {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
$password = Read-Plain $secure
$confirmation = Read-Plain $confirm
if ($password.Length -lt 8 -or $password.Length -gt 128 -or $password.Contains("`r") -or $password.Contains("`n")) {
    throw 'Password must contain 8-128 characters without line breaks.'
}
if ($password -cne $confirmation) { throw 'Passwords do not match. No changes made.' }
$tempDir = Join-Path $env:TEMP ('grain-mysql-reset-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir | Out-Null
# Restrict plaintext temporary credentials to this user, SYSTEM and administrators.
$acl = Get-Acl -LiteralPath $tempDir
$acl.SetAccessRuleProtection($true,$false)
foreach ($sid in @($identity.User.Value,'S-1-5-18','S-1-5-32-544')) {
    $rule = New-Object Security.AccessControl.FileSystemAccessRule(
        (New-Object Security.Principal.SecurityIdentifier($sid)),
        'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $tempDir -AclObject $acl
$initFile = Join-Path $tempDir 'reset.sql'
$clientFile = Join-Path $tempDir 'client.ini'
$sqlPassword = $password.Replace('\','\\').Replace("'","''")
$optionPassword = $password.Replace('\','\\').Replace('"','\"')
$sql = "UPDATE mysql.user SET Password=PASSWORD('$sqlPassword') WHERE User='root' AND Host IN ('localhost','127.0.0.1','::1');`r`nFLUSH PRIVILEGES;`r`n"
[IO.File]::WriteAllText($initFile,$sql,(New-Object Text.UTF8Encoding($false)))
$client = "[client]`r`nuser=root`r`npassword=`"$optionPassword`"`r`nhost=127.0.0.1`r`nport=3306`r`ndefault-character-set=utf8mb4`r`n"
[IO.File]::WriteAllText($clientFile,$client,(New-Object Text.UTF8Encoding($false)))
$process = $null
$serviceStopped = $false
$shutdownConfirmed = $true
try {
    Stop-Service -Name 'MySQL'
    (Get-Service 'MySQL').WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))
    $serviceStopped = $true
    $process = Start-Process -FilePath $mysqld -ArgumentList @(
        ('--defaults-file="' + $configPath + '"'),
        ('--init-file="' + $initFile + '"'),
        '--bind-address=127.0.0.1','--port=3306'
    ) -WindowStyle Hidden -PassThru
    $shutdownConfirmed = $false
    $ready = $false
    for ($attempt=0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Seconds 1
        $process.Refresh()
        if ($process.HasExited) { throw 'Temporary MySQL server exited. Check the MySQL error log.' }
        & $mysql ("--defaults-extra-file=" + $clientFile) '--connect-timeout=2' '--batch' '--skip-column-names' '-e' 'SELECT 1' 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    }
    if (-not $ready) { throw 'Password verification timed out. Check the MySQL error log.' }
    Write-Host 'New password verified. Restoring normal MySQL service...'
} finally {
    if ($process) {
        $process.Refresh()
        if ($process.HasExited) { $shutdownConfirmed = $true }
        else {
            & $mysqladmin ("--defaults-extra-file=" + $clientFile) '--connect-timeout=3' 'shutdown' 2>$null | Out-Null
            $shutdownConfirmed = $process.WaitForExit(30000)
        }
    }
    if ($serviceStopped -and $shutdownConfirmed) {
        Start-Service -Name 'MySQL'
        (Get-Service 'MySQL').WaitForStatus('Running',[TimeSpan]::FromSeconds(30))
    }
    $password = $null
    $confirmation = $null
    # Only remove files created by this invocation; do not recursively delete directories.
    Remove-Item -LiteralPath $initFile,$clientFile -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $tempDir -ErrorAction SilentlyContinue
    if (-not $shutdownConfirmed) {
        Write-Warning 'Temporary server could not be stopped normally. Do not start another server. Contact the project maintainer.'
    }
}
if (-not $shutdownConfirmed) { throw 'Manual recovery required.' }
Write-Host 'Finished. Update DB_PASSWORD in D:\grain-depot-system\.env with your new password.'
Write-Host 'Then run: npm.cmd run db:init'
Read-Host 'Press Enter to close'
