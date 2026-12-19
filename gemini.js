// Echo without a server (e.g. on GitHub Pages): the page calls Google's Gemini API directly with the
// person's own key, kept in this browser only. Same jobs the Echo server does with Gemini:
// word lookups / explanations / translations (streamed), and transcription of audio and video files.
(function (g) {
  'use strict';
  const BASE = 'https://generativelanguage.googleapis.com';
  const M = { flash: 'gemini-flash-latest', lite: 'gemini-flash-lite-latest', tx: 'gemini-transcribe-1' };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const parseJ = t => { try { return JSON.parse(t); } catch (e) { return null; } };
  const base = s => String(s || '').toLowerCase().split(/[-_]/)[0];
  const G = { key: '', models: M };

  function errText(status, m) {
    m = String(m || status);
    if (/api key not valid|api_key_invalid|invalid api key/i.test(m) || status === 401) return 'Gemini didn’t accept the API key.';
    if (/credits are depleted|billing|prepay/i.test(m)) return 'Your Gemini credit is used up. Add funds in Google AI Studio (Billing), or use a key from a project without billing (free tier).';
    if (status === 429) return 'Gemini’s free-tier limit is reached. Wait a minute and try again.';
    if (/high demand|overloaded/i.test(m) || status === 503) return 'Gemini is overloaded right now. Try again in a minute.';
    return 'Gemini: ' + m.slice(0, 300);
  }
  const busy = (s, m) => s === 503 || s === 500 || /high demand|overloaded|try again later/i.test(m || '');
  const netErr = () => Object.assign(new Error(typeof navigator !== 'undefined' && navigator.onLine === false ? 'You’re offline. This needs the internet.' : 'Can’t reach Gemini.'), { net: true });

  // one API call; "busy" answers are retried up to 3 times
  async function call(p, { method = 'POST', json, signal, key = G.key } = {}) {
    if (!key) throw Object.assign(new Error('Add a Gemini API key first.'), { status: 400 });
    for (let i = 0; ; i++) {
      let r;
      try { r = await fetch(BASE + p, { method, signal, headers: { 'x-goog-api-key': key, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined }); }
      catch (e) { if (signal && signal.aborted) throw e; throw Object.assign(netErr(), { cause: e }); }
      const t = await r.text(), j = parseJ(t);
      if (r.ok) return j;
      const m = (j && j.error && j.error.message) || t;
      if (i < 3 && busy(r.status, m) && !(signal && signal.aborted)) { await sleep(2000 * 2 ** i); continue; }
      throw Object.assign(new Error(errText(r.status, m)), { status: r.status, raw: m });
    }
  }
  G.check = key => call('/v1beta/models?pageSize=1', { method: 'GET', key });

  // as little thinking as each model accepts: Lite takes "minimal", Flash only "low"
  const LEVELS = ['minimal', 'low', null], at = {};
  const think = m => { const l = LEVELS[at[m] || 0]; return l ? { thinkingConfig: { thinkingLevel: l } } : {}; };
  const refused = (m, t) => { if (/think/i.test(t || '') && (at[m] || 0) < LEVELS.length - 1) { at[m] = (at[m] || 0) + 1; return true; } return false; };
  const textOf = j => ((j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');

  async function generate(model, req, opts = {}) {
    for (;;) {
      try { return await call(`/v1beta/models/${encodeURIComponent(model)}:generateContent`, { ...opts, json: { ...req, generationConfig: { ...req.generationConfig, ...(opts.noThink ? {} : think(model)) } } }); }
      catch (e) { if (!(e.status === 400 && refused(model, e.raw))) throw e; }
    }
  }

  // streamed answer: onText({text}) as it grows; an overloaded Flash falls back to Lite
  G.stream = async function (prompt, { model = M.lite, json = false, onText, signal } = {}) {
    const gc = { temperature: 0.2, ...(json ? { responseMimeType: 'application/json' } : {}) };
    for (let tries = 0; ; tries++) {
      let r;
      try {
        r = await fetch(`${BASE}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { method: 'POST', signal,
          headers: { 'x-goog-api-key': G.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: String(prompt) }] }], generationConfig: { ...gc, ...think(model) } }) });
      } catch (e) { if (signal && signal.aborted) throw e; throw netErr(); }
      if (!r.ok) {
        const t = await r.text(), m = (parseJ(t) && parseJ(t).error && parseJ(t).error.message) || t;
        if (r.status === 400 && refused(model, m)) continue;
        if (busy(r.status, m) && tries < 3) { if (tries === 0) await sleep(1500); else model = M.lite; continue; }
        throw Object.assign(new Error(errText(r.status, m)), { status: r.status });
      }
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', text = '';
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true }); let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const j = parseJ(line.slice(5).trim()); if (!j) continue;
          if (j.error) throw new Error(errText(500, j.error.message));
          const t = textOf(j); if (t) { text += t; onText && onText({ text }); }
        }
      }
      return { text, model };
    }
  };

  // ---- files: resumable upload (XMLHttpRequest in browsers, for upload progress) ----
  // Gemini's transcription model ignores files labelled as video (it hears nothing, and Echo fell back to
  // Flash, whose timings drift). The same file labelled as audio in its container works, word timings and all.
  const audioMime = (type, name) => {
    const t = String(type || '').toLowerCase(), ext = (String(name || '').match(/\.(\w+)$/) || [])[1] || '';
    if (/^audio\//.test(t)) return t;
    if (/mp4|quicktime|3gpp|m4v/.test(t) || /^(mp4|m4v|mov|3gp)$/i.test(ext)) return 'audio/mp4';
    if (/webm|matroska/.test(t) || /^(webm|mkv)$/i.test(ext)) return 'audio/webm';
    if (/ogg/.test(t) || /^ogg$/i.test(ext)) return 'audio/ogg';
    if (/^(m4a|aac)$/i.test(ext)) return 'audio/mp4';
    if (/^wav$/i.test(ext)) return 'audio/wav';
    return t || 'audio/mpeg';
  };
  G.audioMime = audioMime;
  G.upload = async function (blob, name, { signal, onProgress } = {}) {
    const mime = audioMime(blob.type, name);
    let r;
    try {
      r = await fetch(BASE + '/upload/v1beta/files', { method: 'POST', signal, headers: { 'x-goog-api-key': G.key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(blob.size), 'X-Goog-Upload-Header-Content-Type': mime, 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: { display_name: String(name || 'audio').slice(0, 100) } }) });
    } catch (e) { if (signal && signal.aborted) throw e; throw netErr(); }
    if (!r.ok) { const t = await r.text(); throw Object.assign(new Error(errText(r.status, (parseJ(t) && parseJ(t).error && parseJ(t).error.message) || t)), { status: r.status }); }
    const url = r.headers.get('x-goog-upload-url');
    if (!url) throw new Error('Gemini didn’t return an upload address to this browser.');
    let j;
    if (typeof XMLHttpRequest !== 'undefined') {
      j = await new Promise((ok, bad) => {
        const x = new XMLHttpRequest(); x.open('POST', url);
        x.setRequestHeader('X-Goog-Upload-Offset', '0'); x.setRequestHeader('X-Goog-Upload-Command', 'upload, finalize');
        x.upload.onprogress = e => onProgress && e.lengthComputable && onProgress(e.loaded / e.total);
        x.onload = () => x.status < 300 ? ok(parseJ(x.responseText)) : bad(new Error(errText(x.status, x.responseText)));
        x.onerror = () => bad(netErr()); x.onabort = () => bad(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
        if (signal) signal.addEventListener('abort', () => x.abort(), { once: true });
        x.send(blob);
      });
    } else {
      const r2 = await fetch(url, { method: 'POST', signal, headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, body: blob });
      const t2 = await r2.text(); if (!r2.ok) throw new Error(errText(r2.status, t2)); j = parseJ(t2);
    }
    let f = j && j.file; if (!f) throw new Error('Gemini didn’t accept the upload.');
    for (let i = 0; f.state && f.state !== 'ACTIVE'; i++) {
      if (f.state === 'FAILED' || i > 90) throw new Error('Gemini couldn’t process the uploaded audio.');
      await sleep(2000); f = await call('/v1beta/' + f.name, { method: 'GET', signal });
    }
    return { ...f, mimeType: f.mimeType || mime };
  };
  G.remove = f => f && f.name ? call('/v1beta/' + f.name, { method: 'DELETE' }).catch(() => {}) : Promise.resolve();

  // ---- word timestamps -> sentence lines (same rules as the Echo server) ----
  const ABBR = /(^|\s)(\d{1,2}|z\.\s?B|d\.\s?h|u\.\s?a|bzw|usw|ca|Nr|Dr|Mr|Mrs|Ms|St|etc|vs|e\.g|i\.e|Sr|Sra|Hr|Fr)\.$/i;
  function tokensToCues(tk) {
    const out = []; let cur = null;
    const push = () => { if (cur) { const text = cur.text.replace(/\s+/g, ' ').trim(); if (text) out.push({ start: +cur.start.toFixed(2), end: +cur.end.toFixed(2), text, ws: cur.ws }); } cur = null; };
    for (let i = 0; i < tk.length; i++) {
      const t = tk[i];
      if (cur && t.t0 - cur.end > 1.5) push();
      if (!cur) cur = { start: t.t0, end: t.t1, text: '', ws: [] };
      cur.text += t.s; cur.ws.push([t.s.trim(), +t.t0.toFixed(2), +t.t1.toFixed(2)]); cur.end = Math.max(cur.end, t.t1);
      const s = cur.text.trim(), d = cur.end - cur.start;
      if ((/[.!?…。！？]["'”»)]*$/.test(s) && !ABBR.test(s)) || (d > 18 && /[,;:]$/.test(s)) || d > 30) push();
    }
    push(); return out;
  }
  const secs = v => {
    if (v == null) return null; if (typeof v === 'number') return v;
    if (typeof v === 'object') return (+v.seconds || 0) + (+v.nanos || 0) / 1e9;
    const s = String(v).trim().replace(/s$/, '');
    if (s.includes(':')) return s.split(':').reduce((a, x) => a * 60 + +x, 0);
    return Number.isFinite(+s) ? +s : null;
  };
  function words(resp) {
    const toks = [], langs = {}, enc = new TextEncoder(), dec = new TextDecoder();
    const visit = o => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(visit);
      if (typeof o.text === 'string' && Array.isArray(o.annotations)) {
        const buf = enc.encode(o.text);
        const ws = o.annotations.filter(a => a && (a.type === 'word_info' || a.start_offset != null || a.startOffset != null));
        ws.forEach((a, i) => {
          const t0 = secs(a.start_offset ?? a.startOffset), t1 = secs(a.end_offset ?? a.endOffset);
          const lc = a.language_code || a.languageCode; if (lc) langs[base(lc)] = (langs[base(lc)] || 0) + 1;
          if (t0 == null) return;
          const si = a.start_index ?? a.startIndex, nx = ws[i + 1] && (ws[i + 1].start_index ?? ws[i + 1].startIndex);
          let s = si != null ? dec.decode(buf.subarray(+si, nx != null ? +nx : buf.length)) : String(a.text || '');
          s = ' ' + s.trim(); if (s.trim()) toks.push({ t0, t1: t1 ?? t0, s });
        });
        return;
      }
      for (const v of Object.values(o)) visit(v);
    };
    visit(resp);
    return { toks, lang: (Object.entries(langs).sort((a, b) => b[1] - a[1])[0] || [''])[0] };
  }

  async function transcribeModel(f, lang, signal) {
    const cfg = { mode: { type: 'verbatim', timestamp_granularities: ['word'] } };
    if (lang) cfg.language_codes = [lang];
    let it = await call('/v1beta/interactions', { json: { model: M.tx, input: [{ type: 'audio', uri: f.uri, mime_type: f.mimeType }], generation_config: { transcription_config: cfg } }, signal });
    for (let i = 0; it && it.id && it.status && !/complete|succeed|done/i.test(it.status); i++) {
      if (/fail|cancel|error/i.test(it.status) || i > 600) throw new Error('Gemini’s transcription failed.');
      await sleep(3000); it = await call('/v1beta/interactions/' + encodeURIComponent(it.id), { method: 'GET', signal });
    }
    const w = words(it);
    if (!w.toks.length) throw Object.assign(new Error('No word timings came back.'), { noWords: true });
    return { cues: tokensToCues(w.toks), lang: w.lang };
  }

  // Flash writes timed sentences as JSON; asked again from where a long answer stopped
  const SCHEMA = { type: 'OBJECT', properties: { language: { type: 'STRING' }, segments: { type: 'ARRAY', items: { type: 'OBJECT', properties: { start: { type: 'NUMBER' }, end: { type: 'NUMBER' }, text: { type: 'STRING' } }, required: ['start', 'end', 'text'], propertyOrdering: ['start', 'end', 'text'] } } }, required: ['segments'], propertyOrdering: ['language', 'segments'] };
  const SEG = /\{\s*"start"\s*:\s*"?([\d.:]+)"?\s*,\s*"end"\s*:\s*"?([\d.:]+)"?\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
  const noise = t => !t || /^\[.*\]$|^\(.*\)$|^\*.*\*$/.test(t);
  async function segments(media, lang, { youtube = false, total = 0, onCues, onProgress, onLabel, signal } = {}) {
    const out = []; let from = 0, L = lang || '';
    for (let round = 0; round < 12; round++) {
      const prompt = `Transcribe all speech in this ${youtube ? 'video' : 'recording'} word for word, in the language it is spoken${L ? ` (${L})` : ''}; do not translate or summarize. `
        + 'Return JSON: "language" is the ISO 639-1 code of the spoken language; "segments" lists one sentence each, in order, with "start" and "end" in seconds from the beginning of the media and "text" with normal punctuation. Leave out music, noises and silence.'
        + (from ? ` Start with the first sentence that begins at or after ${from.toFixed(1)} seconds.` : '');
      const part = media.inline ? { inline_data: media.inline } : { file_data: { file_uri: media.uri, ...(media.mimeType ? { mime_type: media.mimeType } : {}) } };
      if (youtube && from) part.video_metadata = { start_offset: Math.floor(from) + 's' };
      const req = { contents: [{ role: 'user', parts: [part, { text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 65536, responseMimeType: 'application/json', responseSchema: SCHEMA, ...(youtube ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}) } };
      let r;
      try { r = await generate(M.flash, req, { signal, noThink: true }); }
      catch (e) { if (!/overloaded/i.test(e.message) || (signal && signal.aborted)) throw e; onLabel && onLabel('Gemini Flash is busy: transcribing with Flash-Lite'); r = await generate(M.lite, req, { signal, noThink: true }); }
      const txt = textOf(r), fin = r && r.candidates && r.candidates[0] && r.candidates[0].finishReason, pj = parseJ(txt);
      let segs = pj && pj.segments, lg = pj && pj.language;
      if (!Array.isArray(segs)) { segs = []; for (const m of txt.matchAll(SEG)) segs.push({ start: m[1], end: m[2], text: parseJ('"' + m[3] + '"') || m[3] }); lg = (/"language"\s*:\s*"([a-zA-Z-]+)"/.exec(txt) || [])[1]; }
      if (lg && !L) L = base(lg);
      const cues = segs.map(s => ({ start: secs(s.start), end: secs(s.end), text: String(s.text || '').replace(/\s+/g, ' ').trim() }))
        .filter(c => c.text && c.start != null && c.start >= from - 0.5 && !noise(c.text))
        .map(c => ({ start: +c.start.toFixed(2), end: +Math.max(c.end ?? c.start + 1, c.start + 0.3).toFixed(2), text: c.text }));
      out.push(...cues); onCues && onCues(cues);
      const last = cues.length ? cues[cues.length - 1].end : null;
      if (total && onProgress) onProgress(Math.min(0.99, (last || from) / total));
      if (fin !== 'MAX_TOKENS' || !last || last <= from + 1 || (total && last >= total - 2)) break;
      from = last;
    }
    return { cues: out, lang: L };
  }

  // a file on this device: upload, transcribe with word timings (else Flash), delete the upload
  G.transcribeFile = async function (blob, name, { lang = '', signal, onStep, onProgress } = {}) {
    onStep && onStep('Uploading to Gemini');
    let f;
    try { f = await G.upload(blob, name, { signal, onProgress }); }
    catch (e) {
      // a browser that isn't shown the upload address: small files go inside the request instead
      if (!/upload address/.test(e.message)) throw e;
      if (blob.size > 14e6) throw new Error('This browser can’t upload large files to Gemini. Try a file under 14 MB.');
      const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = bad; r.readAsDataURL(blob); });
      onStep && onStep('Transcribing with Gemini');
      const r = await segments({ inline: { mime_type: audioMime(blob.type, name), data } }, lang, { signal, onLabel: onStep });
      if (!r.cues.length) throw new Error('Gemini found no speech in this recording.');
      return { ...r, lang: r.lang || lang, engine: 'gemini' };
    }
    try {
      onStep && onStep('Transcribing with Gemini'); onProgress && onProgress(0);
      let r;
      try { r = await transcribeModel(f, lang, signal); }
      catch (e) { if ((signal && signal.aborted) || !(e.noWords || [400, 404].includes(e.status))) throw e; r = await segments(f, lang, { signal, onLabel: onStep }); }
      if (!r.cues.length) throw new Error('Gemini found no speech in this recording.');
      return { ...r, lang: r.lang || lang, engine: 'gemini' };
    } finally { G.remove(f); }
  };
  G._test = { tokensToCues, words, secs };
  g.EchoGemini = G;
})(typeof window !== 'undefined' ? window : globalThis);
