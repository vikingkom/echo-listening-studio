# Echo listening studio

A listening and shadowing app for language learners. It plays a lesson line by line, with loop, auto-pause, speed and hidden-text modes, and keeps a list of saved words. Google's Gemini provides translations, explanations and word meanings, and transcribes the lessons; models on Groq can do any of these jobs instead.

Everything runs in the browser. There is no server of its own: the page calls Gemini (and Groq, if you use it) directly with your API keys.

## Use it

Open **<https://vikingkom.github.io/echo-listening-studio/>**, then **Settings → Gemini API key**. Get a key at [aistudio.google.com](https://aistudio.google.com) (Get API key). A key from a project without billing uses the free tier. Echo checks the key with Google, then keeps it in that browser only. Add it once on each device.

**Groq (optional):** to transcribe with Whisper on Groq, or use its text models, add a key from [console.groq.com](https://console.groq.com) in Settings. Adding a key doesn't change which models are used: choose Groq's under **AI models**. Without a Gemini key, Groq does every job.

On a phone, use **Add to Home Screen** (iPhone: Share › Add to Home Screen; Android: ⋮ › Install app) to get a full-screen app with its own icon.

On Android, once Echo is installed, it appears in the **Share** menu of other apps: share an audio or video file to Echo and it opens New lesson with that file. (iPhone does not let web apps receive shared files; pick the file in New lesson instead.)

**Lessons** (top left) opens your catalog: each lesson shows a picture (a frame from the video, or a coloured tile for audio), its length, how far you have got, and the date you added it. Tap a lesson to open it, or the bin to delete it.

**Bookmarks:** tap the bookmark button in the control bar (or press B) to bookmark the line you are on; bookmarked lines get a marker in the transcript. The bookmark button at the top lists every bookmark across your lessons: tap one to jump back to that line.

**Headphone and lock-screen buttons:** while a lesson plays, the lock-screen player, Bluetooth remotes and headphone buttons control Echo. In Settings you choose what Next track and Previous track do, each with its own N: go back N lines and replay (Next track default, N = 2), hear the translation of the last N lines and then replay them (Previous track default, N = 2), go back N seconds, bookmark the current line, or next / previous line.

**Screen off:** lessons with an audio or video file keep playing when the screen goes off or you switch apps; for a video, the sound carries on without the picture. Loop line, Auto-pause and line tracking keep working. (The sample lesson is read by the browser voice, which phones may stop.)

## What it does

- **Lessons:** add an audio or video file. It stays on the device and plays offline. Gemini gets a copy to transcribe, which Echo deletes from Gemini afterwards; with Groq chosen, Groq gets the audio instead.
- **When a lesson is created:** it is transcribed, then every line is translated into your "Explain in" language. Both are kept on the device. With **Translation** on, the current line shows its translation.
- **Tap a word** for its meaning in that sentence, and save it to **Words** (Copy all pastes into a spreadsheet or flashcard app). For German, Echo also looks the word up in the English Wiktionary (through [FreeDictionaryAPI.com](https://freedictionaryapi.com)): it shows the pronunciation, the dictionary meaning that fits the sentence (picked by the AI, in English with a translation into your language) and all the other meanings, and checks the gender, plural and verb forms. Forms missing there are checked in the German Wiktionary. Only the word itself is sent to the dictionaries. Forms neither has are the AI's own. The card depends on the kind of word: a verb shows the cases and prepositions it takes, whether *sich* is Akk or Dat, and its conjugation; a noun its case here and a case table; a preposition why it takes this case; and there are cards for adjectives, adverbs, pronouns, articles, conjunctions and particles. That takes two AI requests per word: a quick one to identify it, then one for that kind of word. Other languages use one general request.
- **Explain panel:** tap a word for its meaning; Translate, Explain (grammar, idioms), Edit line, a speech-scoring drill (where the browser has speech recognition, such as Chrome or Safari) and a writing drill. On a phone it opens with **Explain**, or by tapping a word. Line times and the timeline bar can each be turned on in Settings.
- **Settings:**
  - **AI models:** one choice per job, changeable at any time.
    - Transcription: Gemini Transcribe (the default; Flash when that isn't available), Whisper Turbo on Groq, or Whisper Large on Groq.
    - Translation, word lookup, explanations and questions: Gemini Flash-Lite (fast, the default for translation and word lookup) or Flash (more careful, slower, the default for explanations and questions), or GPT-OSS 120B, GPT-OSS 20B or Qwen 3.8 27B on Groq. Echo also lists any other text models your Groq account has. With only one of the two keys, that service does every job.

## Offline

Once the app has been opened, it opens again without the internet. Lessons play offline, with their transcripts and translations. Creating a lesson and anything that asks Gemini need the internet; Echo says so instead of failing quietly.

Everything is stored in this browser: lessons, saved words and media files in IndexedDB, which can use a large part of the free disk space; settings and the keys in localStorage. Nothing syncs between devices, and clearing the browser's data for the site deletes it. If a change can't be saved, for example because the device is full, Echo says so.

Lessons made before version 18 are moved from localStorage to IndexedDB the first time Echo opens. The old copy is removed only after the new one has been read back and compared.

## Limits

- **Transcriptions run in the page:** keep it open until a transcription finishes. One cut short by closing the page shows "Tap Transcribe to start again".
- **Lines arrive at the end:** with Gemini, a file's lines appear all together when it finishes. With Groq, long files are sent in 10-minute parts and lines appear part by part.
- **Long files with Groq:** Groq's free tier takes files up to 25 MB. Echo cuts longer MP3s directly. Other formats are converted on the device first, which needs a lot of memory and can fail on a phone for long videos.
- **Groq's free plan for text:** 10 requests a minute and 100 a day per model (December 2026), so a long lesson's translation can take a few minutes and use many of them.
- **Free tier:** Gemini's free tier limits requests per minute and per day, so long episodes can hit the limit. Echo shows Gemini's message when that happens.
- **Uploading large files:** if a browser isn't allowed to upload a file to Gemini the usual way, Echo falls back to sending files under 14 MB inside the request.

## Try it on this computer

```powershell
npm start
```

Then open <http://localhost:8765>. `serve.js` only serves the `public/` folder.

## Publish changes

GitHub Pages serves the `gh-pages` branch, which holds the `public/` folder. After committing to `main`:

```powershell
git push origin main; git push origin "$(git subtree split --prefix public main):refs/heads/gh-pages" --force
```

## Files

- `public/index.html`: the app (player, lessons, study panel, Settings).
- `public/store.js`: where lessons and saved words are kept (IndexedDB), and the one-time move from localStorage.
- `public/prompts.js`: every prompt Echo sends to Gemini (transcription, translation, line and word explanations, follow-up questions).
- `public/gemini.js`: the Gemini calls (streamed answers, file upload, transcription).
- `public/dictionary.js`: looks German words up in FreeDictionaryAPI.com and the German Wiktionary (meanings, pronunciation, word forms), and has the tables for articles and pronouns.
- `public/groq.js`: Groq: transcription with Whisper (including cutting long files) and text answers.
- `public/sw.js`: the service worker that keeps the app available offline.
- `public/manifest.webmanifest` and the icons: for installing it on a phone.
- `serve.js`: a small file server for trying it locally.
