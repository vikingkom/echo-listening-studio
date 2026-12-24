// A tapped German word in real dictionaries: its meanings and pronunciation, gender and plural of nouns, key forms of verbs.
// First FreeDictionaryAPI.com (the German entries of the English Wiktionary, meanings in English), then, for forms it
// doesn't have or when it can't be reached, the German Wiktionary. Both are free, no key; only the word itself is sent.
// The AI finds the dictionary form and picks the meaning that fits the sentence. When the word isn't found, or it can't
// be told which of several entries is meant (die Bank: Bänke or Banken), the AI's own forms are kept.
(function (g) {
  'use strict';
  const D = {}, MAX = 400;
  const URL_ = w => 'https://de.wiktionary.org/w/api.php?action=parse&prop=wikitext&redirects=1&format=json&formatversion=2&origin=*&page=' + encodeURIComponent(w);
  const FREE = w => 'https://freedictionaryapi.com/api/v1/entries/de/' + encodeURIComponent(w);
  const uniq = a => [...new Set(a)];

  // the noun and verb tables of a page -> [{kind:'noun', art:[], sg, pl:[]} | {kind:'verb', inf, er, past, part, aux:[]}]
  D.parse = function (text, word) {
    const out = [];
    for (const m of String(text || '').matchAll(/\{\{Deutsch (Substantiv|Verb) Übersicht([\s\S]*?)\n\}\}/g)) {
      const f = [];
      for (const line of m[2].split('\n')) { const p = /^\s*\|\s*([^=]+?)\s*=\s*(.*?)\s*$/.exec(line); if (p) f.push([p[1], p[2].replace(/<!--.*?-->|<ref[\s\S]*$/g, '').trim()]); }
      const all = re => uniq(f.filter(([k, v]) => re.test(k) && v && !/^[-—–]$/.test(v)).map(x => x[1])), one = re => all(re)[0] || '';
      if (m[1] === 'Substantiv') {
        const art = all(/^Genus( \d)?$/).map(x => ({ m: 'der', f: 'die', n: 'das' })[x]).filter(Boolean), sg = one(/^Nominativ Singular( 1)?$/), pl = all(/^Nominativ Plural( \d)?\**$/);
        if ((art.length && sg) || pl.length) out.push({ kind: 'noun', art, sg: art.length ? sg : '', pl });
      } else {
        const v = { kind: 'verb', inf: word, er: one(/^Präsens_er, sie, es$/), past: one(/^Präteritum_ich$/), part: one(/^Partizip II$/), aux: all(/^Hilfsverb\**$/).map(x => ({ haben: 'hat', sein: 'ist' })[x]).filter(Boolean) };
        if (v.er && v.past && v.part && v.aux.length) out.push(v);
      }
    }
    return out;
  };

  // "plural of Haus", "inflection of ...": points to another entry, not a meaning
  const POINTER = /\b(inflection|singular|plural|preterite|participle|imperative|subjunctive|infinitive|genitive|dative|accusative|nominative|comparative|superlative|degree|spelling|form) of\b/i;
  // FreeDictionaryAPI's answer -> the same tables as D.parse (kind 'other' for the rest), each with pos, ipa and senses
  D.parseFree = function (j, word) {
    const out = [];
    for (const x of (j && j.entries) || []) {
      const flat = (s, up) => { const d = [up, String(s.definition || '').trim()].filter(Boolean).join(' › '); return s.subsenses && s.subsenses.length ? s.subsenses.flatMap(q => flat(q, d)) : [{ d, tags: s.tags || [] }]; };
      const senses = (x.senses || []).flatMap(s => flat(s, '')).filter(s => s.d && !POINTER.test(s.d));
      if (!senses.length) continue;
      const tags = uniq(senses.flatMap(s => s.tags)), forms = (x.forms || []).map(f => [f.word, (f.tags || []).slice().sort().join()]);
      const all = t => uniq(forms.filter(f => f[1] === t && f[0] && !/^[-—–]$/.test(f[0])).map(f => f[0]));
      const pr = (x.pronunciations || []).filter(p => p.type === 'ipa' && p.text), ipa = (pr.find(p => !(p.tags || []).length || p.tags.includes('standard')) || pr[0] || {}).text || '';
      const e = { kind: 'other', pos: x.partOfSpeech || '', ipa, senses: senses.map(s => s.d) };
      if (e.pos === 'noun' && !tags.includes('adjectival')) { // der Angestellte / ein Angestellter: left to the AI
        const only = tags.includes('plural only'), art = only ? [] : [['masculine', 'der'], ['feminine', 'die'], ['neuter', 'das']].filter(a => tags.includes(a[0])).map(a => a[1]);
        let pl = all('plural'); if (!pl.length) pl = all('definite,nominative,plural'); if (!pl.length && only) pl = [word];
        Object.assign(e, { kind: 'noun', art, sg: art.length ? word : '', pl });
        // {Nom: [singular, plural], ...}
        const cell = (c, n) => uniq(forms.filter(f => { const t = f[1].split(','); return t.includes(c) && t.includes(n) && t.every(z => [c, n, 'definite'].includes(z)); }).map(f => f[0])).join(' / ');
        const t = Object.fromEntries([['Nom', 'nominative'], ['Akk', 'accusative'], ['Dat', 'dative'], ['Gen', 'genitive']].map(([k, c]) => [k, [cell(c, 'singular'), cell(c, 'plural')]]));
        if (Object.values(t).flat().some(Boolean)) e.cases = t;
      } else if (e.pos === 'verb') {
        const v = { er: all('present,singular,third-person')[0], past: all('past')[0], part: all('participle,past')[0], aux: all('auxiliary').map(a => ({ haben: 'hat', sein: 'ist' })[a]).filter(Boolean) };
        Object.assign(e, { kind: 'verb', inf: word, ...v, bare: !(v.er && v.past && v.part && v.aux.length) });
        const f = (...t) => all(t.sort().join()).slice(0, 2).join(' / '), six = (...t) => ['singular', 'plural'].flatMap(n => ['first-person', 'second-person', 'third-person'].map(p => f(p, n, ...t)));
        const t = { pres: six('indicative', 'present'), past: six('indicative', 'preterite'), k2: f('first-person', 'singular', 'subjunctive', 'subjunctive-ii'), imp: [f('imperative', 'second-person', 'singular'), f('imperative', 'second-person', 'plural')] };
        if (!t.k2) t.k2 = 'würde ' + word; // regular verbs: the short form is the past tense, and rare
        if (t.pres.some(Boolean)) e.conj = t;
      } else if (/^ad(jective|verb)$/.test(e.pos)) {
        const c = all('comparative').slice(0, 2).join(' / '), p = all('superlative').slice(0, 2).join(' / ');
        if (c && p) e.comp = [c, p];
      }
      out.push(e);
    }
    return out;
  };

  const has = (text, form) => (' ' + text.toLowerCase().replace(/[^\p{L}]+/gu, ' ') + ' ').includes(' ' + form.toLowerCase() + ' ');
  // the entry that is meant; null when there is none or it isn't clear
  const choose = function (entries, { lemma = '', pos = '', parts = '' } = {}) {
    const verb = /verb/i.test(pos) && !/adverb/i.test(pos), noun = /nomen|noun|subst/i.test(pos);
    let es = entries.filter(e => e.kind === (verb ? 'verb' : noun ? 'noun' : '') && !e.bare);
    // same spelling, separable or not (umfahren): the sentence shows it when the verb is split
    if (verb && /…|\.\.\./.test(parts)) es = es.filter(e => / /.test(e.er));
    if (es.length > 1) {
      const score = e => e.kind === 'noun' ? e.pl.filter(p => has(lemma, p)).length * 2 + e.art.filter(a => has(lemma, a)).length : [e.er, e.past, e.part].filter(x => has(lemma, x)).length;
      const r = es.map(e => [score(e), e]).sort((a, b) => b[0] - a[0]);
      if (!r[0][0] || r[0][0] === r[1][0]) return null;
      es = [r[0][1]];
    }
    return es[0] || null;
  };
  // one entry's forms as text, '' when it has none. The lemma tells which "sich" and which of hat/ist to write
  D.write = function (e, lemma = '') {
    if (e.bare || (e.kind !== 'noun' && e.kind !== 'verb')) return '';
    if (e.kind === 'noun') return [e.sg && e.art.join('/') + ' ' + e.sg, e.pl.length ? 'die ' + e.pl.join(' / ') : ''].filter(Boolean).join(', ');
    const refl = /(^|\s)sich(\s*\((Dat|Akk)\.?\))?(?=\s)/i.exec(lemma), said = e.aux.filter(a => has(lemma, a));
    const aux = refl && e.aux.includes('hat') ? ['hat'] : said.length === 1 ? said : e.aux; // umziehen: ist (move house) or hat (change clothes)
    return `${refl ? refl[0].trim() + ' ' : ''}${e.inf} (${e.er}, ${e.past}, ${aux.join('/')} ${e.part})`;
  };

  // answers are kept on this device, per source; what is still being used stays when storage is full
  const mem = {};
  const load = k => { if (!mem[k]) { try { mem[k] = JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { mem[k] = {}; } } return mem[k]; };
  function keep(k, w, entries) {
    const c = load(k), ks = Object.keys(c); if (ks.length >= MAX) ks.slice(0, 50).forEach(x => delete c[x]);
    c[w] = entries; try { localStorage.setItem(k, JSON.stringify(c)); } catch (e) { } // full storage: kept until the page closes
  }
  // a word's entries in one dictionary; null when it can't be reached (asked again next time)
  async function ask(k, w, url, read) {
    if (Object.hasOwn(load(k), w)) return load(k)[w];
    try {
      const r = await fetch(url(w), { signal: AbortSignal.timeout(6000) }); if (!r.ok) return null;
      const es = read(await r.json()); if (es) keep(k, w, es);
      return es;
    } catch (e) { return null; }
  }
  const free = w => ask('echo.dict.words', w, FREE, j => Array.isArray(j.entries) ? D.parseFree(j, w) : null);
  const wikt = w => ask('echo.dict', w, URL_, j => j.error && j.error.code !== 'missingtitle' ? null : j.parse ? D.parse(j.parse.wikitext, w) : []);

  const KINDS = [[/adverb|\badv/i, /^ad(verb|jective)$/], [/verb/i, /^verb$/], [/pronom|pronoun|\bpron/i, /^(pronoun|determiner|article)$/], [/\barticle/i, /^(article|determiner|pronoun)$/], [/nomen|noun|subst/i, /^noun$/], [/adj/i, /^adjective$/], [/pr[äe]p/i, /^(preposition|contraction)$/], [/[kc]onj/i, /^conjunction$/]];
  // r: the AI's answer for a tapped word -> null when no dictionary has it, or (never throws)
  // {word, lemma: the checked forms or '', e: the entry meant or null, ipa, senses: [{d: meaning, e: its entry}],
  //  typed: false when it has the word, but not as the part of speech the AI said, from: 'en' | 'de' (which Wiktionary)}
  D.look = async function (lang, r) {
    const w = String((r && r.base) || '').trim().replace(/^(der|die|das|sich)\s+/i, '');
    if (!/^de\b/i.test(lang || '') || !/^\p{L}[\p{L}-]*$/u.test(w)) return null;
    const ai = { lemma: String(r.lemma || ''), pos: String(r.pos || ''), parts: String(r.parts || '') };
    let es = await free(w) || [];
    const kind = (KINDS.find(k => k[0].test(ai.pos)) || [])[1], same = es.filter(e => kind && kind.test(e.pos)), words = es.filter(e => e.pos !== 'name');
    es = same.length ? same : words.length ? words : es;
    const typed = !es.length || !kind || !!same.length, e = choose(es, ai) || (es.length === 1 ? es[0] : null);
    let lemma = e ? D.write(e, ai.lemma) : '', from = 'en';
    if (!lemma && (!es.length || /^(verb|noun)$/.test(es[0].pos))) { const g = choose(await wikt(w) || [], ai); lemma = g ? D.write(g, ai.lemma) : ''; if (lemma && !es.length) from = 'de'; }
    if (!lemma && !es.length) return null;
    return { word: w, lemma, e, typed, ipa: (e || es[0] || {}).ipa || '', senses: es.flatMap(e => e.senses.map(d => ({ d, e }))), from };
  };

  // The AI sometimes takes "rief ... an" for rufen. When the tapped verb's clause ends in a separable prefix and the
  // dictionary has the two together, it is that verb. r: the AI's answer -> the same, corrected if needed (never throws)
  const PREFIX = /^(ab|an|auf|aus|bei|dar|ein|empor|entgegen|fest|fort|heim|her|heran|heraus|herein|herum|herunter|hervor|hin|hinaus|hinein|hinzu|los|mit|nach|nieder|teil|um|vor|voraus|vorbei|weg|weiter|wieder|zu|zurück|zusammen)$/;
  D.join = async function (word, text, r) {
    const base = String((r && r.base) || '').trim().replace(/^sich\s+/i, '');
    if (!r || r.type !== 'verb' || /…|\.\.\./.test(r.parts || '') || !/^\p{Ll}+n$/u.test(base)) return r;
    const clause = (new RegExp('(?<!\\p{L})' + String(word).replace(/[^\p{L}]/gu, '.') + '(?!\\p{L})([^.,;:!?…]*)', 'u').exec(text) || [])[1], last = ((clause || '').match(/\p{L}+/gu) || []).pop();
    if (!last || !PREFIX.test(last) || base.startsWith(last)) return r;
    const e = (await free(last + base) || []).find(x => x.kind === 'verb' && !x.bare);
    return e ? { ...r, base: last + base, parts: word + ' … ' + last, lemma: D.write(e, r.lemma) } : r;
  };

  // Articles and pronouns are few and fixed, so their tables are written here.
  // -> {cols, rows: [[case, form, ...]]} for a base form and its kind, or null
  const CASES = ['Nom', 'Akk', 'Dat', 'Gen'], GEN = ['m', 'f', 'n', 'pl'];
  const table = (cols, lines) => ({ cols, rows: lines.map((l, i) => [CASES[i], ...l.split(' ')]) });
  const ENDS = { der: ['er e es e', 'en e es e', 'em er em en', 'es er es er'], ein: ['- e - e', 'en e - e', 'em er em en', 'es er es er'] };
  const PERSON = [['ich', 'mich', 'mir'], ['du', 'dich', 'dir'], ['er', 'ihn', 'ihm'], ['sie', 'sie', 'ihr'], ['es', 'es', 'ihm'], ['wir', 'uns', 'uns'], ['ihr', 'euch', 'euch'], ['sie / Sie', 'sie / Sie', 'ihnen / Ihnen']];
  const REFL = [['ich', 'mich', 'mir'], ['du', 'dich', 'dir'], ['er / sie / es', 'sich', 'sich'], ['wir', 'uns', 'uns'], ['ihr', 'euch', 'euch'], ['sie / Sie', 'sich', 'sich']];
  D.table = function (type, kind, base) {
    const b = String(base || '').toLowerCase(), k = String(kind || '').toLowerCase();
    if (type === 'pronoun' && k === 'personal') return { cols: CASES.slice(0, 3), rows: PERSON };
    if (type === 'pronoun' && k === 'reflexive') return { cols: ['', 'Akk', 'Dat'], rows: REFL };
    if (/^(der|die|das)$/.test(b)) return type === 'article' ? table(GEN, ['der die das die', 'den die das die', 'dem der dem den', 'des der des der']) : /relative|demonstrative/.test(k) ? table(GEN, ['der die das die', 'den die das die', 'dem der dem denen', 'dessen deren dessen deren']) : null;
    const m = /^(dies|jed|jen|welch|manch)(er|e|es)?$/.exec(b), p = /^(ein|kein|mein|dein|sein|ihr|unser|euer)$/.exec(b);
    if (!m && !(p && type === 'article')) return null;
    const stem = m ? m[1] : b, one = /^(jed|ein)$/.test(stem), t = table(GEN, ENDS[m ? 'der' : 'ein']);
    t.rows = t.rows.map(r => r.map((x, i) => !i ? x : one && i === 4 ? '–' : x === '-' ? stem : (stem === 'euer' ? 'eur' : stem) + x));
    return t;
  };
  g.EchoDict = D;
})(typeof window !== 'undefined' ? window : globalThis);
