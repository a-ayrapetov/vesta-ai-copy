# Takes the shared copy offline. Your own http://localhost:3000 keeps running.
param([switch]$KeepLink)   # -KeepLink leaves the tunnel up, for an update
$State = Join-Path (Split-Path -Parent $PSScriptRoot) '.local'
foreach ($x in @(@('tunnel.pid', '*cloudflared*'), @('shared.pid', '*dist/index.js*'))) {
    $file = Join-Path $State $x[0]
    if (-not (Test-Path $file) -or ($KeepLink -and $x[0] -eq 'tunnel.pid')) { continue }
    $id = [int](Get-Content $file)
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    if ($p -and $p.CommandLine -like $x[1]) { Stop-Process -Id $id -Force }
    Remove-Item $file
}
Write-Host 'VERIFY: sharing is off'
