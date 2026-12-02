# Private Stremio library add-on

A small Stremio add-on that serves your own media files from a Windows PC over HTTPS, so Stremio Web on an iPad can play them with no external player. No dependencies, Node 22 or newer.

## How it works
- Scans the library folder and prepares every file as an MP4 that Safari plays: H.264 yuv420p plus AAC, index at the front. It copies the video when it is already H.264, re-encodes when it is not (libx264, or h264_nvenc via the encoder setting).
- Serves plain HTTPS MP4 URLs with byte range support, so seeking works. No notWebReady flag.
- Listens on 127.0.0.1 only. Tailscale Serve puts trusted HTTPS in front, tailnet only. No Funnel, no port forwarding.
- A random token is the first path segment of every URL. Treat the manifest URL like a password.

## Install on Windows
Needs Node, ffmpeg and Tailscale with MagicDNS and HTTPS certificates enabled.
1. Double click `run-install.bat`, or run `deploy\00-preflight.ps1` then `deploy\01-install.ps1 -InstallFfmpeg -EnableServe`.
2. Put authorized media in `C:\stremio-addon\library`.
3. Open web.stremio.com, go to Add-ons and paste the manifest URL the installer prints.

Everything is logged to `C:\stremio-addon\changes.log`. Undo with `deploy\99-rollback.ps1`.

## Test
`node tools\test.mjs http://127.0.0.1:7811 <token>` runs the protocol checks (auth, ranges, CORS, traversal).

## Config
Copy `config.json.example` to `config.json`. Fields: host, port, token, baseUrl, libraryDir, cacheDir, ffmpeg, ffprobe, encoder, addonName.

Only use it with media you are allowed to watch.

License: MIT, see LICENSE.
