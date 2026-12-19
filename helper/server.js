// Echo download helper: turns a YouTube link into an audio or video file that the Echo app saves on the
// device for offline use. It only downloads; Echo talks to Gemini itself.
//
//   POST /jobs        {url, kind: "audio"|"video"}  -> {id}
//   GET  /jobs/:id    -> {state: "downloading"|"ready"|"error", progress, size, error}
//   GET  /jobs/:id/file  -> the file (then it's deleted from the helper)
//   GET  /health      -> {ok, version}
//
// Every request needs the header  X-Echo-Token: <ECHO_HELPER_TOKEN>.
// Settings (environment): ECHO_HELPER_TOKEN (required), PORT (8787), HOST (127.0.0.1),
// ALLOW_ORIGINS (comma-separated; default the GitHub Pages site and localhost), YTDLP, FFMPEG.
// Needs yt-dlp and FFmpeg. Downloading from YouTube is against YouTube's Terms of Service.
'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');

const VERSION = 1;
const PORT = +process.env.PORT || 8787, HOST = process.env.HOST || '127.0.0.1';
const TOKEN = process.env.ECHO_HELPER_TOKEN || '';
const ORIGINS = (process.env.ALLOW_ORIGINS || 'https://vikingkom.github.io,http://localhost:8765,http://127.0.0.1:8765').split(',').map(s => s.trim()).filter(Boolean);
const YTDLP = process.env.YTDLP || 'yt-dlp', FFMPEG = process.env.FFMPEG || '';
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-helper-'));
const KEEP_MS = 60 * 60 * 1000, MAX_JOBS = 3;
if (!TOKEN || TOKEN.length < 16) { console.error('Set ECHO_HELPER_TOKEN to a secret of at least 16 characters.'); process.exit(1); }

const jobs = new Map();
const tokenOk = t => { const a = crypto.createHash('sha256').update(String(t || '')).digest(), b = crypto.createHash('sha256').update(TOKEN).digest(); return crypto.timingSafeEqual(a, b); };
const ytId = u => { try { const x = new URL(u); if (/(^|\.)youtu\.be$/.test(x.hostname)) return x.pathname.slice(1, 12); if (/(^|\.)youtube(-nocookie)?\.com$/.test(x.hostname)) { if (x.searchParams.get('v')) return x.searchParams.get('v').slice(0, 11); const m = x.pathname.match(/\/(shorts|embed|live|v)\/([\w-]{11})/); if (m) return m[2]; } } catch (e) {} return null; };

function cors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGINS.includes(o)) {
    res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'X-Echo-Token, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Type, X-Echo-Kind');
    res.setHeader('Access-Control-Max-Age', '3600');
    // a page on https may call a helper on this computer (Chrome's private network access)
    if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, bad) => { let s = ''; req.on('data', c => { s += c; if (s.length > 1e4) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { bad(e); } }); });

