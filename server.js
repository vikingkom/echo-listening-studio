// Echo local server: serves the app, imports lessons from links (yt-dlp) and transcribes audio (whisper.cpp).
// No npm dependencies. Run: node server.js   (then open http://localhost:8765)
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const PORT = +process.env.PORT || 8765;
// 127.0.0.1 keeps Echo private to this computer; a hosted server sets HOST=0.0.0.0 (and ECHO_PASSWORD)
const HOST = process.env.HOST || '127.0.0.1';
const PASSWORD = process.env.ECHO_PASSWORD || '';
// Raise when the page starts relying on something new here; the page warns when the running server is older
const API_VERSION = 4;
const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const MEDIA = path.join(DATA, 'media');
const WORK = path.join(DATA, 'work');
const CACHE = path.join(DATA, 'cache');
for (const d of [MEDIA, WORK, CACHE]) fs.mkdirSync(d, { recursive: true });

// ---------- DeepL: translations ----------
// The key comes from DEEPL_API_KEY or the file deepl.key (saved from Echo's DeepL dialog; not in git)
const DEEPL_FILE = path.join(ROOT, 'deepl.key');
const deeplKey = () => { if (process.env.DEEPL_API_KEY) return process.env.DEEPL_API_KEY.trim(); try { return fs.readFileSync(DEEPL_FILE, 'utf8').trim() || null; } catch { return null; } };
// Free-plan keys end in ":fx" and use api-free.deepl.com
const deeplBase = k => k.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
async function deepl(p, payload, key = deeplKey()) {
  if (!key) throw Object.assign(new Error('No DeepL key is set.'), { status: 400 });
  const r = await fetch(deeplBase(key) + p, {
    method: payload ? 'POST' : 'GET', signal: AbortSignal.timeout(30000),
    headers: { Authorization: 'DeepL-Auth-Key ' + key, 'Content-Type': 'application/json', 'User-Agent': 'Echo/1.0' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {}
  if (!r.ok) {
    const msg = r.status === 403 ? 'DeepL didn’t accept the key.' : r.status === 456 ? 'Your DeepL character allowance is used up.' : r.status === 429 ? 'DeepL is busy. Try again in a moment.' : 'DeepL: ' + (j?.message || txt || r.status);
    throw Object.assign(new Error(msg), { status: r.status === 403 || r.status === 456 ? r.status : 502 });
  }
  return j;
}
let deeplUsage = null;
async function deeplStatus() {
  if (!deeplKey()) return null;
  try { const u = await deepl('/v2/usage'); deeplUsage = { used: u.character_count, limit: u.character_limit }; } catch (e) { return { error: e.message }; }
  return { ...deeplUsage };
}

// ---------- Gemini (Google): transcription, explanations, word lookups, translations ----------
// The key comes from GEMINI_API_KEY or data/gemini.key (saved from Echo's Gemini dialog; not in git)
const GEM = 'https://generativelanguage.googleapis.com';
const GEMINI_FILE = path.join(DATA, 'gemini.key');
const geminiEnv = () => !!process.env.GEMINI_API_KEY?.trim();
const geminiKey = () => { if (geminiEnv()) return process.env.GEMINI_API_KEY.trim(); try { return fs.readFileSync(GEMINI_FILE, 'utf8').trim() || null; } catch { return null; } };
// "-latest" aliases follow Google's newest Flash models, so Echo doesn't need updating when models change
const GEM_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const GEM_LITE = process.env.GEMINI_LITE_MODEL || 'gemini-flash-lite-latest';
const GEM_TX = process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-transcribe-1';
const isGemini = m => /^gemini/i.test(m || '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const parseJ = t => { try { return JSON.parse(t); } catch { return null; } };
function gemErr(status, j, txt) {
  const m = String(j?.error?.message || txt || status);
  if (/api key not valid|api_key_invalid|invalid api key|permission denied.*key/i.test(m) || status === 401) return 'Gemini didn’t accept the API key.';
  if (/credits are depleted|billing|prepay/i.test(m)) return 'Your Gemini credit is used up. Add funds to the project in Google AI Studio (aistudio.google.com, Billing), then try again.';
  if (status === 429) return 'Gemini’s rate limit or quota is reached. Wait a minute and try again' + (/free/i.test(m) ? ' (free-tier limits are low).' : '.');
  if (status === 404) return 'Gemini doesn’t offer that model to this key: ' + m.slice(0, 200);
  return 'Gemini: ' + m.slice(0, 300);
}
const gemStatus = s => [400, 401, 403, 404, 429].includes(s) ? s : 502;
// Gemini sometimes answers 503 "high demand" or 500: wait and try again (up to 3 times)
const busyErr = (s, t) => s === 503 || s === 500 || /high demand|overloaded|try again later/i.test(t || '');
async function gemini(p, opts = {}) {
  for (let i = 0; ; i++) {
    try { return await gemini1(p, opts); }
    catch (e) { if (i >= 3 || !busyErr(e.httpStatus, e.raw) || opts.signal?.aborted) throw e; await sleep(2000 * 2 ** i); }
  }
}
async function gemini1(p, { method = 'POST', json, timeout = 120000, signal, key = geminiKey() } = {}) {
  if (!key) throw Object.assign(new Error('No Gemini API key is set.'), { status: 400 });
  const r = await fetch(GEM + p, {
    method, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
    headers: { 'x-goog-api-key': key, ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : undefined,
  });
  const txt = await r.text(), j = parseJ(txt);
  if (!r.ok) throw Object.assign(new Error(gemErr(r.status, j, txt)), { status: gemStatus(r.status), httpStatus: r.status, raw: txt });
  return j;
}
// Text of a generateContent answer, without the model's thinking
const gemText = j => (j?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
// Explanations and lookups should be quick: ask each model for as little thinking as it accepts
// (Flash-Lite takes "minimal", Flash only "low"); remembered per model
const THINK_LEVELS = ['minimal', 'low', null];
const thinkAt = {};
const thinkCfg = m => { const l = THINK_LEVELS[thinkAt[m] || 0]; return l ? { thinkingConfig: { thinkingLevel: l } } : {}; };
const thinkRefused = (m, t) => { if (/think/i.test(t || '') && (thinkAt[m] || 0) < THINK_LEVELS.length - 1) { thinkAt[m] = (thinkAt[m] || 0) + 1; return true; } return false; };
async function gemGenerate(model, req, opts = {}) {
  const go = () => gemini(`/v1beta/models/${encodeURIComponent(model)}:generateContent`, { ...opts, json: { ...req, generationConfig: { ...req.generationConfig, ...(req.noThink ? {} : thinkCfg(model)) }, noThink: undefined } });
  for (;;) { try { return await go(); } catch (e) { if (!(e.httpStatus === 400 && thinkRefused(model, e.raw))) throw e; } }
}
async function geminiChat(res, o, model) {
  const gc = { temperature: 0.2, ...(o.json ? { responseMimeType: 'application/json' } : {}) };
  const go = () => fetch(`${GEM}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST', headers: { 'x-goog-api-key': geminiKey(), 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120000),
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: String(o.prompt || '') }] }], generationConfig: { ...gc, ...thinkCfg(model) } }),
  }).catch(e => ({ ok: false, status: 0, text: async () => e.message }));
  let r = await go();
  // overloaded: one more try, then the Lite model (a quick answer beats waiting)
  for (let i = 0; !r.ok && i < 5; i++) {
    let t = await r.text();
    if (r.status === 400 && thinkRefused(model, t)) { r = await go(); continue; }
    if (!busyErr(r.status, t)) return send(res, gemStatus(r.status), { error: gemErr(r.status, parseJ(t), t) });
    if (i === 0) await sleep(1500); else if (model !== GEM_LITE) model = GEM_LITE; else return send(res, 503, { error: 'Gemini is overloaded right now. Try again in a minute.' });
    r = await go();
  }
  if (!r.ok) { const t = await r.text(); return send(res, gemStatus(r.status), { error: gemErr(r.status, parseJ(t), t) }); }
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  let buf = '', text = '';
  const dec = new TextDecoder();
  for await (const ch of r.body) {
    buf += dec.decode(ch, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const j = parseJ(line.slice(5).trim()); if (!j) continue;
      if (j.error) { res.end(JSON.stringify({ error: gemErr(500, j, '') }) + '\n'); return; }
      const t = gemText(j); if (t) { text += t; res.write(JSON.stringify({ t: text }) + '\n'); }
    }
  }
  res.end(JSON.stringify({ done: true, model }) + '\n');
}

// ---------- local AI (Ollama) for word lookups, explanations and translations ----------
const AI_URL = (process.env.ECHO_AI_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const AI = { ollama: [], checked: 0, warmed: {} };
// Ollama's models plus Gemini's when a Gemini key is set. The default: ECHO_AI_MODEL, else Gemini, else the smallest local model
async function aiModels() {
  if (Date.now() - AI.checked > 15000) {
    AI.checked = Date.now();
    try {
      const r = await fetch(AI_URL + '/api/tags', { signal: AbortSignal.timeout(1500) });
      const list = (await r.json()).models || [];
      // Embedding-only models can't chat
      AI.ollama = list.filter(m => !/embed/i.test(m.name)).map(m => ({ name: m.name, gb: +(m.size / 1e9).toFixed(1), params: m.details?.parameter_size || '' }));
    } catch { AI.ollama = []; }
  }
  // Lite first: word lookups and explanations answer in seconds; Flash thinks longer and is busier on free keys
  const gem = geminiKey() ? [...new Set([process.env.GEMINI_CHAT_MODEL || GEM_LITE, GEM_MODEL, GEM_LITE])].map(name => ({ name, provider: 'gemini' })) : [];
  const models = [...gem, ...AI.ollama];
  const pref = process.env.ECHO_AI_MODEL;
  const model = (pref && models.find(m => m.name === pref)?.name) || gem[0]?.name || [...AI.ollama].sort((a, b) => a.gb - b.gb)[0]?.name || null;
  return { models, model };
}
// Load the model ahead of the first lookup (the first load takes ~15 s), and keep it 30 minutes
function aiWarm(model) {
  if (!model || isGemini(model) || Date.now() - (AI.warmed[model] || 0) < 20 * 60000) return;
  AI.warmed[model] = Date.now();
  fetch(AI_URL + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [], keep_alive: '30m' }) }).catch(() => { AI.warmed[model] = 0; });
}
const aiError = (status, txt) => {
  let m = txt; try { m = JSON.parse(txt).error || txt; } catch {}
  if (/out-of-memory|out of memory|failed to allocate/i.test(m)) return 'This model doesn’t fit in memory. Choose a smaller one under Local AI.';
  if (status === 404) return 'That model isn’t installed in Ollama any more.';
  return 'The local AI failed: ' + String(m).slice(0, 200);
};
// Streams Ollama's answer back as NDJSON lines ({"t": "text so far…"}), then {"done": true}
async function aiChat(req, res) {
  const o = await body(req, 2e5);
  const { models, model: def } = await aiModels();
  if (!models.length) return send(res, 503, { error: `No AI is set up: add a Gemini API key, or start Ollama at ${AI_URL}.` });
  const model = models.some(m => m.name === o.model) ? o.model : def;
  if (isGemini(model)) return geminiChat(res, o, model);
  const r = await fetch(AI_URL + '/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: true, think: false, keep_alive: '30m', format: o.json ? 'json' : undefined, options: { temperature: 0.2 },
      messages: [{ role: 'user', content: String(o.prompt || '') }] }),
  }).catch(e => ({ ok: false, status: 0, text: async () => e.message }));
  if (!r.ok) return send(res, 502, { error: aiError(r.status, await r.text()) });
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  let buf = '', text = '';
  const dec = new TextDecoder();
  for await (const ch of r.body) {
    buf += dec.decode(ch, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.error) { res.end(JSON.stringify({ error: aiError(500, j.error) }) + '\n'); return; }
      if (j.message?.content) { text += j.message.content; res.write(JSON.stringify({ t: text }) + '\n'); }
    }
  }
  res.end(JSON.stringify({ done: true, model }) + '\n');
}

// ---------- tools ----------
function walkFind(dir, file, depth) {
  if (depth < 0) return null;
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of ents) if (e.isFile() && e.name.toLowerCase() === file) return path.join(dir, e.name);
  for (const e of ents) if (e.isDirectory()) { const h = walkFind(path.join(dir, e.name), file, depth - 1); if (h) return h; }
  return null;
}
function findTool(name, extra = []) {
  const exe = process.platform === 'win32' ? name + '.exe' : name;
  const env = process.env['ECHO_' + name.toUpperCase().replace(/-/g, '_')];
  if (env && fs.existsSync(env)) return env;
  for (const p of extra) if (fs.existsSync(p)) return p;
  for (const d of (process.env.PATH || '').split(path.delimiter)) { if (!d) continue; const p = path.join(d, exe); if (fs.existsSync(p)) return p; }
  const la = process.env.LOCALAPPDATA || '';
  const link = path.join(la, 'Microsoft', 'WinGet', 'Links', exe);
  if (la && fs.existsSync(link)) return link;
  if (la) {
    const pk = path.join(la, 'Microsoft', 'WinGet', 'Packages');
    let dirs = []; try { dirs = fs.readdirSync(pk); } catch {}
    for (const d of dirs) if (d.toLowerCase().includes(name.split('-')[0].toLowerCase())) { const h = walkFind(path.join(pk, d), exe.toLowerCase(), 4); if (h) return h; }
  }
  return null;
}
const T = {};
function detectTools() {
  T.ytdlp = findTool('yt-dlp');
  T.ffmpeg = findTool('ffmpeg');
  T.whisper = findTool('whisper-cli', [path.join(ROOT, 'tools', 'whisper', 'Release', 'whisper-cli.exe'), path.join(ROOT, 'tools', 'whisper', 'whisper-cli.exe')]);
  T.parakeet = findTool('parakeet-cli', [path.join(ROOT, 'tools', 'whisper', 'Release', 'parakeet-cli.exe')]);
  const MD = path.join(ROOT, 'tools', 'models');
  let all = []; try { all = fs.readdirSync(MD).filter(f => /^ggml-.*\.bin$/.test(f)); } catch {}
  const wm = all.filter(m => !/parakeet|silero/.test(m));
  const pick = wm.find(m => /large-v3-turbo/.test(m)) || wm.find(m => /large/.test(m)) || wm.find(m => /medium/.test(m)) || wm[0];
  T.model = pick ? path.join(MD, pick) : null;
  const pk = all.find(m => /parakeet-tdt-0\.6b-v3/.test(m));
  T.pkModel = pk ? path.join(MD, pk) : null;
  const vad = all.find(m => /silero/.test(m));
  T.vad = vad ? path.join(MD, vad) : null;
  if (T.jsRuntime === undefined) T.jsRuntime = false;
}
detectTools();

function run(cmd, args, { onLine, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
    let out = '', err = '', buf = '';
    const line = chunk => { if (!onLine) return; buf += chunk; const parts = buf.split(/\r|\n/); buf = parts.pop(); for (const l of parts) if (l.trim()) onLine(l); };
    p.stdout.on('data', d => { const s = d.toString('utf8'); out += s; line(s); });
    p.stderr.on('data', d => { const s = d.toString('utf8'); err += s; if (err.length > 200000) err = err.slice(-100000); line(s); });
    let timer = timeoutMs ? setTimeout(() => p.kill(), timeoutMs) : null;
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => { clearTimeout(timer); code === 0 ? resolve({ out, err }) : reject(new Error(lastErr(err) || `${path.basename(cmd)} exited with code ${code}`)); });
    run.last = p;
  });
}
function lastErr(s) { const l = s.split(/\r?\n/).filter(x => /error|unable|not available|sign in|private|unsupported/i.test(x)); return (l.at(-1) || '').replace(/^ERROR:\s*/, '').slice(0, 300); }

async function ytArgs() {
  if (T.jsRuntime === false && T.ytdlp) {
    try { const { out } = await run(T.ytdlp, ['--help']); T.jsRuntime = out.includes('--js-runtimes'); } catch { T.jsRuntime = null; }
  }
  const a = ['--no-playlist', '--no-warnings'];
  if (T.jsRuntime) a.push('--js-runtimes', 'node:' + process.execPath);
  if (T.ffmpeg) a.push('--ffmpeg-location', path.dirname(T.ffmpeg));
  return a;
}

// ---------- captions ----------
const base = s => String(s || '').toLowerCase().split(/[-_]/)[0];
// The video's spoken language, from YouTube's metadata or its original-language automatic captions
function spokenLang(info) {
  const ak = Object.keys(info.automatic_captions || {}), orig = ak.find(k => k.endsWith('-orig'));
  const sk = Object.keys(info.subtitles || {}).filter(k => k !== 'live_chat');
  return base(info.language) || (orig ? base(orig) : '') || (sk.length === 1 ? base(sk[0]) : '');
}
function pickCaptions(info, lang) {
  if (!lang || lang === 'auto') { lang = spokenLang(info); if (!lang) return null; }
  const b = base(lang);
  const subs = info.subtitles || {};
  const sk = Object.keys(subs).filter(k => k !== 'live_chat');
  const man = sk.find(k => k.toLowerCase() === String(lang).toLowerCase()) || sk.find(k => base(k) === b);
  if (man) return { kind: 'manual', list: subs[man] };
  const ac = info.automatic_captions || {};
  const ak = Object.keys(ac);
  const orig = ak.find(k => k.endsWith('-orig'));
  const spoken = base(info.language) || (orig ? base(orig) : '');
  if (spoken && spoken !== b) return { mismatch: spoken };
  const a = ak.find(k => k.toLowerCase() === b + '-orig') || ak.find(k => k.toLowerCase() === String(lang).toLowerCase()) || ak.find(k => k.toLowerCase() === b);
  return a ? { kind: 'auto', list: ac[a] } : null;
}
function json3ToCues(j) {
  const ev = (j.events || []).filter(e => e.segs && e.segs.some(s => (s.utf8 || '').trim()));
  const out = [];
  ev.forEach((e, i) => {
    const text = e.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const start = e.tStartMs / 1000;
    let end = (e.tStartMs + (e.dDurationMs || 2000)) / 1000;
    const nx = ev[i + 1]; if (nx) end = Math.min(end, nx.tStartMs / 1000);
    if (end <= start) end = start + 0.5;
    out.push({ start: +start.toFixed(3), end: +end.toFixed(3), text });
  });
  return out;
}
async function fetchCaptions(list) {
  const j3 = list.find(f => f.ext === 'json3');
  if (j3) { const r = await fetch(j3.url); if (r.ok) return { cues: json3ToCues(await r.json()) }; }
  const vtt = list.find(f => f.ext === 'vtt') || list.find(f => f.ext === 'srt');
  if (vtt) { const r = await fetch(vtt.url); if (r.ok) return { subs: await r.text() }; }
  return null;
}
const ytId = u => { try { const x = new URL(u); if (/(^|\.)youtu\.be$/.test(x.hostname)) return x.pathname.slice(1, 12); if (/(^|\.)youtube(-nocookie)?\.com$/.test(x.hostname)) { if (x.searchParams.get('v')) return x.searchParams.get('v').slice(0, 11); const m = x.pathname.match(/\/(shorts|embed|live|v)\/([\w-]{11})/); if (m) return m[2]; } } catch {} return null; };

async function linkInfo(url, lang) {
  if (!T.ytdlp) throw new Error('yt-dlp isn’t installed, so links can’t be imported.');
  const { out } = await run(T.ytdlp, [...await ytArgs(), '-J', '--skip-download', '--', url], { timeoutMs: 120000 });
  const info = JSON.parse(out);
  const vid = info.extractor_key === 'Youtube' ? info.id : ytId(url);
  const spoken = spokenLang(info);
  const res = { source: vid ? 'youtube' : 'web', title: info.title || url, duration: info.duration || null, videoId: vid || undefined, language: info.language || null, lang: lang === 'auto' ? (spoken || null) : lang, url, captions: null, note: null };
  const pick = pickCaptions(info, lang);
  if (pick?.mismatch) res.note = `This video seems to be in “${pick.mismatch}”, not the language you picked, so its captions weren’t used.`;
  else if (pick) {
    try { const c = await fetchCaptions(pick.list); if (c) res.captions = { kind: pick.kind, ...c }; } catch (e) { res.note = 'The captions couldn’t be downloaded.'; }
  }
  if (!vid) res.video = !!(info.vcodec && info.vcodec !== 'none');
  return res;
}

// ---------- jobs ----------
const jobs = new Map();
const queue = [];
let busy = false;
function newJob(opts) {
  const id = crypto.randomBytes(5).toString('hex');
  const j = { id, state: 'queued', progress: 0, label: 'Waiting for another job to finish', error: null, result: null, created: Date.now(), opts, proc: null, cancelled: false, ac: new AbortController() };
  jobs.set(id, j); queue.push(j); pump(); return j;
}
async function pump() {
  if (busy) return; const j = queue.shift(); if (!j) return; busy = true;
  try { if (!j.cancelled) await runJob(j); }
  catch (e) { if (!j.cancelled) { console.error(e); j.state = 'error'; j.error = String(e.message || e); } }
  finally { busy = false; setTimeout(pump, 0); }
}
const pct = (l, re) => { const m = l.match(re); return m ? Math.min(100, Math.round(+m[1])) : null; };
function step(j, state, label) { j.state = state; j.label = label; j.progress = 0; }
async function exec(j, cmd, args, re, onLine) {
  const p = run(cmd, args, { onLine: l => { if (onLine) onLine(l); const v = re && pct(l, re); if (v != null) j.progress = v; } });
  j.proc = run.last; try { return await p; } finally { j.proc = null; if (j.cancelled) throw new Error('Cancelled'); }
}
// finished media files only: not yt-dlp's partial or per-format files (name.f137.mp4)
const findMedia = prefix => fs.readdirSync(MEDIA).find(f => f.startsWith(prefix + '.') && !/\.(part|ytdl|temp)$/.test(f) && !/\.f\d+\./.test(f));
const THREADS = String(Math.max(4, os.cpus().length));
// Parakeet TDT 0.6B v3 languages; everything else goes to Whisper
const PARAKEET_LANGS = new Set('bg hr cs da nl en et fi fr de el hu it lv lt mt pl pt ro sk sl es sv ru uk'.split(' '));

async function fetchMedia(j, key, src, kind) {
  const pre = key + (kind === 'video' ? '-v' : '-a');
  const have = findMedia(pre) || (kind === 'audio' && findMedia(key));
  if (have) return path.join(MEDIA, have);
  if (!T.ytdlp) throw new Error('yt-dlp isn’t installed.');
  const fmt = kind === 'video'
    ? ['-f', 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b', '--merge-output-format', 'mp4']
    : ['-f', 'bestaudio[ext=m4a]/bestaudio/best'];
  step(j, 'downloading', kind === 'video' ? 'Downloading video' : 'Downloading audio');
  let part = 0;
  await exec(j, T.ytdlp, [...await ytArgs(), ...fmt, '-o', path.join(MEDIA, pre + '.%(ext)s'), '--newline', '--', src], null, l => {
    if (/\[download\] Destination:/.test(l)) { part++; if (kind === 'video' && part > 1) j.label = 'Downloading the audio track'; }
    else if (/\[Merger\]/.test(l)) j.label = 'Combining video and audio';
    const v = pct(l, /\[download\]\s+([\d.]+)%/);
    if (v != null) j.progress = kind === 'video' ? Math.round(part <= 1 ? v * 0.85 : 85 + v * 0.15) : v;
  });
  const got = findMedia(pre); if (!got) throw new Error('The download finished but no file was saved.');
  return path.join(MEDIA, got);
}

// ---- 16 kHz mono WAV in memory ----
function readPcm(file) {
  const b = fs.readFileSync(file); let p = 12;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4), sz = b.readUInt32LE(p + 4);
    if (id === 'data') { const d = b.subarray(p + 8, Math.min(b.length, p + 8 + sz)); return d.byteOffset % 2 ? Buffer.from(d) : d; }
    p += 8 + sz + (sz & 1);
  }
  throw new Error('The converted audio couldn’t be read.');
}
function writeWav(file, pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, pcm]));
}
const slice = (pcm, a, b) => pcm.subarray(Math.floor(a * 16000) * 2, Math.floor(b * 16000) * 2);
// Cut points about every `chunk` seconds, each moved to the quietest moment nearby so no word is cut in half
function cutPoints(pcm, chunk) {
  const s = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1), dur = s.length / 16000, W = 1600, nw = Math.floor(s.length / W);
  const e = new Float64Array(nw);
  for (let w = 0; w < nw; w++) { let t = 0; for (let i = w * W, k = i + W; i < k; i++) t += s[i] * s[i]; e[w] = t; }
  // Parakeet is ~19x real time on pieces of 12+ minutes but only 4–9x on 4–10 minute ones,
  // so a leftover shorter than `chunk` is added to the piece before it
  const cuts = [0]; let t = chunk;
  while (t < dur - chunk) {
    let best = -1, bv = Infinity;
    for (let w = Math.max(1, Math.ceil((t - 40) * 10)), z = Math.min(nw - 2, Math.floor((t + 10) * 10)); w <= z; w++) { const v = e[w - 1] + e[w] + e[w + 1]; if (v < bv) { bv = v; best = w; } }
    const c = best > 0 ? (best + 0.5) / 10 : t;
    cuts.push(c); t = c + chunk;
  }
  cuts.push(dur); return cuts;
}

// ---- Parakeet: word timestamps -> sentence lines ----
const TOK = /t0=\s*(\d+)\s+t1=\s*(\d+)\s+word_start=(true|false)\s+"(.*)"\s*$/;
const ABBR = /(^|\s)(\d{1,2}|z\.\s?B|d\.\s?h|u\.\s?a|bzw|usw|ca|Nr|Dr|Mr|Mrs|Ms|St|etc|vs|e\.g|i\.e|Sr|Sra|Hr|Fr)\.$/i;
function tokensToCues(tk) {
  const out = []; let cur = null;
  const push = () => { if (cur) { const text = cur.text.replace(/\s+/g, ' ').trim(); if (text) out.push({ start: +cur.start.toFixed(2), end: +cur.end.toFixed(2), text }); } cur = null; };
  for (let i = 0; i < tk.length; i++) {
    const t = tk[i];
    if (cur && t.ws && t.t0 - cur.end > 1.5) push();
    if (!cur) cur = { start: t.t0, end: t.t1, text: '' };
    cur.text += t.s; cur.end = Math.max(cur.end, t.t1);
    const nx = tk[i + 1]; if (nx && !nx.ws) continue; // the word or its punctuation continues
    const s = cur.text.trim(), d = cur.end - cur.start;
    if ((/[.!?…]["'”»)]*$/.test(s) && !ABBR.test(s)) || (d > 18 && /[,;:]$/.test(s)) || d > 30) push();
  }
  push(); return out;
}
async function runParakeet(j, pcm, dur, tmp) {
  step(j, 'transcribing', 'Transcribing with Parakeet');
  const cuts = cutPoints(pcm, 720), all = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i], b = cuts[i + 1], f = path.join(WORK, `${j.id}-${i}.wav`); tmp.push(f);
    writeWav(f, slice(pcm, a, b));
    const tk = [];
    await exec(j, T.parakeet, ['-m', T.pkModel, '-t', THREADS, '-ps', '-f', f], null, l => {
      const m = TOK.exec(l); if (m) tk.push({ t0: a + m[1] / 100, t1: a + m[2] / 100, ws: m[3] === 'true', s: m[4].replace(/▁/g, ' ') });
    });
    fsp.rm(f, { force: true }).catch(() => {});
    const cues = tokensToCues(tk);
    all.push(...cues); j.partial.push(...cues); j.progress = Math.min(99, Math.round(100 * b / dur));
  }
  return { cues: all };
}

// ---- Whisper: segments stream out as they finish ----
const SEG = /^\[(\d+):(\d+):(\d+(?:\.\d+)?)\s*-->\s*(\d+):(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/;
const noise = t => !t || /^\[.*\]$|^\(.*\)$|^\*.*\*$/.test(t);
async function runWhisper(j, wav, dur, lang, tmp) {
  step(j, 'transcribing', 'Transcribing with Whisper');
  const of = path.join(WORK, j.id); tmp.push(of + '.json');
  const args = ['-m', T.model, '-l', lang || 'auto', '-t', THREADS, '-oj', '-of', of, '-f', wav];
  if (T.vad) args.push('--vad', '-vm', T.vad);
  let detected = lang;
  await exec(j, T.whisper, args, null, l => {
    const m = SEG.exec(l.trim());
    if (m) {
      const s = +m[1] * 3600 + +m[2] * 60 + +m[3], e = +m[4] * 3600 + +m[5] * 60 + +m[6], text = m[7].trim();
      if (!noise(text)) j.partial.push({ start: s, end: e, text });
      j.progress = Math.min(99, Math.round(100 * e / dur));
    }
    const d = /auto-detected language:\s*([a-z]{2,3})/.exec(l); if (d) detected = d[1];
  });
  const raw = JSON.parse(await fsp.readFile(of + '.json', 'utf8'));
  const cues = (raw.transcription || []).map(s => ({ start: s.offsets.from / 1000, end: s.offsets.to / 1000, text: String(s.text || '').trim() })).filter(c => !noise(c.text));
  return { cues, lang: detected === 'auto' ? '' : detected };
}

async function transcribeFile(j, file, lang) {
  if (!T.ffmpeg) throw new Error('FFmpeg isn’t installed.');
  const wav = path.join(WORK, j.id + '.wav'), tmp = [wav];
  try {
    step(j, 'converting', 'Preparing audio');
    await exec(j, T.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    const pcm = readPcm(wav), dur = pcm.length / 32000;
    let L = base(lang); if (L === 'auto') L = '';
    if (!L && T.whisper && T.model) {
      step(j, 'detecting', 'Detecting the language');
      const s = Math.min(dur * 0.1, Math.max(0, dur - 30)), f = path.join(WORK, j.id + '-dl.wav'); tmp.push(f);
      writeWav(f, slice(pcm, s, Math.min(dur, s + 30)));
      const { out, err } = await exec(j, T.whisper, ['-m', T.model, '-l', 'auto', '-dl', '-t', THREADS, '-f', f]);
      const m = /auto-detected language:\s*([a-z]{2,3})/.exec(out + err); L = m ? m[1] : '';
    }
    j.partial = [];
    if (T.parakeet && T.pkModel && PARAKEET_LANGS.has(L)) return { ...await runParakeet(j, pcm, dur, tmp), lang: L, engine: 'parakeet' };
    if (!T.whisper || !T.model) throw new Error(T.pkModel ? `Parakeet doesn’t support this language${L ? ` (${L})` : ''}, and Whisper isn’t set up.` : 'No transcription engine is set up in the tools folder.');
    const r = await runWhisper(j, wav, dur, L, tmp);
    return { ...r, lang: r.lang || L, engine: 'whisper' };
  } finally { for (const f of tmp) fsp.rm(f, { force: true }).catch(() => {}); }
}

// ---- Gemini transcription ----
// Uploaded audio: cut into ~10-minute pieces at quiet moments, each sent to Gemini's transcription model
// for word timestamps, which become sentence lines as with Parakeet. YouTube links go to Gemini directly,
// so nothing is downloaded from YouTube.
const localTx = () => !!((T.parakeet && T.pkModel) || (T.whisper && T.model));
function pickEngine(e) {
  const g = !!geminiKey(), env = process.env.ECHO_TRANSCRIBE;
  if (e === 'gemini' && g) return 'gemini';
  if (e === 'local' && localTx()) return 'local';
  if (env === 'gemini' && g) return 'gemini';
  return localTx() ? 'local' : g ? 'gemini' : 'local';
}
const secs = v => {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object') return (+v.seconds || 0) + (+v.nanos || 0) / 1e9;
  const s = String(v).trim().replace(/s$/, '');
  if (s.includes(':')) return s.split(':').reduce((a, x) => a * 60 + +x, 0);
  return Number.isFinite(+s) ? +s : null;
};
const AUDIO_MIME = { '.mp3': 'audio/mp3', '.m4a': 'audio/m4a', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.oga': 'audio/ogg', '.flac': 'audio/flac', '.weba': 'audio/webm', '.webm': 'audio/webm', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska' };
async function gemUpload(file, mime, signal) {
  const key = geminiKey(), size = fs.statSync(file).size;
  const sig = () => AbortSignal.any([signal, AbortSignal.timeout(10 * 60000)]);
  const r = await fetch(GEM + '/upload/v1beta/files', {
    method: 'POST', signal: sig(),
    headers: { 'x-goog-api-key': key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': mime, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: { display_name: path.basename(file) } }),
  });
  if (!r.ok) { const t = await r.text(); throw Object.assign(new Error(gemErr(r.status, parseJ(t), t)), { status: gemStatus(r.status) }); }
  const up = r.headers.get('x-goog-upload-url'); if (!up) throw new Error('Gemini didn’t return an upload address.');
  const r2 = await fetch(up, { method: 'POST', signal: sig(), headers: { 'Content-Length': String(size), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, body: await fsp.readFile(file) });
  const t2 = await r2.text(), j2 = parseJ(t2);
  if (!r2.ok || !j2?.file) throw new Error(gemErr(r2.status, j2, t2));
  let f = j2.file;
  // audio is usually ready at once; video needs processing first
  for (let i = 0; f.state && f.state !== 'ACTIVE'; i++) {
    if (f.state === 'FAILED' || i > 90) throw new Error('Gemini couldn’t process the uploaded audio.');
    await sleep(2000); f = await gemini('/v1beta/' + f.name, { method: 'GET', signal });
  }
  return { ...f, mimeType: f.mimeType || mime };
}
const gemDelete = f => f?.name && gemini('/v1beta/' + f.name, { method: 'DELETE' }).catch(() => {});

// Word timestamps from the transcription model → tokens for tokensToCues. The words point into the
// transcript text (start_index, in UTF-8 bytes), so each token also carries the punctuation after it.
function gemWords(resp) {
  const toks = [], langs = {}; let text = '';
  const visit = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(visit);
    if (typeof o.text === 'string' && Array.isArray(o.annotations)) {
      text += (text ? ' ' : '') + o.text;
      const buf = Buffer.from(o.text, 'utf8');
      const ws = o.annotations.filter(a => a && (a.type === 'word_info' || a.start_offset != null || a.startOffset != null));
      ws.forEach((a, i) => {
        const t0 = secs(a.start_offset ?? a.startOffset), t1 = secs(a.end_offset ?? a.endOffset);
        const lc = a.language_code || a.languageCode; if (lc) langs[base(lc)] = (langs[base(lc)] || 0) + 1;
        if (t0 == null) return;
        const si = a.start_index ?? a.startIndex, nx = ws[i + 1] && (ws[i + 1].start_index ?? ws[i + 1].startIndex);
        let s = si != null ? buf.subarray(+si, nx != null ? +nx : buf.length).toString('utf8') : String(a.text || '');
        s = ' ' + s.trim(); if (s.trim()) toks.push({ t0, t1: t1 ?? t0, ws: true, s });
      });
      return;
    }
    for (const v of Object.values(o)) visit(v);
  };
  visit(resp);
  if (!text && typeof resp?.output_text === 'string') text = resp.output_text;
  const lang = Object.entries(langs).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return { toks, text, lang };
}
async function gemTranscribeModel(f, lang, signal) {
  const cfg = { mode: { type: 'verbatim', timestamp_granularities: ['word'] } };
  if (lang) cfg.language_codes = [lang];
  let it = await gemini('/v1beta/interactions', { json: { model: GEM_TX, input: [{ type: 'audio', uri: f.uri, mime_type: f.mimeType }], generation_config: { transcription_config: cfg } }, timeout: 20 * 60000, signal });
  // a long recording may come back still running: wait for it
  for (let i = 0; it?.id && it.status && !/complete|succeed|done/i.test(it.status); i++) {
    if (/fail|cancel|error/i.test(it.status) || i > 400) throw new Error('Gemini’s transcription failed' + (it.error?.message ? ': ' + it.error.message : '.'));
    await sleep(3000); it = await gemini('/v1beta/interactions/' + encodeURIComponent(it.id), { method: 'GET', signal });
  }
  const w = gemWords(it);
  if (!w.toks.length) throw Object.assign(new Error('Gemini’s transcription had no word timings.'), { noWords: true, status: 404 });
  return { cues: tokensToCues(w.toks), lang: w.lang };
}

// Fallback, and YouTube links: a Flash model writes the transcript as timed sentences in JSON.
// Long recordings can exceed one answer; Echo then asks again from where the answer stopped.
const SEG_SCHEMA = { type: 'OBJECT', properties: { language: { type: 'STRING' }, segments: { type: 'ARRAY', items: { type: 'OBJECT', properties: { start: { type: 'NUMBER' }, end: { type: 'NUMBER' }, text: { type: 'STRING' } }, required: ['start', 'end', 'text'], propertyOrdering: ['start', 'end', 'text'] } } }, required: ['segments'], propertyOrdering: ['language', 'segments'] };
const SEG_RE = /\{\s*"start"\s*:\s*"?([\d.:]+)"?\s*,\s*"end"\s*:\s*"?([\d.:]+)"?\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
async function gemSegments(j, media, lang, { youtube = false, total = 0, onCues } = {}) {
  const out = []; let from = 0, L = lang || '';
  for (let round = 0; round < 12; round++) {
    const prompt = `Transcribe all speech in this ${youtube ? 'video' : 'recording'} word for word, in the language it is spoken${L ? ` (${L})` : ''}; do not translate or summarize. `
      + 'Return JSON: "language" is the ISO 639-1 code of the spoken language; "segments" lists one sentence each, in order, with "start" and "end" in seconds from the beginning of the media and "text" with normal punctuation. Leave out music, noises and silence.'
      + (from ? ` Start with the first sentence that begins at or after ${from.toFixed(1)} seconds.` : '');
    const part = { file_data: { file_uri: media.uri, ...(media.mimeType ? { mime_type: media.mimeType } : {}) } };
    if (youtube && from) part.video_metadata = { start_offset: Math.floor(from) + 's' };
    // Flash hears more accurately; Flash-Lite only when Flash stays overloaded
    const req = { contents: [{ role: 'user', parts: [part, { text: prompt }] }], noThink: true,
      generationConfig: { temperature: 0, maxOutputTokens: 65536, responseMimeType: 'application/json', responseSchema: SEG_SCHEMA, ...(youtube ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}) } };
    let r;
    try { r = await gemGenerate(GEM_MODEL, req, { timeout: 20 * 60000, signal: j.ac.signal }); }
    catch (e) { if (!busyErr(e.httpStatus, e.raw) || j.ac.signal.aborted) throw e; j.label = 'Gemini Flash is busy: transcribing with Flash-Lite'; r = await gemGenerate(GEM_LITE, req, { timeout: 20 * 60000, signal: j.ac.signal }); }
    const txt = gemText(r), fin = r?.candidates?.[0]?.finishReason;
    let segs = parseJ(txt)?.segments, lg = parseJ(txt)?.language;
    if (!Array.isArray(segs)) { // cut off mid-answer: keep every complete segment
      segs = []; for (const m of txt.matchAll(SEG_RE)) segs.push({ start: m[1], end: m[2], text: parseJ('"' + m[3] + '"') || m[3] });
      lg = /"language"\s*:\s*"([a-zA-Z-]+)"/.exec(txt)?.[1];
    }
    if (lg && !L) L = base(lg);
    const cues = segs.map(s => ({ start: secs(s.start), end: secs(s.end), text: String(s.text || '').replace(/\s+/g, ' ').trim() }))
      .filter(c => c.text && c.start != null && c.start >= from - 0.5 && !noise(c.text))
      .map(c => ({ start: +c.start.toFixed(2), end: +Math.max(c.end ?? c.start + 1, c.start + 0.3).toFixed(2), text: c.text }));
    out.push(...cues); onCues?.(cues);
    if (total) j.progress = Math.min(99, Math.round(100 * (cues.at(-1)?.end || from) / total));
    const last = cues.at(-1)?.end;
    if (fin !== 'MAX_TOKENS' || !last || last <= from + 1 || (total && last >= total - 2)) break;
    from = last;
  }
  return { cues: out, lang: L };
}

async function transcribeGemini(j, file, lang) {
  const tmp = [], L0 = base(lang) === 'auto' ? '' : base(lang);
  const sig = j.ac.signal;
  // one piece: the transcription model, else a Flash model
  let useFlash = false;
  const piece = async (f, mime, L, total) => {
    const up = await gemUpload(f, mime, sig);
    try {
      if (!useFlash) {
        try { return await gemTranscribeModel(up, L, sig); }
        catch (e) { if (sig.aborted || !(e.noWords || [400, 404].includes(e.status))) throw e; useFlash = true; console.warn('Gemini transcription model unavailable, using ' + GEM_MODEL + ':', e.message); }
      }
      return await gemSegments(j, up, L, { total });
    } finally { gemDelete(up); }
  };
  try {
    j.partial = [];
    if (!T.ffmpeg) { // can't cut the audio: send it whole
      step(j, 'transcribing', 'Transcribing with Gemini');
      const r = await piece(file, AUDIO_MIME[path.extname(file).toLowerCase()] || 'audio/mpeg', L0, 0);
      j.partial.push(...r.cues); return { ...r, lang: r.lang || L0, engine: 'gemini' };
    }
    step(j, 'converting', 'Preparing audio');
    const wav = path.join(WORK, j.id + '.wav'); tmp.push(wav);
    await exec(j, T.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    const pcm = readPcm(wav), dur = pcm.length / 32000, cuts = cutPoints(pcm, 600);
    step(j, 'transcribing', 'Transcribing with Gemini');
    const n = cuts.length - 1, results = new Array(n); let L = L0, shown = 0, doneSec = 0;
    const one = async i => {
      const a = cuts[i], b = cuts[i + 1], w = path.join(WORK, `${j.id}-${i}.wav`), o = path.join(WORK, `${j.id}-${i}.ogg`); tmp.push(w, o);
      writeWav(w, slice(pcm, a, b));
      // Opus at 32 kbit/s: a 10-minute piece is ~2.4 MB to upload
      await run(T.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', w, '-c:a', 'libopus', '-b:a', '32k', o]);
      fsp.rm(w, { force: true }).catch(() => {});
      const r = await piece(o, 'audio/ogg', L, b - a);
      fsp.rm(o, { force: true }).catch(() => {});
      results[i] = r.cues.map(c => ({ ...c, start: +(c.start + a).toFixed(2), end: +(c.end + a).toFixed(2) }));
      if (!L && r.lang) L = r.lang;
      doneSec += b - a; j.progress = Math.min(99, Math.round(100 * doneSec / dur));
      while (shown < n && results[shown]) j.partial.push(...results[shown++]); // lines appear in order
    };
    // the first piece settles the language; the rest run three at a time
    await one(0);
    let next = 1;
    await Promise.all(Array.from({ length: Math.min(3, n - 1) }, async () => { while (next < n) { if (sig.aborted) throw new Error('Cancelled'); await one(next++); } }));
    return { cues: results.flat(), lang: L, engine: 'gemini' };
  } finally { for (const f of tmp) fsp.rm(f, { force: true }).catch(() => {}); }
}
// A YouTube video, read by Gemini from YouTube itself
async function transcribeYouTubeGemini(j, videoId, lang, total) {
  step(j, 'transcribing', 'Transcribing with Gemini');
  j.partial = [];
  const r = await gemSegments(j, { uri: `https://www.youtube.com/watch?v=${videoId}` }, base(lang) === 'auto' ? '' : base(lang), { youtube: true, total, onCues: c => j.partial.push(...c) });
  if (!r.cues.length) throw new Error('Gemini found no speech in this video.');
  return { ...r, engine: 'gemini' };
}

async function runJob(j) {
  const { videoId, url, mediaId, transcribe } = j.opts, lang = j.opts.lang || 'auto';
  const key = videoId ? 'yt-' + videoId : mediaId ? path.basename(mediaId) : 'web-' + crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
  const src = videoId ? `https://www.youtube.com/watch?v=${videoId}` : url;
  const result = {};
  let file = mediaId ? path.join(MEDIA, path.basename(mediaId)) : null;

  // 1. the file to play: what the person chose, or audio for a non-YouTube link
  const want = j.opts.download || (url && !videoId ? 'audio' : null);
  if (want) {
    file = await fetchMedia(j, key, src, want);
    result.mediaId = path.basename(file); result.mediaUrl = '/media/' + encodeURIComponent(result.mediaId); result.video = want === 'video';
  }

  // 2. the transcript, from the cache when this audio was done before
  if (transcribe) {
    const cf = l => path.join(CACHE, `${key}.${base(l) || 'auto'}.json`);
    const hit = j.opts.fresh ? null : [cf(lang)].find(f => fs.existsSync(f));
    if (hit) {
      const c = JSON.parse(await fsp.readFile(hit, 'utf8'));
      result.cues = Array.isArray(c) ? c : c.cues; result.lang = c.lang || (lang !== 'auto' ? lang : ''); result.engine = c.engine || 'whisper';
    } else {
      const engine = pickEngine(j.opts.engine);
      if (!file) { const have = findMedia(key + '-a') || findMedia(key + '-v') || findMedia(key); if (have) file = path.join(MEDIA, have); }
      let r;
      if (engine === 'gemini' && !file && videoId) r = await transcribeYouTubeGemini(j, videoId, lang, j.opts.duration || 0);
      else {
        if (!file) file = await fetchMedia(j, key, src, 'audio');
        if (!fs.existsSync(file)) throw new Error('The audio file is missing.');
        r = engine === 'gemini' ? await transcribeGemini(j, file, lang) : await transcribeFile(j, file, lang);
      }
      Object.assign(result, r);
      const data = JSON.stringify({ lang: r.lang, engine: r.engine, cues: r.cues });
      await fsp.writeFile(cf(r.lang || lang), data);
      if (base(lang) !== base(r.lang)) await fsp.writeFile(cf(lang), data);
    }
  }
  j.result = result; j.state = 'done'; j.progress = 100; j.label = 'Done';
}

// ---------- http ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.webmanifest': 'application/manifest+json', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.oga': 'audio/ogg', '.flac': 'audio/flac', '.weba': 'audio/webm',
  '.webm': 'video/webm', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska' };
const MEDIA_EXT = /^\.(mp3|m4a|aac|wav|ogg|opus|oga|flac|weba|webm|mp4|m4v|mov|mkv)$/;
function send(res, code, obj) { const b = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(b); }
async function body(req, max = 1e6) { let n = 0; const ch = []; for await (const c of req) { n += c.length; if (n > max) throw new Error('Request too large'); ch.push(c); } return JSON.parse(Buffer.concat(ch).toString('utf8') || '{}'); }
function serveFile(req, res, file) {
  let st; try { st = fs.statSync(file); if (!st.isFile()) throw 0; } catch { res.writeHead(404); return res.end('Not found'); }
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    let s = m[1] ? +m[1] : st.size - +m[2], e = m[1] && m[2] ? +m[2] : st.size - 1;
    if (!(s >= 0 && s < st.size && e >= s)) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    e = Math.min(e, st.size - 1);
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${s}-${e}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': e - s + 1 });
    return fs.createReadStream(file, { start: s, end: e }).pipe(res);
  }
  // the page, the service worker and the manifest are checked on every load so updates arrive at once
  const fresh = /^text\/html|manifest/.test(type) || path.basename(file) === 'sw.js';
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': fresh ? 'no-cache' : 'max-age=3600' });
  fs.createReadStream(file).pipe(res);
}
// `from`: how many partial lines the page already has; it gets only the new ones
const pubJob = (j, from) => ({ id: j.id, state: j.state, progress: j.progress, label: j.label, error: j.error, result: j.result, partial: from == null || !j.partial ? undefined : j.partial.slice(from), partialTotal: j.partial?.length || 0 });

// ECHO_PASSWORD: the browser asks for it once (any user name), and every request then carries it
function authed(req) {
  if (!PASSWORD) return true;
  const m = /^Basic\s+(.+)$/i.exec(req.headers.authorization || ''); if (!m) return false;
  const s = Buffer.from(m[1], 'base64').toString('utf8'), pw = s.slice(s.indexOf(':') + 1);
  const h = x => crypto.createHash('sha256').update(x).digest();
  return crypto.timingSafeEqual(h(pw), h(PASSWORD));
}
async function geminiStatus() {
  const k = geminiKey(); if (!k) return null;
  return { fromServer: geminiEnv(), model: GEM_MODEL, transcribeModel: GEM_TX };
}
// When yt-dlp is missing or YouTube blocks it (common from hosting providers), a YouTube link still works:
// the video streams in YouTube's player and Gemini transcribes it
async function ytBasic(url, vid, lang, why) {
  let title = url;
  try { const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + vid), { signal: AbortSignal.timeout(8000) }); if (r.ok) title = (await r.json()).title || title; } catch {}
  return { source: 'youtube', title, duration: null, videoId: vid, language: null, lang: lang === 'auto' ? null : lang, url, captions: null, note: why };
}

const server = http.createServer(async (req, res) => {
  if (!authed(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Echo", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Echo needs its password.'); }
  const u = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(u.pathname);
  try {
    if (p === '/api/gemini/key' && req.method === 'POST') {
      if (geminiEnv()) return send(res, 400, { error: 'The Gemini key is set by GEMINI_API_KEY on the server; change it there.' });
      const key = String((await body(req)).key || '').trim();
      if (!key) { await fsp.rm(GEMINI_FILE, { force: true }); return send(res, 200, { gemini: null }); }
      if (!/^[\w.-]{30,}$/.test(key)) return send(res, 400, { error: 'That doesn’t look like a Gemini API key.' });
      await gemini('/v1beta/models?pageSize=1', { method: 'GET', key, timeout: 15000 }); // checks the key before keeping it
      await fsp.writeFile(GEMINI_FILE, key + '\n', { mode: 0o600 });
      return send(res, 200, { gemini: await geminiStatus() });
    }
    if (p === '/api/ai' && req.method === 'POST') return await aiChat(req, res);
    if (p === '/api/ai/warm' && req.method === 'POST') { const o = await body(req); const a = await aiModels(); aiWarm(a.models.some(m => m.name === o.model) ? o.model : a.model); return send(res, 200, { ok: true }); }
    if (p === '/api/translate' && req.method === 'POST') {
      const o = await body(req, 5e5);
      const texts = (Array.isArray(o.texts) ? o.texts : []).map(String).slice(0, 50);
      if (!texts.length || !o.target) return send(res, 400, { error: 'Nothing to translate.' });
      const r = await deepl('/v2/translate', { text: texts, target_lang: o.target, source_lang: o.source || undefined, context: o.context ? String(o.context).slice(0, 4000) : undefined });
      if (deeplUsage) deeplUsage.used += texts.join('').length;
      return send(res, 200, { translations: r.translations.map(t => t.text), detected: r.translations[0]?.detected_source_language });
    }
    if (p === '/api/deepl/key' && req.method === 'POST') {
      const key = String((await body(req)).key || '').trim();
      if (!key) { await fsp.rm(DEEPL_FILE, { force: true }); deeplUsage = null; return send(res, 200, { deepl: null }); }
      if (!/^[\w-]{20,}(:fx)?$/.test(key)) return send(res, 400, { error: 'That doesn’t look like a DeepL API key.' });
      const u = await deepl('/v2/usage', null, key); // checks the key before keeping it
      await fsp.writeFile(DEEPL_FILE, key + '\n', { mode: 0o600 });
      deeplUsage = { used: u.character_count, limit: u.character_limit };
      return send(res, 200, { deepl: { ...deeplUsage } });
    }
    if (p === '/api/status') { detectTools(); const a = await aiModels(); return send(res, 200, { version: API_VERSION, deepl: await deeplStatus(), gemini: await geminiStatus(), ai: a.models.length ? { url: AI_URL, models: a.models, model: a.model } : null, ok: true, ytdlp: !!T.ytdlp, ffmpeg: !!T.ffmpeg, whisper: !!(T.whisper && T.model), parakeet: !!(T.parakeet && T.pkModel), local: localTx(), engine: pickEngine(), model: T.model ? path.basename(T.model) : null }); }
    if (p === '/api/link' && req.method === 'POST') {
      const { url, lang } = await body(req);
      if (!/^https?:\/\/\S+$/i.test(url || '')) return send(res, 400, { error: 'That doesn’t look like a web link.' });
      const vid = ytId(url);
      try { return send(res, 200, await linkInfo(url, lang || 'en')); }
      catch (e) {
        if (!vid) throw e;
        console.warn('yt-dlp couldn’t read', url, '-', e.message);
        return send(res, 200, await ytBasic(url, vid, lang || 'en', T.ytdlp ? 'YouTube didn’t let this server read the video’s captions.' : null));
      }
    }
    if (p === '/api/jobs' && req.method === 'POST') {
      const o = await body(req);
      if (o.url && !/^https?:\/\/\S+$/i.test(o.url)) return send(res, 400, { error: 'Bad link.' });
      if (o.videoId && !/^[\w-]{11}$/.test(o.videoId)) return send(res, 400, { error: 'Bad video id.' });
      if (o.mediaId && !fs.existsSync(path.join(MEDIA, path.basename(o.mediaId)))) return send(res, 404, { error: 'That media file is no longer on the server.' });
      if (!o.url && !o.videoId && !o.mediaId) return send(res, 400, { error: 'Nothing to do.' });
      const download = ['audio', 'video'].includes(o.download) ? o.download : null;
      if (!o.transcribe && !download && !o.url) return send(res, 400, { error: 'Nothing to do.' });
      const engine = ['local', 'gemini'].includes(o.engine) ? o.engine : null;
      return send(res, 200, pubJob(newJob({ url: o.url, videoId: o.videoId, mediaId: o.mediaId && path.basename(o.mediaId), lang: String(o.lang || 'auto'), transcribe: !!o.transcribe, fresh: !!o.fresh, download, engine, duration: +o.duration || 0 })));
    }
    let m = p.match(/^\/api\/jobs\/([a-f0-9]+)$/);
    if (m) {
      const j = jobs.get(m[1]); if (!j) return send(res, 404, { error: 'This job is gone (the server may have restarted).' });
      if (req.method === 'DELETE') { j.cancelled = true; j.ac.abort(); try { j.proc?.kill(); } catch {} const qi = queue.indexOf(j); if (qi >= 0) queue.splice(qi, 1); j.state = 'error'; j.error = 'Cancelled'; return send(res, 200, pubJob(j)); }
      const from = u.searchParams.get('from');
      return send(res, 200, pubJob(j, from == null ? null : Math.max(0, +from || 0)));
    }
    if (p === '/api/upload' && req.method === 'POST') {
      const ext = path.extname(u.searchParams.get('name') || '').toLowerCase();
      if (!MEDIA_EXT.test(ext)) return send(res, 400, { error: 'That file type isn’t supported.' });
      const id = 'up-' + crypto.randomBytes(6).toString('hex') + ext, dest = path.join(MEDIA, id);
      await new Promise((ok, bad) => { const w = fs.createWriteStream(dest); req.pipe(w); w.on('finish', ok); w.on('error', bad); req.on('error', bad); });
      return send(res, 200, { mediaId: id, mediaUrl: '/media/' + encodeURIComponent(id) });
    }
    if (p.startsWith('/media/')) return serveFile(req, res, path.join(MEDIA, path.basename(p)));
    if (p.startsWith('/api/')) return send(res, 404, { error: 'Unknown API' });
    const f = path.normalize(path.join(PUB, p === '/' ? 'index.html' : p));
    if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
    return serveFile(req, res, f);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, e.status >= 400 && e.status < 600 ? e.status : 500, { error: String(e.message || e) });
  }
});
server.listen(PORT, HOST, () => {
  console.log(`Echo is running at http://${HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST}:${PORT}`);
  if (!/^(127\.|localhost$|::1$)/.test(HOST) && !PASSWORD) console.warn('WARNING: Echo is reachable from other machines but ECHO_PASSWORD is not set, so anyone who finds it can use your API keys.');
  console.log(`gemini: ${geminiKey() ? 'key set (' + GEM_MODEL + ', transcription ' + GEM_TX + ')' : 'no key'}\ntranscription: ${pickEngine()}`);
  console.log(`yt-dlp: ${T.ytdlp || 'missing'}\nffmpeg: ${T.ffmpeg || 'missing'}\nwhisper: ${T.whisper || 'missing'} (${T.model ? path.basename(T.model) : 'no model'})\nparakeet: ${T.parakeet && T.pkModel ? path.basename(T.pkModel) : 'missing'}\nvad: ${T.vad ? path.basename(T.vad) : 'missing'}\nthreads: ${THREADS}`);
});
