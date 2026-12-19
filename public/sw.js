// Echo's service worker: keeps the app and each lesson's media on the device, so lessons play offline.
// - The app itself: network first (updates arrive at once), the saved copy when offline.
// - /media/…: from the "echo-media" cache when the page saved it there (with byte ranges, which audio
//   and video players ask for), else from the network.
// - /api/…: always the network; the page handles being offline.
// Paths are relative to where Echo is served: "/" on the Echo server, "/<repo>/" on GitHub Pages.
const SHELL = 'echo-shell-v3', MEDIA = 'echo-media', FONTS = 'echo-fonts';
const ROOT = new URL('./', self.location).pathname;
const SHELL_FILES = ['', 'manifest.webmanifest', 'gemini.js', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'].map(f => ROOT + f);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('echo-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function mediaResponse(req) {
  const c = await caches.open(MEDIA);
  const hit = await c.match(new URL(req.url).pathname);
  if (!hit) return fetch(req);
  const range = req.headers.get('range');
  if (!range) return hit;
  const blob = await hit.blob(), size = blob.size;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let s = m && m[1] ? +m[1] : m && m[2] ? size - +m[2] : 0;
  let e = m && m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (!(s >= 0 && s < size && e >= s)) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(blob.slice(s, e + 1), { status: 206, headers: {
    'Content-Type': hit.headers.get('Content-Type') || blob.type || 'application/octet-stream',
    'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': String(e - s + 1), 'Accept-Ranges': 'bytes' } });
}

async function shell(req) {
  const c = await caches.open(SHELL), page = req.mode === 'navigate';
  try {
    // always ask the host for the newest copy (GitHub Pages lets browsers keep files for 10 minutes)
    const r = await fetch(page ? req.url : req, { cache: 'no-cache' });
    if (r.ok && r.type === 'basic') c.put(page ? ROOT : req, r.clone());
    return r;
  } catch (err) {
    const hit = await c.match(page ? ROOT : req);
    if (hit) return hit;
    throw err;
  }
}

async function fonts(req) {
  const c = await caches.open(FONTS), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') c.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') return e.respondWith(fonts(req));
  if (u.origin !== self.location.origin) return;
  if (u.pathname.startsWith(ROOT + 'media/')) return e.respondWith(mediaResponse(req));
  if (u.pathname.startsWith(ROOT + 'api/')) return;
  e.respondWith(shell(req));
});
