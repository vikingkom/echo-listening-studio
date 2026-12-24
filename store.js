// Where Echo keeps lessons (transcripts, translations, positions) and saved words: IndexedDB, in this browser only.
// One record per lesson and per word, so a change writes only what changed. Small things (settings, which lesson is
// open) stay in localStorage, and the media files are in their own database (see index.html).
//   const S = await EchoStore.open();   -> { lessons, vocab, cur, set, demoGone }
//   EchoStore.word(S, word)            -> stores a saved word again after a change
//   EchoStore.save(S, lesson, ...)      -> saves settings, words, new and deleted lessons, the open lesson and those named
// A lesson that is changed while another one is open has to be named, or the change isn't saved.
(function (g) {
  'use strict';
  const DB = 'echo-data', OLD = 'echo.v1', SMALL = 'echo.settings', PENDING = 'echo.pending';
  const parse = t => { try { return JSON.parse(t); } catch (e) { return null; } };
  const read = k => { try { return parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const drop = k => { try { localStorage.removeItem(k); } catch (e) {} };
  const E = { onError: null };

  let conn = null, local = false; // local: IndexedDB can't be used, everything is in localStorage as before
  let S = null, small = '', lastCur = null;
  const saved = new Map(), words = new Set(), touched = new Set(); // lesson id -> fingerprint of what's stored; stored word ids; lessons to check
  let busy = null, again = false, retry = 0, toldAt = 0;

  // ---- IndexedDB ----
  function connect() {
    if (conn) return Promise.resolve(conn);
    return new Promise((ok, bad) => {
      const to = setTimeout(() => bad(new Error('IndexedDB didn’t open.')), 8000);
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('lessons', { keyPath: 'id' }); d.createObjectStore('words', { keyPath: 'id' }); d.createObjectStore('meta'); };
      r.onerror = () => { clearTimeout(to); bad(r.error); };
      r.onsuccess = () => { clearTimeout(to); conn = r.result; conn.onclose = () => { conn = null; }; conn.onversionchange = () => { conn.close(); conn = null; }; ok(conn); };
    });
  }
  // runs fn in one transaction: all of it is stored, or none
  function write(d, fn) {
    return new Promise((ok, bad) => {
      const t = d.transaction(['lessons', 'words', 'meta'], 'readwrite');
      t.oncomplete = () => ok(); t.onabort = () => bad(t.error || new Error('The save was stopped.'));
      try { fn(n => t.objectStore(n)); } catch (e) { try { t.abort(); } catch (x) {} return bad(e); }
      if (t.commit) t.commit(); // don't wait for the page: it may be closing
    });
  }
  const get = (d, store, key) => new Promise((ok, bad) => { const o = d.transaction(store).objectStore(store), r = key === undefined ? o.getAll() : o.get(key); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });

  // a short fingerprint of a lesson, to see whether it changed (cyrb53)
  function print(l) {
    const s = JSON.stringify(l); let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return s.length + ':' + (b >>> 0) + ':' + (a >>> 0);
  }
  const wordId = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const smallOf = s => ({ db: true, cur: s.cur, set: s.set, demoGone: s.demoGone });

  // ---- moving from localStorage, once ----
  async function move(d, old) {
    const vocab = Array.isArray(old.vocab) ? old.vocab : [], seen = new Set();
    for (const w of vocab) { if (!w.id || seen.has(w.id)) w.id = wordId(); seen.add(w.id); }
    await write(d, at => {
      at('lessons').clear(); at('words').clear(); // left over from a move that didn't finish
      for (const l of old.lessons) at('lessons').put(l);
      for (const w of vocab) at('words').put(w);
    });
    // read everything back and compare before the old copy goes
    const same = (have, want) => { const m = new Map(have.map(x => [x.id, JSON.stringify(x)])); return have.length === want.length && want.every(x => m.get(x.id) === JSON.stringify(x)); };
    if (!same(await get(d, 'lessons'), old.lessons) || !same(await get(d, 'words'), vocab)) throw new Error('The copy didn’t match.');
    await write(d, at => at('meta').put({ at: Date.now(), small: smallOf(old) }, 'moved'));
    drop(OLD);
  }

  E.open = async function () {
    const old = read(OLD), hasOld = !!old && Array.isArray(old.lessons); let sm = read(SMALL), d, moved;
    const asBefore = warn => { local = true; S = hasOld ? old : { lessons: [], cur: null, vocab: [], set: {} }; if (!Array.isArray(S.vocab)) S.vocab = []; return Object.assign(S, warn ? { warn } : {}); };
    try { d = await connect(); moved = await get(d, 'meta', 'moved'); }
    catch (e) {
      // lessons were moved already but can't be read now: never go on with an empty library
      if (sm && sm.db) throw e;
      return asBefore();
    }
    if (!moved) {
      try { await move(d, hasOld ? old : { lessons: [], cur: null, vocab: [], set: {} }); }
      catch (e) { return asBefore('Echo couldn’t move your lessons to the larger storage. They’re safe where they were, and Echo will try again next time.'); }
      moved = await get(d, 'meta', 'moved');
    } else if (hasOld) {
      // an older Echo still open in another tab wrote its copy again: take only what was made there since
      const ids = new Set((await get(d, 'lessons')).map(l => l.id)), ws = new Set((await get(d, 'words')).map(w => w.id));
      await write(d, at => {
        for (const l of old.lessons) if (l.added > moved.at && !ids.has(l.id)) at('lessons').put(l);
        for (const w of old.vocab || []) if (w.id && w.added > moved.at && !ws.has(w.id)) at('words').put(w);
      });
      drop(OLD);
    }
    // changes made just before the page was closed
    const p = read(PENDING);
    if (p) {
      await write(d, at => { for (const l of p.lessons) at('lessons').put(l); for (const id of p.gone) at('lessons').delete(id); for (const w of p.words) at('words').put(w); for (const id of p.wordsGone) at('words').delete(id); });
      drop(PENDING);
    }
    const lessons = await get(d, 'lessons'), vocab = await get(d, 'words');
    vocab.sort((a, b) => (a.added || 0) - (b.added || 0));
    for (const l of lessons) saved.set(l.id, print(l));
    for (const w of vocab) words.add(w.id);
    sm = sm || moved.small || {};
    S = { lessons, vocab, cur: sm.cur ?? null, set: sm.set || {}, demoGone: sm.demoGone };
    return S;
  };

  // ---- saving ----
  function told(e) {
    if (Date.now() - toldAt < 60000 || !E.onError) return; toldAt = Date.now();
    E.onError(e && e.name === 'QuotaExceededError' ? 'There’s no storage space left, so your latest changes aren’t saved. Delete a lesson or free up space on this device.'
      : 'Echo couldn’t save your latest changes. Keep this page open: it will try again.');
  }
  // what differs from what's stored
  function changes() {
    const now = new Map(S.lessons.map(l => [l.id, l])), ws = new Set(S.vocab.map(w => w.id)), lessons = [], prints = [];
    for (const l of S.lessons) if (!saved.has(l.id) || touched.has(l)) { const f = print(l); if (saved.get(l.id) !== f) { lessons.push(l); prints.push([l.id, f]); } }
    return { lessons, prints, gone: [...saved.keys()].filter(id => !now.has(id)), words: S.vocab.filter(w => !words.has(w.id)), wordsGone: [...words].filter(id => !ws.has(id)) };
  }
  const none = c => !c.lessons.length && !c.gone.length && !c.words.length && !c.wordsGone.length;
  function store(d) { // finds the changes and hands them to the browser at once, without waiting for anything
    const c = changes(), was = [...touched]; touched.clear();
    if (none(c)) return Promise.resolve();
    return write(d, at => {
      for (const l of c.lessons) at('lessons').put(l);
      for (const id of c.gone) at('lessons').delete(id);
      for (const w of c.words) at('words').put(w);
      for (const id of c.wordsGone) at('words').delete(id);
    }).then(() => {
      for (const [id, f] of c.prints) saved.set(id, f); for (const id of c.gone) saved.delete(id);
      for (const w of c.words) words.add(w.id); for (const id of c.wordsGone) words.delete(id);
    }, e => { was.forEach(l => touched.add(l)); throw e; });
  }
  function flush() {
    if (busy) { again = true; return busy; }
    clearTimeout(retry);
    const go = conn ? store(conn) : connect().then(store);
    busy = go.catch(e => { // phones can drop the connection in the background: once more with a new one
      if (e && e.name === 'QuotaExceededError') throw e;
      try { conn && conn.close(); } catch (x) {} conn = null; return connect().then(store);
    }).then(() => { busy = null; if (again) { again = false; return flush(); } drop(PENDING); },
      e => { busy = null; again = false; told(e); retry = setTimeout(flush, 15000); });
    return busy;
  }
  let queued = false;
  E.save = function (s, ...ls) {
    S = s;
    if (local) { try { localStorage.setItem(OLD, JSON.stringify({ ...S, warn: undefined })); } catch (e) { told(e); } return; }
    const t = JSON.stringify(smallOf(S));
    if (t !== small) { try { localStorage.setItem(SMALL, t); small = t; } catch (e) { told(e); } }
    for (const l of [...ls, ...S.lessons.filter(l => l.id === S.cur || l.id === lastCur)]) touched.add(l);
    lastCur = S.cur;
    if (!queued) { queued = true; queueMicrotask(() => { queued = false; flush(); }); }
  };
  // a word that was already saved has changed: store it again
  E.word = async function (s, w) { await E.idle(); words.delete(w.id); E.save(s); };
  // The page may be closed before IndexedDB has finished: what isn't stored yet is also written to localStorage,
  // which is immediate, and put in its place the next time Echo opens.
  function leaving() {
    if (!S || local) return;
    if (busy) S.lessons.forEach(l => touched.add(l)); // a save under way may not finish
    const c = changes();
    if (!none(c)) { try { localStorage.setItem(PENDING, JSON.stringify({ lessons: c.lessons, gone: c.gone, words: c.words, wordsGone: c.wordsGone })); } catch (e) {} }
    flush();
  }
  addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', () => { if (document.hidden) leaving(); });
  E.idle = () => busy || Promise.resolve();
  g.EchoStore = E;
})(window);
