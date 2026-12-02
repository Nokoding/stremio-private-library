// Usage: node tools/test.mjs http://127.0.0.1:7811 <token>
const [base, token] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const get = (p, h = {}, method = 'GET') => fetch(base + p, { method, headers: h });
let r = await get('/wrongtoken/manifest.json'); ok(r.status === 404, 'wrong token gives 404');
r = await get(`/${token}/manifest.json`); const man = await r.json();
ok(r.status === 200 && man.resources.some(r => (r.name || r) === 'stream') && r.headers.get('access-control-allow-origin') === '*', 'manifest 200 with CORS');
r = await get(`/${token}/catalog/movie/local.json`); const cat = await r.json();
ok(cat.metas.length >= 1, `catalog lists ${cat.metas.length} ready items`);
for (const m of cat.metas) {
  const meta = await (await get(`/${token}/meta/movie/${m.id}.json`)).json();
  const sj = await (await get(`/${token}/stream/movie/${m.id}.json`)).json();
  const s = sj.streams[0]; const u = new URL(s.url); const p = u.pathname + u.search;
  ok(meta.meta && meta.meta.id === m.id && s && u.protocol === 'https:' && !s.behaviorHints.notWebReady, `${m.name}: meta + https stream, not flagged notWebReady`);
  const h = await get(p, {}, 'HEAD'); const len = Number(h.headers.get('content-length'));
  ok(h.status === 200 && h.headers.get('accept-ranges') === 'bytes' && h.headers.get('content-type') === 'video/mp4' && len > 1000, `${m.name}: HEAD ok, ${len} bytes`);
  let g = await get(p, { Range: 'bytes=0-99' }); let b = Buffer.from(await g.arrayBuffer());
  ok(g.status === 206 && b.length === 100 && g.headers.get('content-range') === `bytes 0-99/${len}`, `${m.name}: bytes=0-99 gives 206`);
  g = await get(p, { Range: `bytes=${len - 50}-` }); b = Buffer.from(await g.arrayBuffer());
  ok(g.status === 206 && b.length === 50, `${m.name}: open ended range`);
  g = await get(p, { Range: 'bytes=-10' }); b = Buffer.from(await g.arrayBuffer());
  ok(g.status === 206 && b.length === 10, `${m.name}: suffix range`);
  g = await get(p, { Range: `bytes=${len + 5}-` }); ok(g.status === 416, `${m.name}: out of range gives 416`);
  g = await get(p); b = Buffer.from(await g.arrayBuffer()); ok(g.status === 200 && b.length === len, `${m.name}: full body matches length`);
}
r = await fetch(`${base}/${token}/media/000000000000.mp4`); ok(r.status === 404, 'unknown media gives 404');
r = await fetch(`${base}/${token}/media/../../config.json`); ok(r.status === 404, 'traversal gives 404');
r = await fetch(`${base}/${token}/manifest.json`, { method: 'OPTIONS' }); ok(r.status === 204 && /Range/.test(r.headers.get('access-control-allow-headers')), 'preflight 204');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
