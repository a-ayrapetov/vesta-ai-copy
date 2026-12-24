# Takes the shared copy offline. Your own http://localhost:3000 keeps running.
$State = Join-Path (Split-Path -Parent $PSScriptRoot) '.local'
foreach ($x in @(@('tunnel.pid', '*cloudflared*'), @('shared.pid', '*dist/index.js*'))) {
    $file = Join-Path $State $x[0]
    if (-not (Test-Path $file)) { continue }
    $id = [int](Get-Content $file)
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    if ($p -and $p.CommandLine -like $x[1]) { Stop-Process -Id $id -Force }
    Remove-Item $file
}
Write-Host 'VERIFY: sharing is off'
