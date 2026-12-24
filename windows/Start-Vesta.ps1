# Starts Vesta AI on this PC. First run installs everything; later runs take seconds.
# Uses its own database (port 5433, data in the .local folder next to the app); any other Postgres here is not touched.
[CmdletBinding()]
param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$App   = Split-Path -Parent $PSScriptRoot
# Not in AppData: Windows redirects that folder for programs started from Store apps,
# so two ways of starting Vesta would see two different databases.
$State = Join-Path $App '.local'
$Data  = Join-Path $State 'pgdata'
$PgBin = @((Join-Path $State 'pgsql\bin'), 'C:\Program Files\PostgreSQL\17\bin') | Where-Object { Test-Path (Join-Path $_ 'initdb.exe') } | Select-Object -First 1   # EDIT: Postgres program folder
$PgPort = 5433                                  # EDIT: database port
$Url   = 'http://localhost:3000'
$Log   = Join-Path $State 'server.log'
$ErrLog = Join-Path $State 'server-error.log'
function Say($m) { Write-Host "$(Get-Date -Format HH:mm:ss) [INFO] $m" }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" } }
function Healthy { try { (Invoke-WebRequest "$Url/api/health" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false } }

try {
    New-Item -ItemType Directory -Force $State | Out-Null
    Set-Location $App
    $env:PGPASSWORD = 'vesta'   # local throwaway database, reachable from this PC only

    if (-not (Test-Path (Join-Path $Data 'PG_VERSION'))) {
        Say 'Creating the private database (first run only)'
        $pw = Join-Path $State 'pw.tmp'
        [IO.File]::WriteAllText($pw, 'vesta')
        & "$PgBin\initdb.exe" -D $Data -U vesta -A scram-sha-256 "--pwfile=$pw" -E UTF8 --locale=C | Out-Null
        $code = $LASTEXITCODE; Remove-Item $pw
        if ($code -ne 0) { throw "initdb failed (exit $code)" }
    }
    & "$PgBin\pg_isready.exe" -h localhost -p $PgPort -q
    if ($LASTEXITCODE -ne 0) {
        Say 'Starting the database'
        $argLine = "start -w -D `"$Data`" -l `"$State\postgres.log`" -o `"-p $PgPort -h localhost`""
        $p = Start-Process "$PgBin\pg_ctl.exe" $argLine -WindowStyle Hidden -PassThru
        $p.WaitForExit(60000) | Out-Null
        & "$PgBin\pg_isready.exe" -h localhost -p $PgPort -q; Check 'Database start'
    }
    $has = & "$PgBin\psql.exe" -h localhost -p $PgPort -U vesta -d postgres -tAc "select 1 from pg_database where datname='vesta_ai'"
    if ("$has".Trim() -ne '1') { & "$PgBin\createdb.exe" -h localhost -p $PgPort -U vesta vesta_ai; Check 'createdb' }

    if (-not (Test-Path '.env')) {
        $t = [IO.File]::ReadAllText("$App\.env.example").Replace('@localhost:5432/', "@localhost:$PgPort/")
        [IO.File]::WriteAllText("$App\.env", $t)
    }
    # The marker holds the package list's fingerprint, so an update installs what it needs
    $Marker = Join-Path $State 'installed.txt'
    $want = (Get-FileHash 'package-lock.json').Hash
    if (-not (Test-Path $Marker) -or -not (Test-Path 'node_modules') -or ([IO.File]::ReadAllText($Marker) -ne $want)) {
        Say 'Installing packages (first run or after an update, a few minutes)'
        & npm.cmd ci --no-audit --no-fund --loglevel=error; Check 'npm ci'
        & npx.cmd drizzle-kit push --force; Check 'Database tables'
        & npm.cmd run catalog:ingest; Check 'Demo products'
        [IO.File]::WriteAllText($Marker, $want)
    }
    if (-not (Healthy)) {
        Say 'Starting the app'
        $node = (Get-Command node.exe).Source
        $s = Start-Process $node '"node_modules\tsx\dist\cli.mjs" server/index.ts' -WorkingDirectory $App -WindowStyle Hidden -PassThru -RedirectStandardOutput $Log -RedirectStandardError $ErrLog
        [IO.File]::WriteAllText("$State\server.pid", "$($s.Id)")
        $until = (Get-Date).AddSeconds(60)
        while (-not (Healthy)) {
            if ($s.HasExited -or (Get-Date) -gt $until) { throw "The app did not start. See $ErrLog" }
            Start-Sleep -Milliseconds 700
        }
    }
    Write-Host "VERIFY: Vesta AI is running at $Url" -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process $Url }
} catch {
    Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
