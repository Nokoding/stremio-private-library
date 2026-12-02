# Re-registers the StremioAddon task so it runs with no console window, then restarts it.
# Also loads the current server.mjs. Run by double clicking fix-hidden.bat.
$ErrorActionPreference = 'Stop'
$Root = 'C:\stremio-addon'
$Log = "$Root\changes.log"
function Note($m) { $l = '{0} {1}' -f (Get-Date -Format s), $m; Add-Content -Path $Log -Value $l; Write-Host $l }
$src = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'start-hidden.vbs'
if (Test-Path $src) { Copy-Item $src "$Root\start-hidden.vbs" -Force }
if (-not (Test-Path "$Root\start-hidden.vbs")) { throw 'start-hidden.vbs not found' }
Note 'CHANGE start-hidden.vbs placed in C:\stremio-addon'
Stop-ScheduledTask -TaskName 'StremioAddon' -ErrorAction SilentlyContinue
$c = Get-NetTCPConnection -LocalPort 7811 -State Listen -ErrorAction SilentlyContinue
if ($c) { Stop-Process -Id $c.OwningProcess -Force; Note "stopped old add-on process $($c.OwningProcess)" }
$act = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$Root\start-hidden.vbs`"" -WorkingDirectory $Root
$trg = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'StremioAddon' -Action $act -Trigger $trg -Settings $set -Description 'Private Stremio add-on (127.0.0.1 only), hidden' -Force | Out-Null
Note 'CHANGE re-registered task StremioAddon to run hidden through wscript'
Start-ScheduledTask -TaskName 'StremioAddon'
Start-Sleep 5
$tok = (Get-Content "$Root\config.json" | ConvertFrom-Json).token
try { $m = Invoke-RestMethod "http://127.0.0.1:7811/$tok/manifest.json"; Note "OK add-on answers after restart, id $($m.id)" } catch { Note "FAIL add-on did not answer: $_" }
