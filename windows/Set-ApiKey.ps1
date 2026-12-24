# Asks for the Anthropic API key (hidden while typing) and saves it in .env on this PC, which git ignores.
$ErrorActionPreference = 'Stop'
$envFile = Join-Path (Split-Path -Parent $PSScriptRoot) '.env'
if (-not (Test-Path $envFile)) { Write-Host 'Run "Start Vesta" once first.' -ForegroundColor Red; exit 1 }
$secure = Read-Host 'Paste the Anthropic API key, then press Enter' -AsSecureString
$key = [Net.NetworkCredential]::new('', $secure).Password.Trim()
if ($key -notlike 'sk-ant-*') { Write-Host 'That does not look like an Anthropic key (sk-ant-...). Nothing changed.' -ForegroundColor Red; exit 1 }
$lines = [IO.File]::ReadAllLines($envFile) | ForEach-Object { if ($_ -like 'ANTHROPIC_API_KEY=*') { "ANTHROPIC_API_KEY=$key" } else { $_ } }
[IO.File]::WriteAllLines($envFile, [string[]]$lines)
& "$PSScriptRoot\Stop-Vesta.ps1"
& "$PSScriptRoot\Start-Vesta.ps1"
