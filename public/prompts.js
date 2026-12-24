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

  // A tapped word. Answer: JSON (see the fields below; index.html reads them).
  P.word = ({ LN, N, word, text, before, after }) => `You are a ${LN} teacher. A learner whose language is ${N} tapped the word "${word}" in this sentence: "${text}"${around(before, after)}
Explain how this word works in THIS sentence. Write explanations in ${N}; quote ${LN} words as they are.
Be very brief: terse notes, not sentences, at most about 10 words each. Use short grammar shorthand as in learner dictionaries, e.g. "auf + Akk", "Perf., 1. Sg.", "Dat. Pl.", "trennb.", "refl." (use the usual short labels for ${LN}).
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
 "idiom": null, or if the word is part of an idiom, fixed expression or set phrase in this sentence: {"phrase": "the expression in its dictionary form", "meaning": "its translation in ${N}"},
 "synonyms": ["up to 4 ${LN} words or phrases with a similar meaning here, never the word itself or its forms"],
 "antonyms": ["up to 3 ${LN} opposites; empty list if none"],
 "examples": [2 or 3 objects {"text": "a short, natural ${LN} sentence using the word", "tr": "its ${N} translation"}; every example must contain this same word or verb (a split verb in any of its forms, never just its stem verb); each shows a different use: other meanings, constructions, cases or prepositions, tenses, or (for a split verb) the joined form in a subordinate clause or the perfect; at most about 8 words each. Only correct sentences a native speaker would really say, with the right cases and agreement: give fewer rather than an odd or doubtful one],
 "prepositions": "its usual prepositions in shorthand, e.g. 'über + Akk (about); auf + Akk (look forward to)'. Empty string if none",
 "explore": ["three short follow-up questions the learner could ask next about this word, in ${N}"]}`;

  // Which of a dictionary's meanings fits the tapped word here. Answer: JSON; "tr" is only asked for when the learner's language isn't English.
  P.pickSense = ({ LN, N, word, text, before, after, base, meaning, senses }) => `In the ${LN} sentence "${text}", a learner tapped "${word}" (dictionary form: ${base}; meaning here, probably: ${meaning}).${around(before, after)}

A dictionary lists these meanings of "${base}":
${senses.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Which one is meant in this sentence? Judge by the sentence itself. Return only JSON: {"sense": the number of the best match, or 0 if none of them fits${N === 'English' ? '' : `, "tr": "that dictionary meaning translated into ${N}, short; empty string if 0"`}}`;

  // A follow-up question about the tapped word.
  P.wordQuestion = ({ LN, N, text, info, history, question }) => `You are a friendly ${LN} teacher helping a learner whose language is ${N}. Sentence: "${text}". ${info}${hist(history)}

The learner asks about this word: "${question}"
Answer in ${N}, clearly and briefly (under 150 words), with short ${LN} examples where useful. Put the ${N} translation right after every ${LN} example, e.g. "- **Wir steuern den Hafen an.** — We are heading for the port." You may use "- " bullets and **bold**; no other markdown.`;

  // The suggestion buttons that are always offered first.
  P.moreWordExamples = 'Give me more example sentences with this word';
  P.moreLineExamples = 'Give me more example sentences like this one';

  (typeof window !== 'undefined' ? window : globalThis).EchoPrompts = P;
})();