function start(vid, kind) {
  const id = crypto.randomBytes(8).toString('hex'), dir = path.join(WORK, id);
  fs.mkdirSync(dir);
  const j = { id, kind, state: 'downloading', progress: 0, size: 0, file: null, error: null, at: Date.now(), proc: null };
  jobs.set(id, j);
  // audio: m4a (plays everywhere, iPhone included); video: up to 720p H.264 mp4 with its sound (AV1 and VP9
  // don't play on many phones)
  const fmt = kind === 'audio'
    ? ['-f', 'bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio', '-x', '--audio-format', 'm4a']
    : ['-f', 'bv*[height<=720][vcodec^=avc1]+ba[ext=m4a]/b[height<=720][vcodec^=avc1]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720]/b', '--merge-output-format', 'mp4'];
  const args = [...fmt, '--no-playlist', '--newline', '--no-part', '--restrict-filenames', ...(FFMPEG ? ['--ffmpeg-location', FFMPEG] : []),
    '-o', path.join(dir, 'media.%(ext)s'), 'https://www.youtube.com/watch?v=' + vid];
  const p = spawn(YTDLP, args, { windowsHide: true }); j.proc = p;
  let err = '', parts = 0;
  const line = s => {
    // two downloads (video, then audio) are averaged into one percentage
    if (/\[download\] Destination:/.test(s)) parts++;
    const m = s.match(/\[download\]\s+([\d.]+)%/);
    if (m) { const n = kind === 'video' ? 2 : 1, k = Math.min(parts || 1, n); j.progress = Math.min(99, Math.round(((k - 1) * 100 + +m[1]) / n)); }
  };
  let buf = '';
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } });
  p.stderr.on('data', d => { err += d; if (err.length > 4000) err = err.slice(-4000); });
  p.on('error', e => { j.state = 'error'; j.error = e.code === 'ENOENT' ? 'yt-dlp isn’t installed on the helper.' : e.message; });
  p.on('close', code => {
    j.proc = null; if (j.state === 'error') return;
    const f = fs.readdirSync(dir).find(n => /^media\.(m4a|mp4|webm|mp3|opus|mkv)$/.test(n));
    if (code === 0 && f) { j.file = path.join(dir, f); j.size = fs.statSync(j.file).size; j.state = 'ready'; j.progress = 100; }
    else {
      j.state = 'error';
      const m = (err.match(/ERROR: (.+)/) || [])[1] || 'The download failed.';
      j.error = /sign in to confirm|not a bot/i.test(m) ? 'YouTube refused this helper (“confirm you’re not a bot”). It often blocks servers in data centres.' : m.replace(/^\[youtube\] [\w-]+: /, '').slice(0, 300);
    }
  });
  return j;
}
function drop(j) { try { j.proc && j.proc.kill(); } catch (e) {} try { fs.rmSync(path.join(WORK, j.id), { recursive: true, force: true }); } catch (e) {} jobs.delete(j.id); }
setInterval(() => { for (const j of jobs.values()) if (Date.now() - j.at > KEEP_MS) drop(j); }, 60000).unref();

http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = new URL(req.url, 'http://x'), p = u.pathname.replace(/\/+$/, '');
  if (!tokenOk(req.headers['x-echo-token'])) return send(res, 401, { error: 'The helper didn’t accept the token.' });
  try {
    if (p === '/health') return send(res, 200, { ok: true, version: VERSION });
    if (p === '/jobs' && req.method === 'POST') {
      const b = await body(req), vid = ytId(b.url), kind = b.kind === 'video' ? 'video' : 'audio';
      if (!vid) return send(res, 400, { error: 'That isn’t a YouTube link.' });
      if ([...jobs.values()].filter(j => j.state === 'downloading').length >= MAX_JOBS) return send(res, 429, { error: 'The helper is busy with other downloads. Try again in a minute.' });
      return send(res, 200, { id: start(vid, kind).id });
    }
    const m = p.match(/^\/jobs\/([0-9a-f]{16})(\/file)?$/), j = m && jobs.get(m[1]);
    if (m && !j) return send(res, 404, { error: 'The helper no longer has this download.' });
    if (m && req.method === 'DELETE') { drop(j); return send(res, 200, { ok: true }); }
    if (m && !m[2]) return send(res, 200, { state: j.state, progress: j.progress, size: j.size, kind: j.kind, error: j.error });
    if (m && m[2]) {
      if (j.state !== 'ready') return send(res, 409, { error: 'Not ready yet.' });
      const type = /\.m4a$/.test(j.file) ? 'audio/mp4' : /\.mp4$/.test(j.file) ? 'video/mp4' : /\.webm$/.test(j.file) ? (j.kind === 'audio' ? 'audio/webm' : 'video/webm') : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': j.size, 'X-Echo-Kind': j.kind, 'Cache-Control': 'no-store' });
      const s = fs.createReadStream(j.file); s.pipe(res);
      res.on('finish', () => drop(j)); res.on('close', () => { if (!res.writableFinished) j.at = Date.now(); });
      return;
    }
    send(res, 404, { error: 'Not found.' });
  } catch (e) { send(res, 400, { error: 'Bad request.' }); }
}).listen(PORT, HOST, () => console.log(`Echo download helper on http://${HOST}:${PORT} (allowed: ${ORIGINS.join(', ')})`));
