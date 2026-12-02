# Read only. Changes nothing. Prints what is installed and what the add-on needs.
$ErrorActionPreference = 'Continue'
function Show($k, $v) { '{0,-28} {1}' -f $k, $v }
Show 'Node' ((& node -v 2>$null) -join '')
Show 'ffmpeg' ((& ffmpeg -version 2>$null | Select-Object -First 1) -join '')
Show 'ffprobe' ((& ffprobe -version 2>$null | Select-Object -First 1) -join '')
$enc = & ffmpeg -hide_banner -encoders 2>$null | Select-String 'h264_nvenc|libx264 |aac '
Show 'Encoders' (($enc | ForEach-Object { $_.ToString().Trim().Split(' ')[1] }) -join ', ')
Show 'Tailscale' ((& tailscale version 2>$null | Select-Object -First 1) -join '')
$ts = & tailscale status --json 2>$null | ConvertFrom-Json
if ($ts) {
  Show 'Tailscale state' $ts.BackendState
  Show 'This node DNS name' ($ts.Self.DNSName)
  Show 'MagicDNS suffix' ($ts.MagicDNSSuffix)
  Show 'Cert domains' (($ts.CertDomains) -join ', ')
  $peers = $ts.Peer.PSObject.Properties.Value | ForEach-Object { '{0} ({1})' -f $_.HostName, $_.OS }
  Show 'Peers' ($peers -join ', ')
}
Show 'Serve status' ((& tailscale serve status 2>&1) -join ' | ')
Show 'Free space C:' ('{0:N1} GB' -f ((Get-PSDrive C).Free / 1GB))
Show 'Active power plan' ((& powercfg /getactivescheme) -join '')
Show 'Port 7811 in use' ([bool](Get-NetTCPConnection -LocalPort 7811 -ErrorAction SilentlyContinue))
Show 'C:\stremio-addon exists' (Test-Path 'C:\stremio-addon')
Show 'Battery' ((Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | ForEach-Object { "$($_.EstimatedChargeRemaining)% status $($_.BatteryStatus)" }) -join '')
