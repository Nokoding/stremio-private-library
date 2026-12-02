# Undoes what 01-install.ps1 did. Keeps your library and the folder unless -RemoveFolder is given.
param([switch]$RemoveFolder, [switch]$UninstallFfmpeg)
$Root = 'C:\stremio-addon'; $Log = "$Root\changes.log"
function Note($m) { $l = '{0} {1}' -f (Get-Date -Format s), $m; Add-Content -Path $Log -Value $l -ErrorAction SilentlyContinue; Write-Host $l }
Note 'ROLLBACK start'
if (Get-ScheduledTask -TaskName 'StremioAddon' -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName 'StremioAddon' -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName 'StremioAddon' -Confirm:$false; Note 'UNDO removed scheduled task'
}
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*stremio-addon*server.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Note "UNDO stopped node $($_.ProcessId)" }
if ((Get-Content $Log -ErrorAction SilentlyContinue) -match 'CHANGE tailscale serve') { tailscale serve --https=443 off; Note 'UNDO tailscale serve off (https 443)' }
if (Test-Path "$Root\backup\power-scheme.pow") {
  Write-Host 'Power: restoring the exported scheme as a new plan and making it active.'
  $out = powercfg /import "$Root\backup\power-scheme.pow"
  $guid = ($out | Select-String '[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}').Matches.Value
  if ($guid) { powercfg /setactive $guid; Note "UNDO power plan restored from backup as $guid (old edited plan remains in the list, delete it in Power Options if you like)" }
}
if ($UninstallFfmpeg -and ((Get-Content $Log) -match 'CHANGE winget install Gyan.FFmpeg')) { winget uninstall --id Gyan.FFmpeg -e; Note 'UNDO uninstalled ffmpeg' }
if ($RemoveFolder) { Remove-Item $Root -Recurse -Force; Write-Host 'Removed C:\stremio-addon' } else { Note "Folder kept at $Root (library and logs untouched)" }
