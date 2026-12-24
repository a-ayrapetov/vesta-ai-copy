# Stops only the Vesta AI server and its private database.
$State = Join-Path (Split-Path -Parent $PSScriptRoot) '.local'
$PidFile = Join-Path $State 'server.pid'
if (Test-Path $PidFile) {
    $id = [int](Get-Content $PidFile)
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    # The number can be reused by Windows, so stop it only if it really is Vesta
    if ($p -and $p.CommandLine -like '*server/index.ts*') { & taskkill.exe /PID $id /T /F | Out-Null }
    Remove-Item $PidFile
}
$Data = Join-Path $State 'pgdata'
if (Test-Path (Join-Path $Data 'postmaster.pid')) {
    $PgBin = @((Join-Path $State 'pgsql\bin'), 'C:\Program Files\PostgreSQL\17\bin') | Where-Object { Test-Path (Join-Path $_ 'pg_ctl.exe') } | Select-Object -First 1
    & "$PgBin\pg_ctl.exe" stop -w -m fast -D $Data | Out-Null
}
# Say 'stopped' only if nothing answers any more
$left = @(Get-NetTCPConnection -State Listen -LocalPort 3000, 5433 -ErrorAction SilentlyContinue)
if ($left.Count) {
    Write-Host "FAILED: still running on port $(($left.LocalPort | Sort-Object -Unique) -join ', ')" -ForegroundColor Red
    exit 1
}
Write-Host 'VERIFY: Vesta AI stopped'
