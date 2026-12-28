# Demo station

The web UI running on sample detections, two years back and 400 days ahead,
with clips cut from CC0 and CC BY recordings on iNaturalist. The web UI only
shows detections up to the current minute.

Each clip has one species clearly heard in it, because Learn plays them as quiz
questions. `python demo/clips.py --audit` checks them all again and replaces any
that don't.

## Run it locally

```sh
python -m pip install -r demo/requirements.txt
python demo/clips.py --restore   # downloads and cuts the clips
python demo/build.py             # builds demo/.data
node demo/dev.mjs                # serves it on http://localhost:5299
```

## Package it

```sh
npm ci --prefix demo && npm ci --prefix web-ui
node demo/package.mjs --run                        # builds demo/.dist and serves it on http://localhost:8080
docker build -f demo/Dockerfile -t songbook-demo . # or the container, from a clean checkout
```

## Hosting

songbookbirds.com runs on Railway, which builds `demo/Dockerfile` from `main`
and redeploys by itself when a push changes one of the watch paths. The
service's settings there:

- Variable `RAILWAY_DOCKERFILE_PATH=demo/Dockerfile`
- Healthcheck path `/today`
- Watch paths `/demo/**`, `/web-ui/**`, `/station/dev/**`, `/station/model/**`

Each build starts the data afresh from that day.

Redeploy by hand in Railway if nothing has been pushed for a year, before the
data runs out (400 days).

## Caching

`serve.mjs` stands in front of the web UI, for the demo only: a station runs
the web UI on its own and always reads its live data. It keeps the pages' data
in memory (a minute for Today, Timeline, Detections and each bird's page; 15
minutes for All Birds, Verify, Filters and search), refreshes what the main
pages open with in the background, and compresses everything. Quiz rounds are
made ahead and each is used once. A new build starts with an empty cache and
fills it before it takes visitors.

`package.mjs` lists what the main pages open with (`OPENINGS`). The build fails
if one of those server functions is renamed; update the list, and
`TOTALS_FUNCTIONS` in `serve.mjs`.

## What only the public demo has

`serve.mjs` adds these to what it serves. None of it is in `web-ui/`, because
the web UI on a station must not report to anyone (`public-page.test.mjs`
checks that).

- [Plausible](https://plausible.io) on songbookbirds.com's pages: visits, and
  clicks on links to other sites. It sets no cookies.
- [Sentry](https://sentry.io) for errors, in the browser and on the server,
  without visitors' details. Browsers send their reports to `/error-reports`,
  which hands them on. It only runs on Railway.
- The files in `public/` for search engines and AI tools, and
  `/.well-known/security.txt`.

GitHub runs `check-live.mjs` after every deploy.

## Files

| Path | What |
| --- | --- |
| `build.py` | Builds `.data/`: `songbook.db`, `clips/pool/`, `songbook.conf`, `location_weeks.json` and `lists/` (the groups and exceptions on Filters) |
| `clips.py` | Picks, downloads and cuts the clips; writes `clips.json` and `CREDITS.md` |
| `voice-check/` | YAMNet, which `clips.py` uses to leave out clips with a voice in them |
| `clips.json` | The recordings each species' clips come from |
| `CREDITS.md` | Recordists and licences |
| `songbook.conf` | The demo station's name and location |
| `dev.mjs` | Runs the web UI's dev server in demo mode (`SONGBOOK_DEMO=1`) |
| `package.mjs` | Builds `.dist/`: the production web UI and the data |
| `serve.mjs`, `cache.mjs` | Answers for the web UI with caching and compression (`cache.test.mjs` tests it) |
| `public-page.mjs` | Adds Plausible and Sentry to the public demo's pages |
| `site-files.mjs`, `public/` | The files for search engines and AI tools |
| `errors/` | Error reporting with Sentry |
| `check-live.mjs` | Checks that songbookbirds.com works |
| `Dockerfile` | The container Railway builds and runs |
| `.data/`, `.cache/`, `.dist/` | Generated, not committed |
