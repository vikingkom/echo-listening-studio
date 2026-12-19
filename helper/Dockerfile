# Echo download helper: Node + FFmpeg + yt-dlp. Set ECHO_HELPER_TOKEN when you run it.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
 && curl -L -o /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux \
 && chmod +x /usr/local/bin/yt-dlp && apt-get purge -y curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.js .
ENV HOST=0.0.0.0 PORT=8787
EXPOSE 8787
USER node
CMD ["node", "server.js"]
