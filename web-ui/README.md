# Songbook web UI

The station's web interface, built with React and TanStack Start. UI rules live in
[`DESIGN.md`](DESIGN.md), and how to set up the project and run its checks is in
[`docs/CONTRIBUTING.md`](../docs/CONTRIBUTING.md).

## Getting started

Needs Node 22 and Python 3.

```bash
npm install
npm run db:reset
npm run dev
```

`db:reset` fills `../station/dev/data/songbook.db` with a year of sample detections and clips.

To build for production:

```bash
npm run build
```

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `SONGBOOK_CONF` | `/etc/songbook/songbook.conf` (`.dev/songbook.conf` under `npm run dev`) | Station configuration read and written by the Settings page. |
| `SONGBOOK_AUTH_CONF` | `/etc/songbook/web-ui/auth.conf` (`.dev/auth.conf` under `npm run dev`) | Where the web UI password hash lives. |
| `SONGBOOK_DATA_DIR` | `~/songbook-data` (`../station/dev/data` under `npm run dev`) | The station's data: `songbook.db`, `clips/By_Date/`, `lists/` and `backups/`. |
| `SONGBOOK_DB_PATH` | `<SONGBOOK_DATA_DIR>/songbook.db` | The detections database. |
| `SONGBOOK_LISTS_DIR` | `<SONGBOOK_DATA_DIR>/lists` | The species include, exclude, whitelist and confirmed lists. |
| `SONGBOOK_MODEL_DIR` | `../station/model` | The BirdNET+ V3.0 model files. |
| `SONGBOOK_LABELS_PATH` | `<SONGBOOK_MODEL_DIR>/labels.txt` | The classifier's species, in the station's language. |
| `SONGBOOK_PYTHON` | `~/songbook/.venv/bin/python` | The station's Python, which runs the voice check. |
| `SONGBOOK_UPDATE_DIR` | unset (updates not managed) | `~/songbook-web` on a station: installed version and update status. |
| `SONGBOOK_SKIP_SYSTEM_ACTIONS` | unset (`1` under `npm run dev`) | Skips restarts, reboots and other `sudo` commands. |
| `WEB_UI_TRUSTED_PROXY` | unset | When set, forwarded headers identify the client address, but only on connections from the same machine. Set it when a proxy on the Pi, such as `cloudflared`, sits in front of the app. A proxy on another machine isn't trusted, so all its visitors would count as one address for unlock throttling. |

## Signing in during development

A real station has no default password. `npm run dev` gives itself one so the gated pages
can be tested with no setup: on start it creates `.dev/auth.conf` (gitignored) with the
password **`songbook-dev-password`** (`src/lib/dev-password.ts`), if the file is missing.

- The Account page has a **Dev sign-in** button, beside Unlock, that signs in with it
  through the normal request. **Lock this browser** signs out. The button is only in the
  dev server, never in a build.
- To see the "No password yet" screen, delete `.dev/auth.conf`; restarting the dev server
  puts it back. To see "Sign-in unavailable", put garbage in it.
- Setting `SONGBOOK_AUTH_CONF` yourself turns all of this off.
