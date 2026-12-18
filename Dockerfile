# Echo on a hosted server: Gemini does transcription and AI, so no Whisper or models are needed.
# FFmpeg cuts uploaded audio into pieces for Gemini; yt-dlp reads YouTube captions and downloads audio.
FROM node:22-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
 && curl -fsSL -o /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux \
 && chmod +x /usr/local/bin/yt-dlp \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json server.js ./
COPY public ./public

# Lessons' media, transcripts and the Gemini/DeepL keys saved from the page live in /app/data:
# mount a persistent disk there.
VOLUME /app/data
ENV HOST=0.0.0.0 PORT=8765 NODE_ENV=production
EXPOSE 8765
USER node
CMD ["node", "server.js"]
