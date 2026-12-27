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
| `SONGBOOK_DATA_DIR` | `~/songbook-data` (`../station/dev/data` under `npm run dev`) | The station's data: `songbook.db`, `clips/By_Date/`, `lists/` and `backups/`. |
| `SONGBOOK_DB_PATH` | `<SONGBOOK_DATA_DIR>/songbook.db` | The detections database. |
| `SONGBOOK_LISTS_DIR` | `<SONGBOOK_DATA_DIR>/lists` | The Never (exclude), Always (whitelist) and confirmed species lists. An include list from an older release is kept but unused. |
| `SONGBOOK_MODEL_DIR` | `../station/model` | The BirdNET+ V3.0 model files. |
| `SONGBOOK_LABELS_PATH` | `<SONGBOOK_MODEL_DIR>/labels.txt` | The classifier's species, in the station's language. |
| `SONGBOOK_UPDATE_DIR` | unset (updates not managed) | `~/songbook-web` on a station: installed version and update status. |
| `SONGBOOK_SKIP_SYSTEM_ACTIONS` | unset (`1` under `npm run dev`) | Skips restarts, reboots and other `sudo` commands. |

## Who gets in

There is no sign-in. `src/lib/visit-source.server.ts` refuses any visit that didn't come from the
station's own network: proxy headers, a public name in the address, or a public client address.
The demo (`SONGBOOK_DEMO=1`) skips that check and refuses changes instead.
