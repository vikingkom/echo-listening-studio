# Echo listening studio

A listening and shadowing app for language learners: line-by-line playback with loop, auto-pause, speed and hidden-text modes, a saved word list, and lesson import from files, subtitles, YouTube links and other web links, with local Whisper transcription.

## Use it without installing anything

Open **<https://vikingkom.github.io/echo-listening-studio/>**. That copy has no Echo server behind it: add your Gemini API key in the study panel ("add your API key") and the page calls Gemini directly from your browser. The key stays in that browser only.

- **Works there:** your own audio or video files (they stay on the device and play offline; Gemini gets a copy to transcribe), YouTube links (streamed, transcribed by Gemini straight from YouTube), subtitles and pasted text, word lookups, Explain and translations through Gemini, installing it to the home screen, and playing saved lessons offline.
- **Needs the Echo server instead:** downloading from YouTube or other sites, YouTube's own captions, DeepL, the local AI (Ollama) and Parakeet/Whisper on your computer.
- **Long recordings:** the whole file is sent to Gemini at once, so the lines arrive together when it finishes rather than piece by piece.

GitHub Pages serves the `gh-pages` branch, which holds the `public/` folder. After changing the app, commit to `main` and update it with:

```powershell
git push origin main; git push origin "$(git subtree split --prefix public main):refs/heads/gh-pages" --force
```

## Start it

```powershell
npm start
```

Then open <http://localhost:8765>. The server listens on this computer only.

## What it needs

| Tool | Used for | Installed |
| --- | --- | --- |
| Node.js 20+ | the server (`server.js`, no npm packages) | `winget install OpenJS.NodeJS.LTS` |
| yt-dlp | reading YouTube and web links, captions, downloading audio | `winget install yt-dlp.yt-dlp` |
| FFmpeg | converting audio for Whisper | `winget install Gyan.FFmpeg` |
| whisper.cpp | transcription: `whisper-cli.exe` and `parakeet-cli.exe` in `tools/whisper/Release/` | from github.com/ggml-org/whisper.cpp releases |
| Parakeet model | `tools/models/ggml-parakeet-tdt-0.6b-v3-q8_0.bin`, the fast engine for 25 European languages | from huggingface.co/ggml-org/parakeet-GGUF |
| Whisper model | in `tools/models/` (the server picks large-v3-turbo first), for every other language and for detecting the language | from huggingface.co/ggerganov/whisper.cpp |
| Silero VAD | `tools/models/ggml-silero-v6.2.0.bin`, lets Whisper skip silence and music | from huggingface.co/ggml-org/whisper-vad |

The server finds tools on PATH, in WinGet's folders or in `tools/`. To point at a specific copy, set `ECHO_YT_DLP`, `ECHO_FFMPEG` or `ECHO_WHISPER_CLI`.

## How import works

- **YouTube link:** you choose to stream it in YouTube's player, download audio only (`data/media/yt-<id>-a.m4a`) or download video with audio (up to 1080p, `yt-<id>-v.mp4`). A lesson can switch later with the Download and "Stream instead" buttons. Echo uses the uploader's captions, or YouTube's automatic captions in the video's own language, and joins them into whole sentences. If there are none, it downloads the audio and transcribes it. YouTube's Terms of Service don't allow downloading, so that part is for your own study only.
- **Other web link** (podcast episode, direct audio or video URL, or any site yt-dlp supports): downloads audio (or video), then transcribes it.
- **Your own file:** uploaded to the local server (`data/media`). It's transcribed, or paired with a subtitle file or pasted text.

**Language:** "Detect automatically" uses YouTube's metadata for links, or Whisper's language detection on 30 seconds of audio. The last choice is remembered.

**Transcription engine:** Parakeet for its 25 languages (bg, cs, da, de, el, en, es, et, fi, fr, hr, hu, it, lt, lv, mt, nl, pl, pt, ro, ru, sk, sl, sv, uk), Whisper large-v3-turbo with voice detection for the rest. Both use all processor threads. Parakeet gets the audio in ~12-minute pieces (it is ~19× real time on pieces that long, but only 4–9× on 4–10 minute ones, and returns nothing for a whole hour), and each piece's lines appear in the lesson as soon as it's done. Measured on this PC (Ryzen 9 7940HS, processor only): a 53-minute German episode took ~33 minutes with Whisper on 8 threads; Parakeet does it in about 3 minutes. Transcripts are cached in `data/cache`; Re-transcribe ignores the cache.

## DeepL (Translate, Translate all lines)

Click "use DeepL" under the study buttons and paste your DeepL API key. The server checks the key with DeepL and saves it in `deepl.key` (not in git). You can also set `DEEPL_API_KEY` instead. Keys ending in `:fx` use `api-free.deepl.com`, others `api.deepl.com`. A single line is sent with the lines before and after it as context; DeepL doesn't charge for context. The study panel shows how many characters you've used. Explain and word lookups still use the AI. If your "Explain in" language isn't one DeepL translates into, Translate falls back to the AI.

## Local AI (word lookups, Explain, Translate)

