# syntax=docker/dockerfile:1
FROM node:24-slim AS web
WORKDIR /web
ENV NEXT_TELEMETRY_DISABLED=1
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# 1 for a copy that strangers use, so its texts do not say it runs on their computer.
ARG NEXT_PUBLIC_DROP_HOSTED=
ENV NEXT_PUBLIC_DROP_HOSTED=$NEXT_PUBLIC_DROP_HOSTED
RUN npm run build

# The website that handles files in the visitor's browser and gives links to DROP behind /api. Only compose.public.yaml builds it.
FROM web AS site
COPY LICENSE /LICENSE
ARG NEXT_PUBLIC_DROP_SITE=
ENV NEXT_PUBLIC_DROP_HOSTED=1 NEXT_PUBLIC_DROP_API=same NEXT_PUBLIC_DROP_SITE=$NEXT_PUBLIC_DROP_SITE
RUN npm run build:site

FROM caddy:2 AS website
COPY --from=site /web/out-web /srv

FROM python:3.12-slim-trixie
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg tini \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /nonexistent drop \
 && install -d -o drop -g drop /data
# yt-dlp needs a JavaScript runtime for some sites.
COPY --from=web /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY backend/requirements.txt backend/
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/app backend/app
COPY backend/run.py backend/
COPY --from=web /web/out web/out
USER drop
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 DROP_BIND=0.0.0.0 DROP_DATA_DIR=/data
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"]
ENTRYPOINT ["tini", "--"]
CMD ["python", "backend/run.py"]
