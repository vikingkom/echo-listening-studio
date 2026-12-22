// Groq, called straight from this browser with the person's own Groq key: transcription with Whisper, and
// text answers (translations, word lookups, explanations) from the language models it hosts.
// Groq takes files up to 25 MB (free tier). Longer ones are cut into overlapping pieces here: MP3s are cut
// between frames without decoding; anything else is decoded and sent as small mono WAV pieces.
// Gives the same result as EchoGemini.transcribeFile: { cues, lang, engine }.
(function (g) {
  'use strict';
  const BASE = 'https://api.groq.com/openai/v1';
  const MAX = 24e6, PIECE = 600, OVER = 6, RATE = 16000; // bytes per request, seconds per piece, seconds of overlap, WAV sample rate
  const Q = { key: '', base: BASE };
  const parseJ = t => { try { return JSON.parse(t); } catch (e) { return null; } };
  const abortErr = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
  const sleep = (ms, signal) => new Promise((ok, bad) => {
    if (signal && signal.aborted) return bad(abortErr());
    const t = setTimeout(ok, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); bad(abortErr()); }, { once: true });
  });
  const netErr = () => new Error(typeof navigator !== 'undefined' && navigator.onLine === false ? 'You’re offline. This needs the internet.' : 'Can’t reach Groq.');
  function errText(status, body, text) {
    const j = parseJ(body), m = String((j && j.error && j.error.message) || body || status);
    if (status === 401) return 'Groq didn’t accept the API key.';
    if (status === 413) return text ? 'This is more text than your Groq plan allows per minute. Choose another model in Settings.' : 'Groq says this file is too large.';
    if (text && (status === 404 || /model.*(not exist|decommissioned|not have access|blocked)/i.test(m))) return 'Your Groq account can’t use this model. Choose another one in Settings.';
    if (status === 429) { const w = (/try again in ([\dhms.]+)/i.exec(m) || [])[1]; return 'Groq’s usage limit is reached. Try again ' + (w ? 'in ' + w.replace(/\.$/, '').replace(/\.\d+s/, 's') : 'later') + ', or choose ' + (text ? 'another model' : 'Gemini for transcription') + ' in Settings.'; }
    if (status >= 500) return 'Groq is having trouble right now. Try again in a minute.';
    return 'Groq: ' + m.slice(0, 300);
  }
  Q.check = async key => {
    let r; try { r = await fetch(Q.base + '/models', { headers: { Authorization: 'Bearer ' + key } }); } catch (e) { throw netErr(); }
    if (!r.ok) throw new Error(errText(r.status, await r.text()));
  };

  // the text models this account can use (Groq's list also has speech and safety models)
  Q.textModels = async () => {
    const r = await fetch(Q.base + '/models', { headers: { Authorization: 'Bearer ' + Q.key } });
    if (!r.ok) throw new Error(errText(r.status, await r.text(), true));
    return ((await r.json()).data || []).filter(m => m && m.id && m.active !== false && !/whisper|orpheus|guard|tts|speech/i.test(m.id)).map(m => String(m.id)).sort();
  };

  // ---- text answers: same call as EchoGemini.stream -> { text, model } ----
  // as little thinking as each model accepts; models not named here get their own default
  const think = m => /gpt-oss/.test(m) ? { reasoning_effort: 'low', include_reasoning: false } : /qwen3/.test(m) ? { reasoning_effort: 'none' } : {};
  const clean = t => t.replace(/<think>[\s\S]*?(<\/think>\s*|$)/g, ''); // some models write their thinking into the answer
  Q.stream = async function (prompt, { model, json = false, onText, signal, maxWait = 10 } = {}) {
    if (!Q.key) throw new Error('Add a Groq API key first.');
    // Groq's JSON mode only makes objects; a list is asked for in the prompt alone
    let extra = think(model), mode = json && !/JSON array/.test(prompt) ? { response_format: { type: 'json_object' } } : {};
    for (let i = 0; ; i++) {
      const live = !!onText && !json; let r;
      try {
        r = await fetch(Q.base + '/chat/completions', { method: 'POST', signal, headers: { Authorization: 'Bearer ' + Q.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: [{ role: 'user', content: String(prompt) }], temperature: 0.2, stream: live, ...extra, ...mode }) });
      } catch (e) { if (signal && signal.aborted) throw e; throw netErr(); }
      if (!r.ok) {
        const t = await r.text();
        if (r.status === 400 && /reasoning/i.test(t) && Object.keys(extra).length) { extra = {}; continue; }
        if (r.status === 400 && /json/i.test(t) && mode.response_format) { mode = {}; continue; }
        const secs = parseFloat(r.headers.get('retry-after')) || 2 * 2 ** i;
        if (i < 4 && (r.status === 429 || r.status >= 500) && secs <= maxWait) { await sleep(secs * 1000 + 300, signal); continue; }
        throw Object.assign(new Error(errText(r.status, t, true)), { status: r.status });
      }
      let text = '';
      if (!live) { const j = parseJ(await r.text()); text = clean(String(j?.choices?.[0]?.message?.content || '')); }
      else {
        const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', all = '';
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true }); let k;
          while ((k = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
            const j = line.startsWith('data:') ? parseJ(line.slice(5).trim()) : null; if (!j) continue;
            if (j.error) throw new Error(errText(500, ''));
            const d = j.choices?.[0]?.delta?.content; if (d) { all += d; text = clean(all); if (text) onText({ text }); }
          }
        }
      }
      if (!text.trim()) throw new Error('The model on Groq gave an empty answer. Try again.');
      return { text, model };
    }
  };

  // ---- cutting long files ----
  const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  function frame(b, i) { // an MPEG layer III frame header at i -> its length in bytes and seconds
    if (b[i] !== 0xFF || (b[i + 1] & 0xE6) !== 0xE2) return null;
    const v = (b[i + 1] >> 3) & 3, br = b[i + 2] >> 4, sr = (b[i + 2] >> 2) & 3;
    if (v === 1 || !br || br === 15 || sr === 3) return null;
    const v1 = v === 3, rate = [44100, 48000, 32000][sr] / (v1 ? 1 : v === 2 ? 2 : 4), kbps = (v1 ? BR1 : BR2)[br];
    return { len: Math.floor((v1 ? 144 : 72) * kbps * 1000 / rate) + ((b[i + 2] >> 1) & 1), dur: (v1 ? 1152 : 576) / rate };
  }
  function mp3Pieces(b) { // -> [{from, to (bytes), start, end (seconds)}] or null when it isn't a clean MP3
    let i = 0, t = 0, bad = 0; const fs = [];
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) i = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127));
    const tag = i => /Xing|Info/.test(String.fromCharCode(...b.subarray(i, i + 48))); // a header frame with the whole file's length, no sound
    while (i < b.length - 4) {
      const f = frame(b, i);
      if (f && !fs.length && tag(i)) { i += f.len; continue; }
      if (f && (i + f.len >= b.length - 4 || frame(b, i + f.len))) { fs.push([i, t]); t += f.dur; i += f.len; } else { i++; if (fs.length && ++bad > 200000) return null; }
    }
    if (fs.length < 100) return null;
    const at = s => { let lo = 0, hi = fs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (fs[m][1] < s) lo = m + 1; else hi = m; } return lo; };
    const out = [];
    for (let s = 0; s < t; s += PIECE) {
      const a = at(s), z = at(s + PIECE + OVER);
      out.push({ from: fs[a][0], to: z < fs.length ? fs[z][0] : b.length, start: fs[a][1], end: Math.min(t, s + PIECE + OVER) });
      if (s + PIECE + OVER >= t) break;
    }
    return out;
  }
  function wav(pcm) {
    const v = new DataView(new ArrayBuffer(44 + pcm.length * 2)), s = (o, t) => [...t].forEach((c, k) => v.setUint8(o + k, c.charCodeAt(0)));
    s(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, pcm.length * 2, true);
    for (let k = 0; k < pcm.length; k++) v.setInt16(44 + k * 2, Math.max(-1, Math.min(1, pcm[k])) * 32767, true);
    return new Blob([v.buffer], { type: 'audio/wav' });
  }
  async function wavPieces(blob) {
    let a;
    try { const C = g.OfflineAudioContext || g.webkitOfflineAudioContext; a = await new C(1, 1, RATE).decodeAudioData(await blob.arrayBuffer()); }
    catch (e) { throw new Error('This browser couldn’t split the file for Groq. Use an MP3 or a file under 24 MB, or choose Gemini for transcription in Settings.'); }
    const chs = []; for (let c = 0; c < a.numberOfChannels; c++) chs.push(a.getChannelData(c));
    const out = [];
    for (let s = 0; s < a.duration; s += PIECE) {
      const end = Math.min(a.duration, s + PIECE + OVER);
      out.push({ start: s, end, name: 'audio.wav', get: () => {
        const from = Math.round(s * RATE), n = Math.min(chs[0].length, Math.round(end * RATE)) - from, p = new Float32Array(n);
        for (const ch of chs) for (let k = 0; k < n; k++) p[k] += ch[from + k] / chs.length;
        return wav(p);
      } });
      if (end >= a.duration) break;
    }
    return out;
  }
  // the file type as an extension Groq accepts, or '' when the file has to be converted first
  function extOf(type, name) {
    const x = ((String(name || '').match(/\.(\w+)$/) || [])[1] || '').toLowerCase(), t = String(type || '').toLowerCase();
    if (/^(flac|mp3|mp4|mpeg|mpga|m4a|ogg|wav|webm)$/.test(x)) return x;
    if (/^(opus|oga)$/.test(x)) return 'ogg';
    if (x === 'm4v') return 'mp4';
    if (/^(mov|mkv|aac|3gp)$/.test(x)) return '';
    const m = [[/mpeg|mp3/, 'mp3'], [/^audio\/(mp4|x-m4a|m4a)/, 'm4a'], [/^video\/mp4/, 'mp4'], [/webm/, 'webm'], [/ogg|opus/, 'ogg'], [/wav/, 'wav'], [/flac/, 'flac']].find(p => p[0].test(t));
    return m ? m[1] : '';
  }
  async function pieces(blob, name) {
    const x = extOf(blob.type, name);
    if (x && blob.size <= MAX) return [{ start: 0, end: Infinity, name: 'audio.' + x, get: () => blob }];
    if (x === 'mp3') {
      const p = mp3Pieces(new Uint8Array(await blob.arrayBuffer()));
      if (p && p.every(q => q.to - q.from <= MAX)) return p.map(q => ({ start: q.start, end: q.end, name: 'audio.mp3', get: () => blob.slice(q.from, q.to, 'audio/mpeg') }));
    }
    return wavPieces(blob);
  }

  // ---- one request ----
  function send(fd, signal, onProgress) {
    return new Promise((ok, bad) => {
      if (signal && signal.aborted) return bad(abortErr());
      const x = new XMLHttpRequest(), stop = () => x.abort(); x.open('POST', Q.base + '/audio/transcriptions');
      x.setRequestHeader('Authorization', 'Bearer ' + Q.key);
      x.upload.onprogress = e => onProgress && e.lengthComputable && onProgress(e.loaded / e.total);
      x.onload = () => ok({ status: x.status, body: x.responseText, wait: parseFloat(x.getResponseHeader('retry-after')) });
      x.onerror = () => bad(netErr()); x.onabort = () => bad(abortErr());
      x.onloadend = () => signal && signal.removeEventListener('abort', stop);
      if (signal) signal.addEventListener('abort', stop, { once: true });
      x.send(fd);
    });
  }
  async function request(piece, model, lang, signal, onProgress, onStep) {
    const file = piece.get();
    for (let i = 0; ; i++) {
      const fd = new FormData();
      fd.append('file', file, piece.name); fd.append('model', model); fd.append('response_format', 'verbose_json'); fd.append('temperature', '0');
      fd.append('timestamp_granularities[]', 'word'); fd.append('timestamp_granularities[]', 'segment');
      if (lang) fd.append('language', lang);
      const r = await send(fd, signal, onProgress);
      if (r.status < 300) { const j = parseJ(r.body); if (j) return j; throw new Error('Groq’s answer couldn’t be read. Try again.'); }
      const secs = r.wait > 0 ? r.wait : 3 * 2 ** i; // short waits are sat out; long ones (hourly limits) are reported
      if (i < 3 && (r.status === 429 || r.status >= 500) && secs <= 90) { onStep && onStep('Groq asked to wait a moment'); await sleep(secs * 1000 + 500, signal); continue; }
      throw new Error(errText(r.status, r.body));
    }
  }

  // ---- Whisper's answer -> timed words with their punctuation ----
  // The word list can come without punctuation, so each word is found again in the full text.
  const silent = s => s.no_speech_prob > 0.6 && s.avg_logprob < -1; // Whisper invents text in silence and music
  function tokens(r) {
    const segs = Array.isArray(r.segments) ? r.segments : [], drop = segs.filter(silent), keep = segs.filter(s => !silent(s));
    const text = segs.length ? keep.map(s => s.text).join('') : String(r.text || ''), low = text.toLowerCase();
    const ws = (Array.isArray(r.words) ? r.words : []).filter(w => w && Number.isFinite(+w.start) && String(w.word || '').trim() && !drop.some(s => (+w.start + +w.end) / 2 >= s.start && (+w.start + +w.end) / 2 < s.end));
    const out = []; let cur = 0;
    for (const w of ws) {
      const raw = String(w.word).trim(), core = raw.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || raw.toLowerCase();
      let p = low.length === text.length ? low.indexOf(core, cur) : -1;
      if (p > cur + 80) p = -1;
      let from = p; if (p >= 0) { while (from > cur && !/\s/.test(text[from - 1])) from--; cur = p + core.length; }
      out.push({ t0: +w.start, t1: Math.max(+w.end || 0, +w.start), from, raw });
    }
    out.forEach((o, i) => {
      if (o.from < 0) { o.s = ' ' + o.raw + ' '; return; }
      const nx = out[i + 1]; let end = nx ? nx.from : text.length;
      if (end < 0) { const m = /\s/.exec(text.slice(o.from + 1)); end = m ? o.from + 1 + m.index : text.length; }
      o.s = text.slice(o.from, end);
    });
    // "z. B.", "d. h.": one token, so the line isn't cut inside it
    const toks = [];
    for (const { t0, t1, s } of out) { const l = toks[toks.length - 1]; if (l && /^[^\p{L}]*\p{L}\.$/u.test(l.s.trim()) && /^\p{L}\./u.test(s.trim())) { l.s += s; l.t1 = t1; } else toks.push({ t0, t1, s }); }
    return { toks, segs: keep };
  }
  const NAMES = { english: 'en', spanish: 'es', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt', japanese: 'ja', korean: 'ko', chinese: 'zh', russian: 'ru', dutch: 'nl', polish: 'pl', turkish: 'tr', arabic: 'ar', hindi: 'hi', swedish: 'sv', ukrainian: 'uk', vietnamese: 'vi', indonesian: 'id', thai: 'th', czech: 'cs', danish: 'da', finnish: 'fi', greek: 'el', hebrew: 'he', hungarian: 'hu', norwegian: 'no', romanian: 'ro', bulgarian: 'bg', croatian: 'hr', serbian: 'sr', slovak: 'sk', slovenian: 'sl', catalan: 'ca', persian: 'fa', malay: 'ms', tagalog: 'tl' };
  const langCode = s => { s = String(s || '').toLowerCase(); return NAMES[s] || (/^[a-z]{2}$/.test(s) ? s : ''); };

  Q.transcribeFile = async function (blob, name, { model = 'whisper-large-v3-turbo', lang = '', signal, onStep, onProgress, onCues } = {}) {
    if (!Q.key) throw new Error('Add a Groq API key first.');
    onStep && onStep('Preparing the audio');
    const ps = await pieces(blob, name), n = ps.length, cues = []; let L = lang;
    for (let i = 0; i < n; i++) {
      const p = ps[i], of = n > 1 ? ` (part ${i + 1} of ${n})` : '';
      if (signal && signal.aborted) throw abortErr();
      onStep && onStep('Transcribing with Whisper on Groq' + of); onProgress && onProgress(i / n);
      const r = await request(p, model, L, signal, f => onProgress && onProgress((i + f * 0.9) / n), onStep);
      if (!L) L = langCode(r.language);
      const { toks, segs } = tokens(r);
      // neighbouring pieces share a few seconds: the first half comes from the earlier piece, the rest from the later one
      const lo = i ? p.start + OVER / 2 : -1, hi = i < n - 1 ? ps[i + 1].start + OVER / 2 : Infinity, mine = (a, b) => { const m = (a + b) / 2; return m >= lo && m < hi; };
      const got = toks.length
        ? g.EchoGemini.tokensToCues(toks.map(t => ({ ...t, t0: t.t0 + p.start, t1: t.t1 + p.start })).filter(t => mine(t.t0, t.t1)))
        : segs.map(s => ({ start: +(s.start + p.start).toFixed(2), end: +(s.end + p.start).toFixed(2), text: String(s.text || '').trim() })).filter(c => c.text && mine(c.start, c.end));
      cues.push(...got); if (n > 1 && got.length && onCues) onCues(got);
    }
    if (!cues.length) throw new Error('Whisper found no speech in this recording.');
    return { cues, lang: L, engine: /turbo/.test(model) ? 'groq-turbo' : 'groq' };
  };
  Q._test = { tokens, mp3Pieces, pieces, extOf, langCode };
  g.EchoGroq = Q;
})(typeof window !== 'undefined' ? window : globalThis);
