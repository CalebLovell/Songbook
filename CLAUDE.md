# Songbook

Station code (the BirdNET-Pi fork that runs on each Pi) lives in `station/`.
The web UI lives in `web-ui/` (Vite + React + TanStack Start).

## UI work

Before any UI work, read:

1. `web-ui/DESIGN.md`: this app's color tokens, type, spacing and components.
2. The `@tanstack/intent` guidance in `web-ui/AGENTS.md` for the area of the
   framework you're touching (run its `npx @tanstack/intent@latest load ...`
   command).

## Stations in the field

Stations are deployed at several locations, and some can't be reached for
hands-on fixes. Every release must update them safely on its own.

- Any change to paths, the updater (`station/scripts/update_birdnet.sh`,
  `update_birdnet_snippets.sh`, `pre_update.sh`), systemd units, cron or where
  data lives must keep updating from an old release working and keep rollback
  working. Simulate the old-release → new-release update locally first.
- Never move or put at risk `birds.db` or other runtime data.
- Keep the top-level `scripts/update_birdnet_snippets.sh` stand-in: every
  updater from before the `station/` move (v1.0.0–v1.73.1) runs that exact path
  after checkout. Migrated stations keep `birds.db`, `disk_check_exclude.txt`,
  `model/labels.txt` and their units in the old top-level folders, linked from
  the new paths.
- The web UI's built-in path defaults (`../scripts/birds.db`, `../model`) stay
  as they are: web UIs running beside another BirdNET-Pi rely on them.
- On a station, `/etc/birdnet/birdnet.conf` is a symlink to
  `~/BirdNET-Pi/birdnet.conf`. Edit the target (or use
  `sed -i --follow-symlinks`), never `sed -i` the link: that replaces it with a
  root-owned plain file and every web UI settings save fails. After a hand
  edit, check `ls -l /etc/birdnet/birdnet.conf` still shows a link.

## Git and releases

- Commit and push straight to `main`; no feature branches or pull requests.
  Pushing `main` starts a release.
- Versions come only from semantic-release (`.releaserc.json`, `vX.Y.Z`).
  Never hand-label a build or station release (no `v1.43.1-health`); to try
  unreleased code on a station, ask how to label it first.
- The pre-push hook needs Node 22 (`source ~/.nvm/nvm.sh && nvm use 22`); its
  tests don't run on the default Node 20.

## Previewing the app

- Start/open the app with the preview browser's launch config named `web-ui`
  (defined in `.claude/launch.json`). It runs `npm run dev` in `web-ui/` on a
  fixed port (5199).
- The port is fixed on purpose: every session **reuses the one running dev
  server** in the same browser tab instead of starting a second one. If a
  server is already up, reuse it — do not run `npm run dev` yourself in a
  terminal, and do not pick a different port.
- Reload the existing tab (navigate to the same URL, or `window.location.reload()`)
  rather than opening new tabs.
- The launch config runs `node web-ui/scripts/dev-server.mjs` (Windows and
  Linux), which starts the server detached (so it outlives the session that
  started it) or attaches to the one already on 5199. Either way
  `preview_start` succeeds; never treat "already running" as an error. When
  5199 is busy the app moves the preview to another port (often 5200); the
  script forwards that port to 5199, so either URL is the same server. Its log
  is `web-ui/.dev/dev-server-5199.log`.
- Restart it only when needed: stop whatever listens on 5199 (Windows:
  `Stop-Process -Id (Get-NetTCPConnection -LocalPort 5199 -State Listen).OwningProcess`;
  Linux: `fuser -k 5199/tcp`), then `preview_start`.
- Dev mode reads the dev data folder `station/dev/data` (`songbook.db`, `clips/`),
  seeded by `npm run db:reset`, not the path in `.env.local`. Its config is
  `web-ui/.dev/songbook.conf` and its password `songbook-dev-password`.
