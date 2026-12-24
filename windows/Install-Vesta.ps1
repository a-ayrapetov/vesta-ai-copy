# Installs Vesta AI on this PC and puts it online. No admin rights needed. Run it again to update.
# Paste into PowerShell:
#   irm https://raw.githubusercontent.com/a-ayrapetov/vesta-ai-copy/vesta-rebuild/windows/Install-Vesta.ps1 | iex
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $App = if ($env:VESTA_DIR) { $env:VESTA_DIR } else { Join-Path $env:USERPROFILE 'VestaAI' }   # EDIT: where to install
    $State = Join-Path $App '.local'
    $Code = 'https://codeload.github.com/a-ayrapetov/vesta-ai-copy/zip/refs/heads/vesta-rebuild'
    $PgZip = 'https://get.enterprisedb.com/postgresql/postgresql-17.10-1-windows-x64-binaries.zip'
    $NodeVersion = 'v24.18.0'
    function Say($m) { Write-Host "$(Get-Date -Format HH:mm:ss) [INFO] $m" }
    $tmp = Join-Path $env:TEMP "vesta-install-$(Get-Date -Format yyyyMMddHHmmss)"
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        New-Item -ItemType Directory -Force $State, $tmp | Out-Null
        $firstTime = -not (Test-Path "$App\.env")

        Say "Getting Vesta AI into $App"
        Invoke-WebRequest $Code -OutFile "$tmp\code.zip" -UseBasicParsing
        Expand-Archive "$tmp\code.zip" "$tmp\code"
        $src = (Get-ChildItem "$tmp\code" -Directory)[0].FullName
        & robocopy.exe $src $App /E /XF .env /XD node_modules .git .local /NFL /NDL /NJH /NJS | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "Copy failed (robocopy $LASTEXITCODE)" }

        $major = 0; if (Get-Command node.exe -ErrorAction SilentlyContinue) { $major = [int]((& node.exe -v) -replace '^v(\d+).*', '$1') }
        if ($major -lt 20) {
            Say 'Getting Node.js (runs the app)'
            Invoke-WebRequest "https://nodejs.org/dist/$NodeVersion/node-$NodeVersion-win-x64.zip" -OutFile "$tmp\node.zip" -UseBasicParsing
            Expand-Archive "$tmp\node.zip" "$State\node" -Force
            $nodeDir = "$State\node\node-$NodeVersion-win-x64"
            $env:Path = "$nodeDir;$env:Path"
            $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
            if ($userPath -notlike "*$nodeDir*") { [Environment]::SetEnvironmentVariable('Path', "$nodeDir;$userPath", 'User') }
        }
        if (-not (Test-Path "$State\pgsql\bin\initdb.exe") -and -not (Test-Path 'C:\Program Files\PostgreSQL\17\bin\initdb.exe')) {
            Say 'Getting the database program (about 300 MB, a few minutes)'
            Invoke-WebRequest $PgZip -OutFile "$tmp\pg.zip" -UseBasicParsing
            & tar.exe -xf "$tmp\pg.zip" -C $State pgsql/bin pgsql/lib pgsql/share
            if (-not (Test-Path "$State\pgsql\bin\initdb.exe")) { throw 'The database program did not unpack' }
        }
        if ($firstTime) {
            $busy = Get-NetTCPConnection -State Listen -LocalPort 3000, 3001, 5433 -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($busy) { throw "Port $($busy.LocalPort) is used by $((Get-Process -Id $busy.OwningProcess).ProcessName) on this PC. Close it and run this again." }
            $t = [IO.File]::ReadAllText("$App\.env.example").Replace('@localhost:5432/', '@localhost:5433/')
            $secure = Read-Host 'Paste the Anthropic API key for the smart version, or just press Enter for the free version' -AsSecureString
            $key = [Net.NetworkCredential]::new('', $secure).Password.Trim()
            if ($key -like 'sk-ant-*') { $t = $t.Replace('ANTHROPIC_API_KEY=your_anthropic_api_key', "ANTHROPIC_API_KEY=$key") }
            [IO.File]::WriteAllText("$App\.env", $t); $key = $null; $t = $null
        }
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$App\windows\Share-Vesta.ps1"
        if ($LASTEXITCODE -ne 0) { throw 'It installed but did not go online. The reason is in the red line above.' }
    } catch {
        Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
    } finally {
        if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    }
}
