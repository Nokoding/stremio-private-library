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

## Reaching it from a device that cannot join the tailnet (Tailscale Funnel)

Funnel makes the add-on reachable from the public internet. The only protection is the long random token in the URL path, plus a lockout that returns 429 to clients that send too many wrong tokens (10 per 10 minutes per client, 100 per 10 minutes in total). A correct token is never blocked.

Turn on:

    tailscale funnel --bg --https=443 http://127.0.0.1:7811

Turn off (back to tailnet only):

    tailscale funnel --https=443 off
    tailscale serve --bg --https=443 http://127.0.0.1:7811

Rotate the token if the manifest URL ever leaks, then restart the add-on.

## Showing your files under real Stremio titles

Put the title's ID in a folder or file name and the add-on offers that file as a source on that title's page.

- IMDb ID, for example `tt1234567` (read it from the Stremio Web address bar on the title page). Series episodes also need `S01E03` in the path.
- Kitsu ID, for example `kitsu-46474`, plus `E05` for the episode.

Examples:

    library/Show Name tt1234567/S01E03.mkv
    library/Some Movie tt7654321.mp4
    library/[kitsu-46474] Show Name - E05.mkv

Files without an ID stay in the add-on's own catalog. Use only files you have the right to watch. The add-on does not search for or download anything.

## Remote films (nothing stored on the PC)

List openly licensed films in `config.json` under `remote`. The add-on relays the bytes from the origin server with Range support, so seeking works and no file is saved. Only URLs listed in config are relayed, so it is not an open proxy. Add `"direct": true` to hand Stremio the origin URL instead of relaying, which only works if the origin allows cross-origin playback.
