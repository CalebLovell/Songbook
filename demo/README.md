# Demo station

The web UI running on sample detections, two years back and 400 days ahead,
with clips cut from CC0 and CC BY recordings on iNaturalist. The web UI only
shows detections up to the current minute.

## Run it locally

```sh
python -m pip install -r demo/requirements.txt
python demo/clips.py --restore   # downloads and cuts the clips
python demo/build.py             # builds demo/.data
node demo/dev.mjs                # serves it on http://localhost:5299
```

## Package it

```sh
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

## Files

| Path | What |
| --- | --- |
| `build.py` | Builds `.data/`: `songbook.db`, `clips/pool/`, `songbook.conf` and `location_weeks.json` |
| `clips.py` | Picks, downloads and cuts the clips; writes `clips.json` and `CREDITS.md` |
| `voice-check/` | YAMNet, which `clips.py` uses to leave out clips with a voice in them |
| `clips.json` | The recordings each species' clips come from |
| `CREDITS.md` | Recordists and licences |
| `songbook.conf` | The demo station's name and location |
| `dev.mjs` | Runs the web UI's dev server in demo mode (`SONGBOOK_DEMO=1`) |
| `package.mjs` | Builds `.dist/`: the production web UI and the data |
| `Dockerfile` | The container Railway builds and runs |
| `.data/`, `.cache/`, `.dist/` | Generated, not committed |
