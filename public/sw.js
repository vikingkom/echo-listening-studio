// Echo's service worker: keeps the app on the device, so it opens and plays saved lessons offline.
// - The app's own files: network first (updates arrive at once), the saved copy when offline.
// - Google Fonts: saved the first time.
// Lesson files themselves live in IndexedDB (the page handles them); Gemini, Groq and dictionary calls always go to the network.
// Files shared to Echo from other apps (Android: Share > Echo) arrive here as a POST to ./share;
// the file is kept in the 'echo-share' cache and Echo opens with ?shared=1 to turn it into a lesson.
// Paths are relative to where Echo is served ("/<repo>/" on GitHub Pages).
const SHELL = 'echo-shell-v20', FONTS = 'echo-fonts', SHARE = 'echo-share';
const ROOT = new URL('./', self.location).pathname;
const SHELL_FILES = ['', 'manifest.webmanifest', 'store.js', 'prompts.js', 'gemini.js', 'groq.js', 'dictionary.js', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'].map(f => ROOT + f);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('echo-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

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

async function receiveShare(req) {
  try {
    const fd = await req.formData();
    const f = fd.getAll('media').find(x => x && typeof x === 'object' && x.size) || null;
    const c = await caches.open(SHARE);
    await c.delete('shared');
    if (f) await c.put('shared', new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || 'shared file'), 'X-Title': encodeURIComponent(fd.get('title') || '') } }));
    return Response.redirect(ROOT + (f ? '?shared=1' : '?shared=0'), 303);
  } catch (err) {
    return Response.redirect(ROOT + '?shared=0', 303);
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method === 'POST' && new URL(req.url).pathname === ROOT + 'share') return e.respondWith(receiveShare(req));
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') return e.respondWith(fonts(req));
  if (u.origin !== self.location.origin) return;
  e.respondWith(shell(req));
});
