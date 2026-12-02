// Private Stremio add-on for a local library of authorized media.
// No dependencies. Binds to 127.0.0.1 only. Put Tailscale Serve in front for HTTPS.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfgPath = process.env.ADDON_CONFIG || path.join(here, 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const C = {
  host: cfg.host || '127.0.0.1',
  port: cfg.port || 7811,
  token: cfg.token,
  baseUrl: (cfg.baseUrl || '').replace(/\/+$/, ''),
  libraryDir: path.resolve(here, cfg.libraryDir || 'library'),
  cacheDir: path.resolve(here, cfg.cacheDir || 'cache'),
  ffmpeg: cfg.ffmpeg || 'ffmpeg',
  ffprobe: cfg.ffprobe || 'ffprobe',
  encoder: cfg.encoder || 'libx264',
  addonId: cfg.addonId || 'org.private.local.library',
  addonName: cfg.addonName || 'Private Library',
  remote: Array.isArray(cfg.remote) ? cfg.remote : [], // [{ name, url, direct? }] openly licensed films that stay on their own server
};
if (!C.token || C.token.length < 32) throw new Error('config.token must be at least 32 characters');
if (!C.baseUrl.startsWith('https://')) console.warn('warning: baseUrl is not https, Stremio Web will block it');
fs.mkdirSync(C.cacheDir, { recursive: true });

