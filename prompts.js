// Echo's prompts for Gemini, kept in one place so they are easy to read and tune.
// Each function gets plain values and returns the text sent to Gemini.
// LN = the language being learned (e.g. "German"), N = the learner's language (e.g. "English").
(function () {
  const P = {};
  const hist = h => h && h.length ? '\n\nEarlier in this conversation:\n' + h.map(x => `Q: ${x.q}\nA: ${x.a}`).join('\n') : '';

  // The lines around the one being studied, so that pronouns, ambiguous words and split sentences are understood.
  const around = (before, after) => (before && before.length) || (after && after.length)
    ? `\n\nFor context only (do not explain these lines):\n${before && before.length ? `Before it: "${before.join(' ')}"\n` : ''}${after && after.length ? `After it: "${after.join(' ')}"\n` : ''}` : '';

  // Transcription of an audio or video file (gemini.js). `from` is where to continue, in seconds.
  P.transcribe = ({ video = false, lang = '', from = 0 }) =>
    `Transcribe all speech in this ${video ? 'video' : 'recording'} word for word, in the language it is spoken${lang ? ` (${lang})` : ''}; do not translate or summarize. `
    + 'Return JSON: "language" is the ISO 639-1 code of the spoken language; "segments" lists one sentence each, in order, with "start" and "end" in seconds from the beginning of the media and "text" with normal punctuation. Leave out music, noises and silence.'
    + (from ? ` Start with the first sentence that begins at or after ${from.toFixed(1)} seconds.` : '');

  // One line, translated (the Translate button).
  P.translateLine = ({ LN, N, text }) =>
    `Translate this ${LN} sentence into natural ${N}. Reply with the translation only, no quotes or notes.\n\n${text}`;

  // A batch of lines, translated together for context (when a lesson is created). Answer: JSON array of strings.
  P.translateLines = ({ LN, N, texts }) =>
    `Translate each ${LN} line into natural ${N}, using the surrounding lines for context. Return only a JSON array of exactly ${texts.length} strings in the same order.\n\n${JSON.stringify(texts)}`;

  // "Explain this line". The answer ends with a QUESTIONS: line that Echo turns into suggestion buttons.
  P.explainLine = ({ LN, N, text, who, before, after }) => `You are a friendly ${LN} teacher. A learner whose language is ${N} is studying this line${who ? ` (said by ${who})` : ''}:

"${text}"${around(before, after)}

Work out the clauses, the verb forms and the case of each noun and pronoun before you write, and state only what is certain: leave a point out rather than guess. Name the forms and clause types with their correct grammar terms.
Write in ${N} (quote ${LN} words as they are), under 300 words, in these sections, each starting with a line "## <heading>" (headings in ${N}):
1. Translation: a natural translation.
2. Word by word: a "- " bullet for each important word or phrase of the line, in **bold**: its dictionary form, the form used here (case, tense, person...) and its role, and how it connects to the other words (which word a preposition belongs to and the case it needs, verb parts that belong together, agreement). Show a separable or split verb as one item with both parts and its infinitive, e.g. **steuern … an** (ansteuern).
3. Grammar: the rules this line shows (word order, cases, tenses, constructions), each explained in one or two sentences with how it applies here.
4. Notes: idioms, register, slang or cultural notes. Leave this section out if there is nothing useful.
Use only "## " headings, "- " bullets and **bold**; no other markdown.
At the very end, on its own line, write "QUESTIONS:" followed by three short follow-up questions in ${N} the learner might ask about this line, separated by " | ".`;

  // A follow-up question about the line, after its explanation.
  P.lineQuestion = ({ LN, N, text, explanation, history, question }) => `You are a friendly ${LN} teacher helping a learner whose language is ${N}. Sentence: "${text}".
Your explanation of it so far:
${explanation}${hist(history)}

The learner asks about this sentence: "${question}"
Answer in ${N}, clearly and briefly (under 170 words), with short ${LN} examples where useful. Put the ${N} translation right after every ${LN} example, e.g. "- **Wir steuern den Hafen an.** — We are heading for the port." You may use "- " bullets and **bold**; no other markdown.`;

  const TERSE = LN => `Be very brief: terse notes, not sentences, at most about 10 words each. Use short grammar shorthand as in learner dictionaries, e.g. "auf + Akk", "Perf., 1. Sg.", "Dat. Pl.", "trennb.", "refl." (use the usual short labels for ${LN}).`;
  // the parts every word card has, whatever the kind of word
  const EXTRAS = (LN, N) => ` "idiom": null, or if the word is part of an idiom, fixed expression or set phrase in this sentence: {"phrase": "the expression in its dictionary form", "meaning": "its translation in ${N}"},
 "synonyms": ["up to 4 ${LN} words or phrases with a similar meaning here, never the word itself or its forms"],
 "antonyms": ["up to 3 ${LN} opposites; empty list if none"],
 "examples": [2 or 3 objects {"text": "a short, natural ${LN} sentence using the word", "tr": "its ${N} translation"}; every example must contain this same word or verb (a split verb in any of its forms, never just its stem verb); each shows a different use: other meanings, constructions, cases or prepositions, tenses, or (for a split verb) the joined form in a subordinate clause or the perfect; at most about 8 words each. Only correct sentences a native speaker would really say, with the right cases and agreement: give fewer rather than an odd or doubtful one],`;

  // A tapped word, all in one request: for languages without cards per kind of word. Answer: JSON (see the fields below; index.html reads them).
  P.word = ({ LN, N, word, text, before, after }) => `You are a ${LN} teacher. A learner whose language is ${N} tapped the word "${word}" in this sentence: "${text}"${around(before, after)}
Explain how this word works in THIS sentence. Write explanations in ${N}; quote ${LN} words as they are.
${TERSE(LN)}
Split verbs: if the word belongs to a verb whose parts are separated in this sentence (a separable verb such as "steuern … an" from "ansteuern", or a separated prefix or particle), treat the whole verb as the word, even if the learner tapped only the prefix or only the stem: "lemma" is the full infinitive ("ansteuern") and "parts" shows the parts as they appear here ("steuern … an").
Return only JSON:
{"parts": "for a verb split in this sentence, its parts in sentence order joined with ' … ', e.g. 'steuern … an'; otherwise empty string",
 "pos": "part of speech, abbreviated (e.g. Verb, Nomen, Adj., Adv., Präp.)",
 "form": "the exact form here and why, in shorthand, e.g. 'Akk. Sg., direct object'; for a verb, take person and number from its subject",
 "partners": "words in this sentence that belong with it, in shorthand, e.g. 'mich … über + Akk'. Empty string if none",
 "grammar": "the key rule for this word here, one short note, e.g. 'trennb., prefix at the end of the clause'. Empty string if nothing notable",
 "base": "the bare dictionary headword, one word: a noun in the nominative singular without article, a verb in the infinitive (with its prefix, without 'sich')",
 "lemma": "the dictionary form with its key forms written out in full, never as endings (nouns: with article, and the whole plural word for the meaning used here, e.g. 'der Apfel, die Äpfel'; verbs: the infinitive, then 3rd person present, past and perfect, e.g. 'mitnehmen (nimmt mit, nahm mit, hat mitgenommen)', starting with 'sich' if the verb is reflexive in this sentence)",
 "meaning": "translation of the word (the whole verb, if split) in this context, 1 to 4 words",
${EXTRAS(LN, N)}
 "prepositions": "its usual prepositions in shorthand, e.g. 'über + Akk (about); auf + Akk (look forward to)'. Empty string if none",
 "explore": ["three short follow-up questions the learner could ask next about this word, in ${N}"]}`;

  // German words take two requests. First: which word is this? Answer: JSON.
  P.identify = ({ LN, N, word, text, before, after }) => `A learner of ${LN} tapped the word "${word}" in this sentence: "${text}"${around(before, after)}
Say which dictionary word it is in THIS sentence.
First decide what the tapped word itself is. A tapped noun, pronoun or adverb is always itself, never the verb or expression it is used with: in "Ich nehme am Kurs teil", "Kurs" is the noun "Kurs".
Only if the tapped word is a verb form or a separated prefix: look at the end of its clause for a separated prefix ("sah … aus" is "aussehen", not "sehen"). If the verb's parts are separated here (such as "steuern … an" from "ansteuern"), the word is the whole verb, even if the learner tapped only the prefix or only the stem.
Return only JSON:
{"role": "its job in this sentence, a few words. For a noun or pronoun: subject or which object, judged by the case endings, the verb's person and what makes sense, not by word order; for a pronoun also whom or what it means",
 "parts": "for a verb split in this sentence, its parts in sentence order joined with ' … ', e.g. 'steuern … an'; otherwise empty string",
 "type": "one of: verb, noun, preposition, adjective, adverb, pronoun, article, conjunction, particle, number, name, other. A particle is a small word that only colours the tone (doch, mal, ja, halt, eben, denn in a question); 'zu' before an infinitive and 'nicht' are other; words like deshalb and trotzdem are adverbs; mein, dieser, kein before a noun are articles, standing alone they are pronouns; der, die, das, den, dem... that open a relative clause are pronouns. The type it has here: a participle in a verb form is a verb, a verb used as a noun is a noun, a separable prefix belongs to its verb, 'zum' or 'im' is a preposition",
 "base": "the bare dictionary headword, one word: a noun in the nominative singular without article, a verb in the infinitive (with its prefix, without 'sich'), a preposition without the article ('zu' for 'zum')",
 "lemma": "the dictionary form with its key forms written out in full, never as endings (nouns: with article, and the whole plural word for the meaning used here, e.g. 'der Apfel, die Äpfel'; verbs: the infinitive, then 3rd person present, past and perfect, e.g. 'mitnehmen (nimmt mit, nahm mit, hat mitgenommen)', starting with 'sich' if the verb is reflexive in this sentence)",
 "meaning": "translation into ${N} of the word (the whole verb, if split) in this context, 1 to 4 words"}`;

  // Second: what matters for this kind of word. To add a card for another kind, add its fields here and its rows in index.html (CARDS).
  const FIELDS = {
    verb: () => ` "form": "the exact form here, in shorthand, of the tapped verb itself and not of another verb in the sentence, always with person and number (taken from its subject) and the whole tense or mood, also when an auxiliary or modal verb goes with it: e.g. '3. Sg. Präs.', 'Perf., 1. Pl.', 'Imp., 2. Sg.', 'Konj. II, 3. Sg.'",
 "reflexive": "'Akk' or 'Dat' if the verb is used with a reflexive pronoun (mich/mir, dich/dir, sich, uns, euch) in this sentence: the case of that pronoun; otherwise 'no'. It is Dat when there is also an accusative object ('ich wasche mir die Hände', 'ich stelle mir das vor'), else nearly always Akk ('ich wasche mich'). A pronoun that means somebody else is not reflexive",
 "reflexiveNote": "if reflexive: is it always reflexive in this meaning, or what changes without 'sich'; otherwise empty string",
 "pattern": "what the verb needs in this meaning, as in a learner dictionary, with the case of every part: e.g. 'jdm. etw. (Akk) empfehlen', 'auf jdn./etw. (Akk) warten', 'sich (Dat) etw. (Akk) vorstellen'. Name the case after each two-way preposition",
 "partners": "the words of this sentence that fill that pattern, with their case, e.g. 'mir (Dat), den Film (Akk)'. Empty string if none",
 "aux": "'hat' or 'ist': its perfect auxiliary in this meaning",
 "grammar": "the one rule about this verb most worth knowing here (word order, tense, mood, passive...). Empty string if nothing notable",`,
    noun: () => ` "why": "what decides its case here: its role, or the verb or preposition that asks for it, e.g. 'direct object of schenken', 'after mit (always Dat)'. Judge by the verb and the sense, not by word order: the object can come first",
 "case": "the case that follows from that: Nom, Akk, Dat or Gen",
 "number": "Sg or Pl, as used here",
 "compound": "if it is a compound: its parts and what each means, e.g. 'krank + die Versicherung (ill + insurance)'; the last part gives the gender. Otherwise empty string",
 "partners": "verbs or prepositions it usually goes with, in shorthand with the case, e.g. 'Angst vor + Dat, Angst haben'. Empty string if none",
 "grammar": "one thing worth knowing about this noun: used only in the singular or plural, other gender with another meaning, adjectival declension, how the gender can be seen from the ending... Empty string if nothing notable",`,
    preposition: () => ` "takes": "the case or cases it can take: 'Akk', 'Dat', 'Gen', 'Akk or Dat' (two-way)...",
 "case": "the case it takes here: Akk, Dat or Gen",
 "why": "why that case here: always that case, or for a two-way preposition direction (wohin?) or location (wo?), or the verb that fixes it",
 "phrase": "the whole phrase it begins in this sentence, e.g. 'auf der Bank'",
 "contraction": "if it is joined with an article here, both words, e.g. 'zum = zu + dem'; otherwise empty string",
 "belongs": "if a verb, noun or adjective of this sentence asks for this preposition: that expression in its dictionary form with the case, e.g. 'denken an + Akk'; otherwise empty string",
 "contrast": "only for a two-way preposition used freely (not fixed by a verb): a very short phrase with the other case and its translation, e.g. 'auf die Bank (onto the bench)'; otherwise empty string",
 "grammar": "one more thing worth knowing here, e.g. how it differs from a similar preposition. Empty string if nothing notable",`,
    adjective: () => ` "form": "its form here and why it has this ending, e.g. 'Akk. Sg. mask., -en after einen'; or 'no ending: after sein' or 'no ending: describes the verb'",
 "partners": "the noun it describes here, or its other partners. Empty string if none",
 "prepositions": "the case or preposition it asks for, e.g. 'stolz auf + Akk (proud of)', 'jdm. (Dat) ähnlich'. Empty string if none",
 "grammar": "one thing worth knowing: irregular, no comparative in this meaning, easily confused with another word... Empty string if nothing notable",`,
    adverb: () => ` "kind": "what it tells here: time, place, direction, manner, degree, reason, contrast, frequency...",
 "position": "where it stands in this sentence and what that does, e.g. 'first, so the verb comes before the subject'",
 "comparison": "only if it is really compared: comparative and superlative, e.g. 'lieber, am liebsten'; otherwise empty string",
 "contrast": "how it differs from a word learners confuse it with, e.g. 'erst: later than expected; nur: no more than'. Empty string if none",
 "grammar": "one more thing worth knowing here. Empty string if nothing notable",`,
    pronoun: () => ` "kind": "one of: personal, reflexive, relative, demonstrative, possessive, indefinite, interrogative, impersonal",
 "refers": "who or what it stands for here, quoting the words from the sentence or the lines around it; for the impersonal 'es', say that it stands for nothing",
 "case": "its case here: Nom, Akk, Dat or Gen",
 "gender": "m, f, n or pl",
 "why": "what puts it in that case: its role in its own clause, or the verb or preposition that asks for it. For a relative pronoun: gender and number come from the noun it refers to, the case from its own clause",
 "grammar": "one more thing worth knowing here. Empty string if nothing notable",`,
    article: () => ` "kind": "one of: definite, indefinite, negative, possessive, demonstrative, other",
 "noun": "the noun it goes with here, with its article in the nominative singular, e.g. 'der Tisch'",
 "case": "its case here: Nom, Akk, Dat or Gen",
 "gender": "of that noun here: m, f, n or pl",
 "why": "what puts it in that case: the role of the noun, or the verb or preposition that asks for it",
 "grammar": "one more thing worth knowing here, e.g. why this article and not another. Empty string if nothing notable",`,
    conjunction: () => ` "kind": "subordinating or coordinating, or a two-part one such as 'entweder … oder' written out",
 "order": "where the conjugated verb stands after it, shown with this sentence, e.g. 'verb at the end: … müde bin' or 'no change: … aber ich komme'",
 "joins": "what it expresses here: reason, condition, time, contrast, purpose...",
 "contrast": "how it differs from a similar one, e.g. 'denn: same meaning, but the verb stays second'. Empty string if none",
 "grammar": "one more thing worth knowing here (comma, tense...). Empty string if nothing notable",`,
    particle: () => ` "tone": "what it adds here: the speaker's attitude or expectation, in one short note",
 "without": "this sentence without the particle",
 "effect": "how the sentence sounds without it, compared with the original",
 "grammar": "one more thing worth knowing, e.g. the kinds of sentence it is used in, or its other meaning when stressed. Empty string if nothing notable",`,
    other: () => ` "form": "the exact form here and why, in shorthand, e.g. 'Akk. Sg. mask.'",
 "partners": "words in this sentence that belong with it, in shorthand. Empty string if none",
 "grammar": "the key rule for this word here, one short note. Empty string if nothing notable",
 "prepositions": "its usual prepositions in shorthand, e.g. 'stolz auf + Akk (proud of)'. Empty string if none",`
  };
  // senses: the dictionary's meanings, to pick from ("tr" is only asked for when the learner's language isn't English)
  P.kinds = Object.keys(FIELDS);
  P.details = ({ LN, N, word, text, before, after, type, base, lemma, meaning, role, senses }) => `You are a ${LN} teacher. A learner whose language is ${N} tapped "${word}" in this sentence: "${text}"${around(before, after)}
It is the ${type === 'other' ? 'word' : type} "${base}"${lemma && lemma !== base ? `: ${lemma}` : ''}. Meaning here: ${meaning}.${role ? ` Role: ${role}.` : ''}
Explain how it works in THIS sentence. Write explanations in ${N}; quote ${LN} words as they are.
${TERSE(LN)}
${senses.length ? `A dictionary lists these meanings of "${base}":\n${senses.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n` : ''}Return only JSON:
{${senses.length ? `"sense": the number of the dictionary meaning that fits this sentence best, judged by the sentence itself, or 0 if none of them fits,
${N === 'English' ? '' : ` "tr": "that dictionary meaning translated into ${N}, short; empty string if 0",\n`}` : ''}${FIELDS[type]()}
${EXTRAS(LN, N)}
 "explore": ["three short follow-up questions the learner could ask next about this word, in ${N}"]}`;

  // A follow-up question about the tapped word.
  P.wordQuestion = ({ LN, N, text, info, history, question }) => `You are a friendly ${LN} teacher helping a learner whose language is ${N}. Sentence: "${text}". ${info}${hist(history)}

The learner asks about this word: "${question}"
Answer in ${N}, clearly and briefly (under 150 words), with short ${LN} examples where useful. Put the ${N} translation right after every ${LN} example, e.g. "- **Wir steuern den Hafen an.** — We are heading for the port." You may use "- " bullets and **bold**; no other markdown.`;

  // The suggestion buttons that are always offered first.
  P.moreWordExamples = 'Give me more example sentences with this word';
  P.moreLineExamples = 'Give me more example sentences like this one';

  (typeof window !== 'undefined' ? window : globalThis).EchoPrompts = P;
})();
