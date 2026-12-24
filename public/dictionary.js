// Word forms from a dictionary instead of the AI's memory: gender and plural of nouns, key forms of verbs.
// German only for now, from the German Wiktionary (free, no key; only the word itself is sent).
// The AI still finds the dictionary form and the meaning. When the word isn't found, or it can't be told
// which of several entries is meant (die Bank: Bänke or Banken), the AI's own forms are kept.
(function (g) {
  'use strict';
  const D = {}, KEY = 'echo.dict', MAX = 400;
  const URL_ = w => 'https://de.wiktionary.org/w/api.php?action=parse&prop=wikitext&redirects=1&format=json&formatversion=2&origin=*&page=' + encodeURIComponent(w);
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

  const has = (text, form) => (' ' + text.toLowerCase().replace(/[^\p{L}]+/gu, ' ') + ' ').includes(' ' + form.toLowerCase() + ' ');
  // the entry that is meant, written out; '' when there is none or it isn't clear
  D.pick = function (entries, { lemma = '', pos = '', parts = '' } = {}) {
    const verb = /verb/i.test(pos) && !/adverb/i.test(pos), noun = /nomen|noun|subst/i.test(pos);
    let es = entries.filter(e => e.kind === (verb ? 'verb' : noun ? 'noun' : ''));
    // same spelling, separable or not (umfahren): the sentence shows it when the verb is split
    if (verb && /…|\.\.\./.test(parts)) es = es.filter(e => / /.test(e.er));
    if (es.length > 1) {
      const score = e => e.kind === 'noun' ? e.pl.filter(p => has(lemma, p)).length * 2 + e.art.filter(a => has(lemma, a)).length : [e.er, e.past, e.part].filter(x => has(lemma, x)).length;
      const r = es.map(e => [score(e), e]).sort((a, b) => b[0] - a[0]);
      if (!r[0][0] || r[0][0] === r[1][0]) return '';
      es = [r[0][1]];
    }
    const e = es[0]; if (!e) return '';
    if (e.kind === 'noun') return [e.sg && e.art.join('/') + ' ' + e.sg, e.pl.length ? 'die ' + e.pl.join(' / ') : ''].filter(Boolean).join(', ');
    const refl = /(^|\s)sich(\s*\((Dat|Akk)\.?\))?(?=\s)/i.exec(lemma), said = e.aux.filter(a => has(lemma, a));
    const aux = refl && e.aux.includes('hat') ? ['hat'] : said.length === 1 ? said : e.aux; // umziehen: ist (move house) or hat (change clothes)
    return `${refl ? refl[0].trim() + ' ' : ''}${e.inf} (${e.er}, ${e.past}, ${aux.join('/')} ${e.part})`;
  };

  let mem = null;
  const load = () => { if (!mem) { try { mem = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { mem = {}; } } return mem; };
  function keep(w, entries) {
    const c = load(), ks = Object.keys(c); if (ks.length >= MAX) ks.slice(0, 50).forEach(k => delete c[k]);
    c[w] = entries; try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) { } // full storage: kept until the page closes
  }
  // r: the AI's answer for a tapped word -> the lemma with checked forms, or '' (never throws)
  D.lemma = async function (lang, r) {
    const w = String((r && r.base) || '').trim().replace(/^(der|die|das|sich)\s+/i, '');
    if (!/^de\b/i.test(lang || '') || !/^\p{L}[\p{L}-]*$/u.test(w)) return '';
    try {
      let es = Object.hasOwn(load(), w) ? load()[w] : null;
      if (!es) {
        const j = await (await fetch(URL_(w), { signal: AbortSignal.timeout(6000) })).json();
        if (j.error && j.error.code !== 'missingtitle') return '';
        es = j.parse ? D.parse(j.parse.wikitext, w) : []; keep(w, es);
      }
      return D.pick(es, { lemma: String(r.lemma || ''), pos: String(r.pos || ''), parts: String(r.parts || '') });
    } catch (e) { return ''; }
  };
  g.EchoDict = D;
})(typeof window !== 'undefined' ? window : globalThis);
