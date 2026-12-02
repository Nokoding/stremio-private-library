# Installs the private Stremio add-on into C:\stremio-addon. Run as your normal user in PowerShell.
# Every change is appended to C:\stremio-addon\changes.log so 99-rollback.ps1 can undo it.
param(
  [switch]$InstallFfmpeg,   # winget install Gyan.FFmpeg if ffmpeg is missing
  [switch]$SkipPower,       # do not touch sleep or lid settings
  [switch]$EnableServe      # run tailscale serve for 127.0.0.1:7811 on https 443 (only if serve is currently empty)
)
$ErrorActionPreference = 'Stop'
$Root = 'C:\stremio-addon'
$Src  = Split-Path -Parent $MyInvocation.MyCommand.Path | Split-Path -Parent
$Port = 7811
New-Item -ItemType Directory -Force -Path $Root, "$Root\library", "$Root\cache", "$Root\logs", "$Root\backup" | Out-Null
$Log = "$Root\changes.log"
function Note($m) { $l = '{0} {1}' -f (Get-Date -Format s), $m; Add-Content -Path $Log -Value $l; Write-Host $l }

Note "INSTALL start, source $Src"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js not found. Install Node 22 or newer, then rerun.' }
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  if ($InstallFfmpeg) { Note 'CHANGE winget install Gyan.FFmpeg'; winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements; $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User'); if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { throw 'ffmpeg installed but not on PATH yet. Sign out and in, then rerun.' } }
  else { throw 'ffmpeg not found. Rerun with -InstallFfmpeg or install it yourself.' }
}
if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) { throw 'tailscale CLI not found.' }
if (Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue) { throw "Port $Port is in use." }

Copy-Item "$Src\server.mjs" "$Root\server.mjs" -Force
Note 'CHANGE copied server.mjs'

$ts = tailscale status --json | ConvertFrom-Json
$dns = $ts.Self.DNSName.TrimEnd('.')
if (-not $dns) { throw 'No tailnet DNS name. Is Tailscale connected with MagicDNS on?' }
if (-not (Test-Path "$Root\config.json")) {
  $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $tok = ($b | ForEach-Object { $_.ToString('x2') }) -join ''
  $cfg = [ordered]@{ host='127.0.0.1'; port=$Port; token=$tok; baseUrl="https://$dns"; libraryDir='library'; cacheDir='cache'; ffmpeg='ffmpeg'; ffprobe='ffprobe'; encoder='libx264' }
  $cfg | ConvertTo-Json | Set-Content -Path "$Root\config.json" -Encoding ascii
  icacls "$Root\config.json" /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
  Note 'CHANGE wrote config.json (token generated, file readable only by this user)'
}

if (-not $SkipPower) {
  powercfg /export "$Root\backup\power-scheme.pow" SCHEME_CURRENT | Out-Null
  $q = powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE | Out-String
  $lid = powercfg /query SCHEME_CURRENT SUB_BUTTONS LIDACTION | Out-String
  Add-Content "$Root\backup\power-before.txt" "$q`n$lid"
  Note 'BACKUP exported power scheme and saved values to backup\'
  powercfg /change standby-timeout-ac 0
  powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
  powercfg /setactive SCHEME_CURRENT
  Note 'CHANGE power: sleep never and lid close does nothing, on AC only. Battery behavior unchanged.'
}

Copy-Item "$Src\deploy\start-hidden.vbs" "$Root\start-hidden.vbs" -Force
Note 'CHANGE copied start-hidden.vbs'
$act = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$Root\start-hidden.vbs`"" -WorkingDirectory $Root
$trg = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'StremioAddon' -Action $act -Trigger $trg -Settings $set -Description 'Private Stremio add-on (127.0.0.1 only)' -Force | Out-Null
Note 'CHANGE registered scheduled task StremioAddon (at logon, restarts on failure)'
Start-ScheduledTask -TaskName 'StremioAddon'
Start-Sleep 4
$tok = (Get-Content "$Root\config.json" | ConvertFrom-Json).token
try { $m = Invoke-RestMethod "http://127.0.0.1:$Port/$tok/manifest.json"; Note "OK local manifest answers, id $($m.id)" } catch { Note "FAIL local manifest: $_" }

if ($EnableServe) {
  $cur = (tailscale serve status 2>&1) -join ' '
  if ($cur -match 'No serve config') {
    $o = "$Root\logs\serve-output.txt"
    $p = Start-Process tailscale -ArgumentList @('serve','--bg','--https=443',"http://127.0.0.1:$Port") -NoNewWindow -PassThru -RedirectStandardOutput $o -RedirectStandardError "$o.err"
    if (-not $p.WaitForExit(25000)) { Stop-Process -Id $p.Id -Force; Note 'FAIL tailscale serve did not finish in 25 s. Most likely HTTPS certificates are not enabled in the admin console. See logs\serve-output.txt' }
    else { Note ('CHANGE tailscale serve --bg --https=443 http://127.0.0.1:7811 (tailnet only, not Funnel), exit ' + $p.ExitCode) }
    Note ('serve output: ' + ((Get-Content $o, "$o.err" -ErrorAction SilentlyContinue) -join ' | '))
  } else { Note "SKIP tailscale serve: an existing serve config was found, not touching it: $cur" }
}
Write-Host "`nManifest URL (tailnet only): https://$dns/$tok/manifest.json"
Write-Host 'Treat that URL like a password. Do not post it anywhere.'
