# Puts a password-locked copy of Vesta AI on a public web address, for testing.
# The address works while this PC is on and changes each time this runs. Your own http://localhost:3000 is not affected.
[CmdletBinding()] param()
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$App = Split-Path -Parent $PSScriptRoot
$State = Join-Path $App '.local'
$Port = 3001                       # EDIT: port of the shared copy
$ChatsPerDay = 300                 # EDIT: chat messages a day, all visitors together
$Tunnel = Join-Path $State 'cloudflared.exe'
$TunnelLog = Join-Path $State 'tunnel.log'
$Card = Join-Path $App 'Message for Anisa.txt'
function Say($m) { Write-Host "$(Get-Date -Format HH:mm:ss) [INFO] $m" }
function Status($url, $pass) {
    $h = @{}
    if ($pass) { $h.Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("vesta:$pass")) }
    try { [int](Invoke-WebRequest $url -Headers $h -UseBasicParsing -TimeoutSec 15).StatusCode }
    catch { if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } }
}
try {
    # A tunnel that is still up is kept, so the link people already have goes on working
    $url = $null; $PidFile = Join-Path $State 'tunnel.pid'; $UrlFile = Join-Path $State 'tunnel-url.txt'
    if ((Test-Path $PidFile) -and (Test-Path $UrlFile)) {
        $tp = Get-CimInstance Win32_Process -Filter "ProcessId=$([int](Get-Content $PidFile))"
        if ($tp -and $tp.CommandLine -like '*cloudflared*') { $url = [IO.File]::ReadAllText($UrlFile).Trim() }
    }
    if ($url) { & "$PSScriptRoot\Stop-Sharing.ps1" -KeepLink } else { & "$PSScriptRoot\Stop-Sharing.ps1" }
    & "$PSScriptRoot\Start-Vesta.ps1" -NoBrowser
    if ($LASTEXITCODE -eq 1) { throw 'The app itself did not start' }
    Set-Location $App

    if (-not (Test-Path $Tunnel)) {
        Say 'Downloading the tunnel program from Cloudflare (first time only)'
        Invoke-WebRequest 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile "$Tunnel.new" -UseBasicParsing
        $sig = Get-AuthenticodeSignature "$Tunnel.new"
        if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Cloudflare') { Remove-Item "$Tunnel.new"; throw "The download is not signed by Cloudflare ($($sig.Status))" }
        Move-Item "$Tunnel.new" $Tunnel
    }

    Say 'Building the public version'
    $ErrorActionPreference = 'Continue'
    & npm.cmd run build *> (Join-Path $State 'build.log')
    $code = $LASTEXITCODE; $ErrorActionPreference = 'Stop'
    if ($code -ne 0) { throw "The build failed, see .local\build.log" }

    # The password is made once and kept, so it stays the same when the address changes
    $PassFile = Join-Path $State 'site-password.txt'
    if (-not (Test-Path $PassFile)) {
        $bytes = New-Object byte[] 10
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($bytes); $rng.Dispose()
        [IO.File]::WriteAllText($PassFile, 'vesta-' + (-join ($bytes | ForEach-Object { 'abcdefghjkmnpqrstuvwxyz23456789'[$_ % 31] })))
    }
    $pass = [IO.File]::ReadAllText($PassFile).Trim()

    Say 'Starting the locked copy'
    $set = @{ SITE_PASSWORD = $pass; NODE_ENV = 'production'; PORT = "$Port"; HOST = '127.0.0.1'; TRUST_PROXY = '1'; COOKIE_SECURE = 'true'; CHAT_LIMIT_PER_DAY = "$ChatsPerDay" }
    foreach ($k in $set.Keys) { [Environment]::SetEnvironmentVariable($k, $set[$k]) }
    $s = Start-Process (Get-Command node.exe).Source 'dist/index.js' -WorkingDirectory $App -WindowStyle Hidden -PassThru -RedirectStandardOutput "$State\shared.log" -RedirectStandardError "$State\shared-error.log"
    foreach ($k in $set.Keys) { [Environment]::SetEnvironmentVariable($k, $null) }
    [IO.File]::WriteAllText("$State\shared.pid", "$($s.Id)")
    $local = "http://127.0.0.1:$Port/api/health"
    for ($i = 0; $i -lt 30 -and (Status $local $pass) -ne 200; $i++) { if ($s.HasExited) { break }; Start-Sleep 1 }
    if ((Status $local $pass) -ne 200) { throw 'The locked copy did not start, see .local\shared-error.log' }
    # Never open the tunnel unless the lock really holds
    if ((Status $local $null) -ne 401) { throw 'The password lock is not working, so nothing was put online' }

    if (-not $url) {
    Say 'Opening the public address'
    if (Test-Path $TunnelLog) { Remove-Item $TunnelLog }
    $t = Start-Process $Tunnel "tunnel --no-autoupdate --url http://127.0.0.1:$Port --logfile `"$TunnelLog`"" -WindowStyle Hidden -PassThru
    [IO.File]::WriteAllText("$State\tunnel.pid", "$($t.Id)")
    for ($i = 0; $i -lt 40 -and -not $url; $i++) {
        Start-Sleep 1
        if (Test-Path $TunnelLog) { $m = Select-String $TunnelLog -Pattern 'https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1; if ($m) { $url = $m.Matches[0].Value } }
    }
    if (-not $url) { throw 'Cloudflare gave no address, see .local\tunnel.log' }
    [IO.File]::WriteAllText($UrlFile, $url)
    }
    # Ask Cloudflare's own DNS where the address is. Asking the home router seconds after the
    # address is made gets "does not exist", and the router then keeps repeating that.
    $site = ([uri]$url).Host; $ip = $null
    for ($i = 0; $i -lt 30 -and -not $ip; $i++) {
        $ip = Resolve-DnsName $site -Server 1.1.1.1 -Type A -DnsOnly -ErrorAction SilentlyContinue | Where-Object IPAddress | Select-Object -First 1 -ExpandProperty IPAddress
        if (-not $ip) { Start-Sleep 2 }
    }
    if (-not $ip) { throw 'The new address did not appear in DNS' }
    function Public($pass) {
        $a = @('-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '15', '--resolve', "${site}:443:$ip")
        if ($pass) { $a += @('-u', "vesta:$pass") }
        & curl.exe @a "$url/api/health"
    }
    for ($i = 0; $i -lt 20 -and (Public $pass) -ne '200'; $i++) { Start-Sleep 2 }
    $open = Public $pass; $shut = Public $null
    if ($open -ne '200') { throw "The public address does not answer (got $open)" }
    if ($shut -ne '401') { throw "The address did not ask for the password (got $shut)" }
    $text = @"
Hey Anisa, I fixed your app. Tap this and it opens, nothing to install and no login:

$url/?key=$pass

Two things to try:
1. In the chat, ask for clothes you would really buy, then tap Buy at store.
2. Tap the menu, then My Fit, then Use a photo. Put in your height and a head to feet photo.

"Try it on" isn't finished yet, so skip that one. Send me a screenshot of anything that looks wrong.
"@
    [IO.File]::WriteAllText($Card, $text)
    try { Set-Clipboard -Value $text } catch { }
    Write-Host "VERIFY: $url  with password: $open  without: $shut" -ForegroundColor Green
    Write-Host 'The message for Anisa is copied. Paste it to her. It is also in "Message for Anisa.txt".'
} catch {
    Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
    & "$PSScriptRoot\Stop-Sharing.ps1"
    exit 1
}