const EXT = new Set(['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi']);
const items = new Map(); // id -> { id, rel, name, state, file, size, note }
const queue = [];
let working = false;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const idFor = rel => 'local:' + crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12);
const nice = f => path.basename(f, path.extname(f)).replace(/[._]+/g, ' ').trim();

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d.toString().slice(-4000)));
    p.on('error', reject);
    p.on('close', code => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exit ${code}: ${err.slice(-600)}`))));
  });
}

async function probe(file) {
  const j = JSON.parse(await run(C.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]));
  const v = j.streams.find(s => s.codec_type === 'video');
  const a = j.streams.find(s => s.codec_type === 'audio');
  return { v, a, format: j.format.format_name };
}

// moov atom must come before mdat for Safari to start fast without a full download
function moovFirst(file) {
  const fd = fs.openSync(file, 'r');
  try {
    let pos = 0; const hdr = Buffer.alloc(16); const size = fs.fstatSync(fd).size;
    while (pos + 8 <= size) {
      fs.readSync(fd, hdr, 0, 16, pos);
      let len = hdr.readUInt32BE(0); const type = hdr.toString('latin1', 4, 8);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      if (len === 1) len = Number(hdr.readBigUInt64BE(8));
      if (len < 8) return false;
      pos += len;
    }
    return false;
  } finally { fs.closeSync(fd); }
}

// Optional title tags in the path, so a file shows up as a source under the real Stremio title.
//   IMDb:  any folder or file name containing tt1234567  (add S01E03 for series episodes)
//   Kitsu: any folder or file name containing kitsu-46474 (add E03 for the episode)
function tagsFor(rel) {
  const t = {};
  const im = /(?:^|[^a-z0-9])(tt\d{6,10})(?![0-9])/i.exec(rel);
  const ki = /kitsu[-_ :]?(\d{1,8})/i.exec(rel);
  const se = /S(\d{1,3})\s?E(\d{1,4})/i.exec(rel);
  const ep = /(?:^|[^a-z0-9])E(?:P)?\s?(\d{1,4})(?![0-9])/i.exec(path.basename(rel));
  if (im) t.sid = im[1].toLowerCase();
  else if (ki) t.sid = 'kitsu:' + ki[1];
  if (t.sid) {
    if (se) { t.season = Number(se[1]); t.episode = Number(se[2]); }
    else if (ep) { t.season = 1; t.episode = Number(ep[1]); }
  }
  return t;
}

// Remote films: nothing is stored here. The add-on relays the bytes (with Range support) from the origin.
for (const r of C.remote) {
  if (!r || !/^https:\/\//.test(r.url || '') || !r.name) { console.warn('skipping bad remote entry'); continue; }
  const id = 'local:' + crypto.createHash('sha1').update(r.url).digest('hex').slice(0, 12);
  items.set(id, { id, rel: r.url, name: r.name, state: 'ready', file: null, size: 0, note: r.direct ? 'direct link' : 'relay', remote: r.url, direct: !!r.direct });
}

function scan(dir = C.libraryDir, base = C.libraryDir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { scan(full, base); continue; }
    if (!EXT.has(path.extname(e.name).toLowerCase())) continue;
    const rel = path.relative(base, full).split(path.sep).join('/');
    const id = idFor(rel);
    if (!items.has(id)) {
      items.set(id, { id, rel, name: nice(e.name), state: 'queued', file: null, size: 0, note: '', ...tagsFor(rel) });
      queue.push(id);
    }
  }
}

async function prepare(it) {
  const src = path.join(C.libraryDir, it.rel);
  const st = fs.statSync(src);
  const key = crypto.createHash('sha1').update(it.rel + st.size + st.mtimeMs).digest('hex').slice(0, 16);
  const out = path.join(C.cacheDir, key + '.mp4');
  if (fs.existsSync(out)) { it.file = out; it.size = fs.statSync(out).size; it.state = 'ready'; it.note = 'cached'; return; }
  const { v, a, format } = await probe(src);
  if (!v) throw new Error('no video stream');
  const isMp4 = /mp4|mov/.test(format);
  const vOk = v.codec_name === 'h264' && v.pix_fmt === 'yuv420p';
  const aOk = !a || ['aac', 'mp3'].includes(a.codec_name);
  if (isMp4 && vOk && aOk && moovFirst(src)) { it.file = src; it.size = st.size; it.state = 'ready'; it.note = 'direct'; return; }
  const args = ['-y', '-v', 'error', '-i', src, '-map', '0:v:0', ...(a ? ['-map', '0:a:0'] : []), '-sn'];
  let mode;
  if (vOk) { args.push('-c:v', 'copy', '-tag:v', 'avc1'); mode = 'remux-video'; }
  else if (C.encoder === 'h264_nvenc') { args.push('-c:v', 'h264_nvenc', '-preset', 'p5', '-cq', '23', '-pix_fmt', 'yuv420p', '-profile:v', 'high'); mode = 'nvenc'; }
  else { args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-profile:v', 'high'); mode = 'x264'; }
  if (a) { if (aOk) args.push('-c:a', 'copy'); else args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2'); }
  args.push('-movflags', '+faststart', '-f', 'mp4', out + '.part');
  log('prepare', it.rel, mode);
  await run(C.ffmpeg, args);
  fs.renameSync(out + '.part', out);
  it.file = out; it.size = fs.statSync(out).size; it.state = 'ready'; it.note = mode;
}

async function worker() {
  if (working) return; working = true;
  while (queue.length) {
    const it = items.get(queue.shift());
    try { it.state = 'working'; await prepare(it); log('ready', it.rel, it.note); }
    catch (e) { it.state = 'failed'; it.note = String(e.message).slice(0, 300); log('failed', it.rel, it.note); }
  }
  working = false;
}

const manifest = () => ({
  id: C.addonId, version: '1.0.0', name: C.addonName,
  description: 'Private library served from my own PC over HTTPS.',
  resources: [
    { name: 'catalog', types: ['movie'] },
    { name: 'meta', types: ['movie'], idPrefixes: ['local:'] },
    { name: 'stream', types: ['movie', 'series'], idPrefixes: ['local:', 'tt', 'kitsu:'] },
  ],
  types: ['movie', 'series'], idPrefixes: ['local:', 'tt', 'kitsu:'],
  catalogs: [{ type: 'movie', id: 'local', name: C.addonName }],
  behaviorHints: { configurable: false, configurationRequired: false },
});

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  res.setHeader('Cache-Control', 'no-store');
}
const json = (res, code, obj) => { const b = JSON.stringify(obj); cors(res); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b) }); res.end(b); };
// Lockout for wrong tokens. A correct token is never blocked.
const FAIL = new Map(); let GLOBAL = { n: 0, t: Date.now() };
const WINDOW = 10 * 60 * 1000, PER_IP = 10, PER_ALL = 100;
const clientKey = req => { const x = String(req.headers['x-forwarded-for'] || '').split(',').map(v => v.trim()).filter(Boolean); return x.length ? x[x.length - 1] : (req.socket.remoteAddress || 'unknown'); };
function badToken(req, res) {
  const now = Date.now(), k = clientKey(req);
  if (now - GLOBAL.t > WINDOW) GLOBAL = { n: 0, t: now };
  for (const [key, v] of FAIL) if (now - v.t > WINDOW) FAIL.delete(key);
  const v = FAIL.get(k) || { n: 0, t: now };
  v.n++; GLOBAL.n++; FAIL.set(k, v);
  const locked = v.n > PER_IP || GLOBAL.n > PER_ALL;
  if (v.n === PER_IP + 1) console.log(new Date().toISOString(), 'lockout for', k);
  res.writeHead(locked ? 429 : 404, locked ? { 'Retry-After': '600' } : {}); res.end();
}
const tokOk = t => { const a = Buffer.from(t || ''), b = Buffer.from(C.token); return a.length === b.length && crypto.timingSafeEqual(a, b); };

function serveFile(req, res, it) {
  const { file, size } = it;
  cors(res);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', 'video/mp4');
  const r = req.headers.range;
  if (!r) { res.writeHead(200, { 'Content-Length': size }); return req.method === 'HEAD' ? res.end() : fs.createReadStream(file).pipe(res); }
  const m = /^bytes=(\d*)-(\d*)$/.exec(r);
  if (!m || (m[1] === '' && m[2] === '')) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
  let start, end;
  if (m[1] === '') { const n = Number(m[2]); start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
  res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  const s = fs.createReadStream(file, { start, end });
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}

async function relay(req, res, it) {
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const h = {};
  if (req.headers.range) h.Range = req.headers.range;
  try {
    const up = await fetch(it.remote, { method: req.method, headers: h, redirect: 'follow', signal: ac.signal });
    cors(res);
    const out = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' };
    for (const k of ['content-length', 'content-range']) if (up.headers.get(k)) out[k] = up.headers.get(k);
    res.writeHead(up.status === 200 || up.status === 206 || up.status === 416 ? up.status : 502, out);
    if (req.method === 'HEAD' || !up.body || up.status === 416) return res.end();
    const { Readable } = await import('node:stream');
    const rs = Readable.fromWeb(up.body);
    rs.on('error', () => res.destroy());
    rs.pipe(res);
  } catch (e) { if (!res.headersSent) { res.writeHead(502); } res.end(); }
}

const server = http.createServer((req, res) => {
  try {
    if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    const u = new URL(req.url, 'http://x');
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (!tokOk(parts[0])) return badToken(req, res);
    const [, a, b, c] = parts;
    if (a === 'manifest.json') return json(res, 200, manifest());
    if (a === 'catalog' && b === 'movie' && c && c.replace(/\.json$/, '') === 'local') {
      scan();
      worker();
      const metas = [...items.values()].filter(i => i.state === 'ready' && !i.sid).map(i => ({ id: i.id, type: 'movie', name: i.name }));
      return json(res, 200, { metas });
    }
    if (a === 'meta' && b === 'movie') {
      const it = items.get(String(c || '').replace(/\.json$/, ''));
      return it ? json(res, 200, { meta: { id: it.id, type: 'movie', name: it.name } }) : json(res, 200, { meta: null });
    }
    if (a === 'stream' && (b === 'movie' || b === 'series')) {
      const sid = String(c || '').replace(/\.json$/, '');
      const mk = it => ({ url: it.remote ? (it.direct ? it.remote : `${C.baseUrl}/${C.token}/remote/${it.id.slice(6)}.mp4`) : `${C.baseUrl}/${C.token}/media/${it.id.slice(6)}.mp4`, name: 'Private', title: `${it.name} (${it.note})`, behaviorHints: { filename: path.basename(it.rel), ...(it.size ? { videoSize: it.size } : {}) } });
      let list = [];
      if (sid.startsWith('local:')) { const it = items.get(sid); if (it && it.state === 'ready') list = [it]; }
      else {
        scan(); worker();
        const [base, x, y] = sid.startsWith('kitsu:') ? [sid.split(':').slice(0, 2).join(':'), '1', sid.split(':')[2]] : sid.split(':');
        list = [...items.values()].filter(i => i.state === 'ready' && i.sid === base &&
          (b === 'movie' ? i.episode === undefined : (i.season === Number(x) && i.episode === Number(y))));
      }
      return json(res, 200, { streams: list.map(mk) });
    }
    if (a === 'remote' && /^[0-9a-f]{12}\.mp4$/.test(b || '')) {
      const it = items.get('local:' + b.slice(0, 12));
      if (it && it.remote) return relay(req, res, it);
    }
    if (a === 'media' && /^[0-9a-f]{12}\.mp4$/.test(b || '')) {
      const it = items.get('local:' + b.slice(0, 12));
      if (it && it.state === 'ready') return serveFile(req, res, it);
    }
    res.writeHead(404); res.end();
  } catch (e) { log('error', e.message); if (!res.headersSent) res.writeHead(500); res.end(); }
});

scan();
worker();
setInterval(() => { scan(); worker(); }, 60000).unref();
server.listen(C.port, C.host, () => log(`listening on http://${C.host}:${C.port}, public base ${C.baseUrl}`));
