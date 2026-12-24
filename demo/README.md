# Demo station

The web UI running on sample detections, two years back and 400 days ahead,
with clips cut from CC0 and CC BY recordings on iNaturalist. The web UI only
shows detections up to the current minute.

## Run it locally

```sh
python -m pip install -r demo/requirements.txt
python demo/clips.py      # downloads and cuts the clips
python demo/build.py      # builds demo/.data
node demo/dev.mjs         # serves it on http://localhost:5299
```

## Package it

```sh
node demo/package.mjs         # builds demo/.dist: a container image's folder with its Dockerfile
node demo/package.mjs --run   # builds it and serves it here on http://localhost:8080
```

## Put it on Railway

With the [Railway CLI](https://docs.railway.com/cli/up) signed in and linked to the demo's service:

```sh
railway up demo/.dist --path-as-root --no-gitignore
```

`.dist/` is gitignored, hence `--no-gitignore`. Point the service's domain at port 8080.

Rerun `build.py` after `clips.json` changes, or before the data runs out.

## Files

| Path | What |
| --- | --- |
| `build.py` | Builds `.data/`: `songbook.db`, `clips/pool/`, `songbook.conf` and `location_weeks.json` |
| `clips.py` | Picks, downloads and cuts the clips; writes `clips.json` and `CREDITS.md` |
| `clips.json` | The recordings each species' clips come from |
| `CREDITS.md` | Recordists and licences |
| `songbook.conf` | The demo station's name and location |
| `dev.mjs` | Runs the web UI's dev server in demo mode (`SONGBOOK_DEMO=1`) |
| `package.mjs` | Builds `.dist/`: the production web UI, the data and a Dockerfile |
| `.data/`, `.cache/`, `.dist/` | Generated, not committed |
