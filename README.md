# Echo listening studio

A listening and shadowing app for language learners. It plays a lesson line by line, with loop, auto-pause, speed and hidden-text modes, and keeps a list of saved words. Google's Gemini transcribes the lessons and provides translations, explanations and word meanings.

Everything runs in the browser. There is no server of its own: the page calls Gemini directly with your API key.

## Use it

Open **<https://vikingkom.github.io/echo-listening-studio/>**, then **Settings → Gemini API key**. Get a key at [aistudio.google.com](https://aistudio.google.com) (Get API key). A key from a project without billing uses the free tier. Echo checks the key with Google, then keeps it in that browser only. Add it once on each device.

On a phone, use **Add to Home Screen** (iPhone: Share › Add to Home Screen; Android: ⋮ › Install app) to get a full-screen app with its own icon.

## What it does

- **Lessons:**
  - **A YouTube link:** the video streams in YouTube's player, and Gemini transcribes it straight from YouTube.
  - **An audio or video file:** the file stays on the device and plays offline. Gemini gets a copy to transcribe, which Echo deletes from Gemini afterwards.
  - **Subtitles (.srt, .vtt) or pasted text:** with or without media. Text with no media is read aloud by the browser's voices.
- **When a lesson is created:** every line is translated into your "Explain in" language. With **Translation** on, the current line shows its translation.
- **Tap a word** for its meaning in that sentence, and save it to **Words** (Copy all pastes into a spreadsheet or flashcard app).
- **Study panel:** Translate, Explain (grammar, idioms), Edit line, a speech-scoring drill (where the browser has speech recognition, such as Chrome or Safari) and a writing drill. On a phone it opens with **Study**.
- **Settings:**
  - **Model:** Gemini Flash-Lite (fast, the default) or Flash (more careful, slower). Transcription uses Gemini's transcription model, or Flash when that isn't available.

## Offline

Once the app has been opened, it opens again without the internet. Lessons made from your own files play offline, with their transcripts and translations. YouTube lessons and anything that asks Gemini need the internet; Echo says so instead of failing quietly.

Lessons, saved words and the key are stored in this browser (localStorage and IndexedDB). They don't sync between devices.

## Limits

- **Transcriptions run in the page:** keep it open until a transcription finishes. One cut short by closing the page shows "Tap Transcribe to start again".
- **Lines arrive at the end:** a file's lines appear all together when Gemini finishes. YouTube lessons show lines as they come.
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
- `public/gemini.js`: the Gemini calls (streamed answers, file upload, transcription, YouTube).
- `public/sw.js`: the service worker that keeps the app available offline.
- `public/manifest.webmanifest` and the icons: for installing it on a phone.
- `serve.js`: a small file server for trying it locally.