In the local app these use Ollama at `http://127.0.0.1:11434` (set `ECHO_AI_URL` to change it). The page sends requests to the Echo server (`POST /api/ai`), which streams Ollama's answer back. You pick the model under **Local AI** in the study panel. The default is `ECHO_AI_MODEL` if set, otherwise the smallest model installed. The model is loaded when Echo opens and kept for 30 minutes, because the first load takes ~15 s.

On this PC, `qwen3:8b` answers a word lookup in ~1–3 s and an explanation in ~10 s. The two 30B models don't fit: Ollama tries for about 2 minutes, then reports it's out of memory, and Echo shows that.

In the claude.ai artifact, these features use Claude instead.

## Gemini (transcription, word lookups, Explain, Translate)

For a server without the power to run Whisper. Click "add an API key" under the study buttons and paste a key from Google AI Studio, or set `GEMINI_API_KEY` on the server. A key from the page is saved in `data/gemini.key`.

- **Uploaded audio and video:** FFmpeg cuts the audio into ~10-minute pieces at quiet moments and encodes them as 32 kbit/s Opus. Each piece is uploaded with Gemini's Files API (and deleted afterwards) and transcribed by `gemini-transcribe-1` with word timestamps. The words become sentence lines the same way as with Parakeet. The first piece settles the language; the rest run three at a time, and lines appear in order as pieces finish.
- **YouTube links without captions:** Gemini reads the video from YouTube itself (`gemini-flash-latest`, low media resolution), so the server downloads nothing. The answer is timed sentences in JSON; if a long video doesn't fit in one answer, Echo asks again from where it stopped.
- **Fallback:** if the transcription model isn't available to the key, uploaded pieces go to the Flash model the same way as YouTube videos.
- **Word lookups, Explain, Translate:** `gemini-flash-latest` or `gemini-flash-lite-latest`, chosen under **AI** in the study panel, with minimal thinking so answers stream quickly. DeepL still translates when it's set up.
- **Where to transcribe:** a server with both Parakeet/Whisper and a Gemini key shows a "Transcribe with" choice in the New lesson dialog. `ECHO_TRANSCRIBE=gemini` makes Gemini the default.

Settings: `GEMINI_MODEL`, `GEMINI_LITE_MODEL`, `GEMINI_TRANSCRIBE_MODEL` override the model names.

## On a phone, and offline

Echo is an installable web app (PWA). On the phone, open the hosted Echo address and use **Add to Home Screen** (Safari's Share menu on iPhone, the browser menu on Android). It then opens full screen like an app.

- **Phone layout:** the transcript fills the screen and the player sits at the bottom. **Study** (or tapping a word) slides up the study panel.
- **Lessons on the device:** each lesson's audio or video is saved on the phone once it's on the server: an uploaded file at once, a download when it finishes. The lesson bar shows "On this device". Transcripts, translations (prepared when the lesson is created) and saved words are already kept on the phone. Deleting a lesson removes its media from the phone.
- **Offline:** the app opens and saved lessons play with all their lines and translations, loop, auto-pause and the writing drill. Tapping a word, Explain, new translations, imports and transcription need the internet and say so. A transcription that's running carries on on the server and shows up when the phone is back online.
- YouTube lessons that stream need the internet; use **Download audio** to make them work offline.
- How it works: `public/sw.js` (the service worker) keeps the app in the cache and plays saved media from the `echo-media` cache, answering the byte-range requests players make. `public/manifest.webmanifest` and the icons make it installable.
- Phones only allow this over **HTTPS** (or on `localhost`). A hosted server with HTTPS works; `http://<your PC's address>:8765` on the home network doesn't.

## Hosting

The `Dockerfile` builds a small image: Node, FFmpeg and yt-dlp, no Whisper. Any host that runs a container works (Render, Railway, Fly.io, a VPS).

1. Build from this folder; the image listens on port 8765 (`PORT` changes it).
2. Set `ECHO_PASSWORD` (the browser asks for it once; any user name) and `GEMINI_API_KEY`. Optional: `DEEPL_API_KEY`.
3. Mount a persistent disk at `/app/data` for uploaded media, transcripts and keys saved from the page.

Without Docker: install Node 20+ and FFmpeg (yt-dlp optional), then run `HOST=0.0.0.0 ECHO_PASSWORD=… GEMINI_API_KEY=… npm run serve`.

Things to know:
- Lessons, translations and saved words are kept in each browser, not on the server.
- YouTube often blocks yt-dlp from hosting providers' addresses. Echo then can't read captions or download from YouTube, but the video still streams in YouTube's player and Gemini transcribes it.
- Uploaded media stays in `data/media` until you delete it.

## Files

- `server.js`: local server, link import, uploads, transcription jobs
- `public/index.html`: the app. The same page also runs as a Claude artifact, where link import and Whisper are hidden.
- `data/`: uploaded and downloaded media, transcript cache (not in git)
- `tools/`: whisper.cpp and models (not in git)
- `Dockerfile`, `.dockerignore`: the hosted image
