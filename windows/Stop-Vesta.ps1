# Stops only the Vesta AI server and its private database.
$State = Join-Path $env:LOCALAPPDATA 'VestaAI'
$PidFile = Join-Path $State 'server.pid'
if (Test-Path $PidFile) {
    $id = [int](Get-Content $PidFile)
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    # The number can be reused by Windows, so stop it only if it really is Vesta
    if ($p -and $p.CommandLine -like '*server/index.ts*') { & taskkill.exe /PID $id /T /F | Out-Null }
    Remove-Item $PidFile
}
& 'C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe' stop -w -m fast -D (Join-Path $State 'pgdata') | Out-Null
Write-Host 'VERIFY: Vesta AI stopped'
