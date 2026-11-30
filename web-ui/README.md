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

`db:reset` fills `../station/scripts/birds.db` with a year of sample detections.

To build for production:

```bash
npm run build
```

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `BIRDNET_CONF` | `/etc/birdnet/birdnet.conf` | Station configuration read and written by the Settings page. |
| `BIRDNET_DB_PATH` | `../scripts/birds.db` (`../station/scripts/birds.db` under `npm run dev`) | The detections database. |
| `BIRDNET_EXTRACTED_DIR` | `../../BirdSongs/Extracted` | The detection recordings, one folder per date and species. |
| `BIRDNET_MODEL_DIR` | `../model` (`../station/model` under `npm run dev`) | The BirdNET model and its translated labels. |
| `BIRDNET_AUTH_CONF` | `/etc/birdnet/web-ui/auth.conf` (`.dev/auth.conf` under `npm run dev`) | Where the web UI password hash lives. |
| `WEB_UI_TRUSTED_PROXY` | unset | When set, forwarded headers identify the client address, but only on connections from the same machine. Set it when a proxy on the Pi, such as `cloudflared`, sits in front of the app. A proxy on another machine isn't trusted, so all its visitors would count as one address for unlock throttling. |

## Signing in during development

A real station has no default password. `npm run dev` gives itself one so the gated pages
can be tested with no setup: on start it creates `.dev/auth.conf` (gitignored) with the
password **`birdnet-dev-password`** (`src/lib/dev-password.ts`), if the file is missing.

- The Account page has a **Dev sign-in** button, beside Unlock, that signs in with it
  through the normal request. **Lock this browser** signs out. The button is only in the
  dev server, never in a build.
- To see the "No password yet" screen, delete `.dev/auth.conf`; restarting the dev server
  puts it back. To see "Sign-in unavailable", put garbage in it.
- Setting `BIRDNET_AUTH_CONF` yourself turns all of this off.
