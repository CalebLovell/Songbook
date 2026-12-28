# The demo station. Build it from the repository's root:
#   docker build -f demo/Dockerfile -t songbook-demo .
FROM node:22-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
# The clips first: they're the slow part and rarely change.
COPY demo/requirements.txt demo/clips.py demo/clips.json demo/
RUN pip install --no-cache-dir --break-system-packages -r demo/requirements.txt \
 && python3 demo/clips.py --restore
COPY web-ui/package.json web-ui/package-lock.json web-ui/
COPY demo/package.json demo/package-lock.json demo/
RUN npm ci --prefix web-ui --no-audit --no-fund \
 && npm ci --prefix demo --no-audit --no-fund
COPY demo demo
COPY station station
COPY web-ui web-ui
RUN TZ=America/Chicago node demo/package.mjs

FROM node:22-slim
# SQLite's 'localtime' (the detections view) needs the system's zone files, and
# the Station page reads the time zone from /etc/timezone.
RUN apt-get update && apt-get install -y --no-install-recommends tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && echo America/Chicago > /etc/timezone
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    TZ=America/Chicago \
    SONGBOOK_DEMO=1 \
    SONGBOOK_DATA_DIR=/srv/data \
    SONGBOOK_CONF=/srv/data/songbook.conf \
    SONGBOOK_MODEL_DIR=/srv/model \
    SONGBOOK_SKIP_SYSTEM_ACTIONS=1
COPY --from=build /src/demo/.dist /srv
USER node
EXPOSE 8080
CMD ["node", "/srv/serve.mjs"]
