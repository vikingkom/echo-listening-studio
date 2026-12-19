# Echo listening studio

A listening and shadowing app for language learners. It plays a lesson line by line, with loop, auto-pause, speed and hidden-text modes, and keeps a list of saved words. Google's Gemini transcribes the lessons and provides translations, explanations and word meanings.

Everything runs in the browser. There is no server of its own: the page calls Gemini directly with your API key.

## Use it

Open **<https://vikingkom.github.io/echo-listening-studio/>**, then **Settings → Gemini API key**. Get a key at [aistudio.google.com](https://aistudio.google.com) (Get API key). A key from a project without billing uses the free tier. Echo checks the key with Google, then keeps it in that browser only. Add it once on each device.

On a phone, use **Add to Home Screen** (iPhone: Share › Add to Home Screen; Android: ⋮ › Install app) to get a full-screen app with its own icon.

## What it does

- **Lessons:**
  - **A YouTube link**, played one of three ways:
    - **Stream:** in YouTube's player, needs the internet.
    - **Download the video**, or **download the audio only:** the file is saved on the device and plays offline. This needs the download helper (below).

    Gemini transcribes the lesson: from the saved audio file when there is one (faster and more exact), otherwise straight from YouTube. A lesson can switch later with Download audio, Download video or Stream instead.
  - **An audio or video file:** the file stays on the device and plays offline. Gemini gets a copy to transcribe, which Echo deletes from Gemini afterwards.
  - **Subtitles (.srt, .vtt) or pasted text:** with or without media. Text with no media is read aloud by the browser's voices.
- **When a lesson is created:** every line is translated into your "Explain in" language. With **Translation** on, the current line shows its translation.
- **Tap a word** for its meaning in that sentence, and save it to **Words** (Copy all pastes into a spreadsheet or flashcard app).
- **Study panel:** Translate, Explain (grammar, idioms), Edit line, a speech-scoring drill (where the browser has speech recognition, such as Chrome or Safari) and a writing drill. On a phone it opens with **Study**.
- **Settings:**
  - **Model:** Gemini Flash-Lite (fast, the default) or Flash (more careful, slower). Transcription uses Gemini's transcription model, or Flash when that isn't available.

## Offline

Once the app has been opened, it opens again without the internet. Lessons made from your own files, and downloaded YouTube lessons, play offline, with their transcripts and translations. Streamed YouTube lessons and anything that asks Gemini need the internet; Echo says so instead of failing quietly.

Lessons, saved words and the key are stored in this browser (localStorage and IndexedDB). They don't sync between devices.

## The download helper

A web page can't download from YouTube by itself, so downloads go through a small helper in `helper/`, which runs yt-dlp and FFmpeg. Echo asks it for the file, then saves the file on the device. The helper keeps nothing: each file is deleted once Echo has fetched it, or after an hour.

- **What it returns:** audio as M4A, and video up to 720p as H.264 MP4, both of which play on phones.
- **Token:** every request needs `ECHO_HELPER_TOKEN`, so others can't use it.
- **Who can call it:** it only answers pages from `ALLOW_ORIGINS`, which defaults to the GitHub Pages site and localhost.
- **Terms:** downloading from YouTube is against YouTube's Terms of Service.

Run it on this computer (needs yt-dlp and FFmpeg):

```powershell
$env:ECHO_HELPER_TOKEN = "<a long random secret>"; npm run helper
```

Then in Echo, under **Settings → Download helper**, enter its address and the token. `http://localhost:8787` works only in a browser on the same computer.

**For your phone, use the start script.** It runs the helper behind a free Cloudflare quick tunnel (needs `cloudflared`):

```powershell
powershell -ExecutionPolicy Bypass -File helper\start.ps1
```

The first run makes a token in `helper\helper.key`. Each run prints an https://….trycloudflare.com address and saves a setup link in `helper\connect.txt`. Open that link on the phone and Echo saves the helper's address and token. The address changes every time the script starts, so open the new link after a restart. Downloads work only while this computer is on and the script is running; lessons already downloaded play offline anyway.

Otherwise, a phone needs the helper at an **https://** address: either a tunnel to this computer (for example Cloudflare Tunnel), or a server running `helper/Dockerfile` with `ECHO_HELPER_TOKEN` set and `HOST=0.0.0.0`. YouTube often blocks downloads from servers in data centres ("confirm you're not a bot"), so a home connection works more reliably.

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
- `helper/server.js` and `helper/Dockerfile`: the download helper.
