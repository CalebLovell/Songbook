# Songbook

Station code (what runs on each Pi) lives in `station/`: the Python package
`station/songbook/` (`python -m songbook run|labels|check`), the scripts in
`station/bin/` and the systemd and sudoers templates in `station/system/`.
The installer is the top-level `install.sh`.
The web UI lives in `web-ui/` (Vite + React + TanStack Start).
The public demo, songbookbirds.com, is that web UI behind `demo/serve.mjs`.
Plausible, Sentry and the search engine files belong only in `demo/`: a station
must never report to anyone.
Web UI changes meant only for the demo go behind `DEMO_BUILD`
(`web-ui/src/lib/demo-build.ts`), which the stations' build leaves out.

## Checks and images

- Web UI, in `web-ui/`: `npx biome check --write .`, `npx tsc --noEmit`,
  `npm test`; browser tests with `npm run smoke`.
- Demo, from the root after `npm ci` in `demo/`:
  `node --test demo/*.test.mjs demo/errors/*.test.mjs`.
- Station, in `station/`: `python -m pytest && flake8 .`. `requirements.txt` is
  generated: edit `requirements.in` and run the command at its top. Try installer
  changes with the **Station** workflow, by hand from the Actions tab.
- Generated images are committed. In `web-ui/`: `npm run link-images` for the link
  preview and icons, `npm run db:reset && npm run build && npm run screenshots`
  for the README's screenshots (`db:reset` replaces the local dev database).

## UI work

Before any UI work, read:

1. `web-ui/DESIGN.md`: this app's color tokens, type, spacing and components.
2. The `@tanstack/intent` guidance in `web-ui/AGENTS.md` for the area of the
   framework you're touching (run its `npx @tanstack/intent@latest load ...`
   command).

## Stations in the field

Stations are deployed at several locations, and some can't be reached for
hands-on fixes. Every release must update them safely on its own.

On a station:

| What | Where |
| --- | --- |
| Code checkout and venv | `~/songbook`, `~/songbook/.venv` |
| Models | `~/songbook/station/model/` (V3 classifier in git, checked by `station/bin/songbook-models`) |
| Settings | `/etc/songbook/songbook.conf` (a real file owned by the station user) |
| Data | `~/songbook-data`: `songbook.db`, `clips/By_Date/`, `lists/`, `backups/`, `incoming/` (tmpfs) |
| Web UI and Node | `~/songbook-web/releases/<version>`, `~/songbook-web/current`, `/opt/songbook-node` |
| Units | `songbook.service` (records and analyses), `songbook-web.service`, `songbook-update.timer` and the `songbook-update*.service`s, the `incoming` mount; sudoers `/etc/sudoers.d/songbook` |

- Any change to paths, the installer (`install.sh`), the updater
  (`station/bin/songbook-update`, `songbook-lib.sh`, `songbook-system`), the
  unit or sudoers templates (`station/system/`) or where data lives must keep
  updating from the current release working and keep rollback working.
  Simulate the release → new-release update locally first.
- The web UI has no sign-in, so it refuses visits from outside the station's network
  (`web-ui/src/lib/visit-source.server.ts`). Stations updated from before that keep
  `/etc/songbook/web-ui/auth.conf`: leave it, a rollback needs it.
- Never move or put at risk `~/songbook-data` (`songbook.db`, clips, species
  lists) or `/etc/songbook/songbook.conf`.
- `/etc/songbook/songbook.conf` is a plain file in a folder the station user
  owns; the web UI saves it by writing a temp file and renaming it. Keep it
  owned by that user (never write it with `sudo` or as root).
- Units and the sudoers grant are rendered from `station/system/` by
  `station/bin/songbook-system`; edit the templates, not the installed files.
  Local overrides go in drop-ins (`/etc/systemd/system/songbook-web.service.d/`),
  which install and update never touch.
- Troubleshoot a station with `cd ~/songbook/station && ~/songbook/.venv/bin/python -m songbook check`
  and `journalctl -u songbook -u songbook-web`.

## Git and releases

- Every commit is the owner's own: Conventional Commits (`type(scope): summary`),
  and no AI or Claude attribution anywhere (no `Co-Authored-By`, no "Generated with").
- Commit and push straight to `main`; no feature branches or pull requests.
  Pushing `main` starts a release.
- Versions come only from semantic-release (`.releaserc.json`, `vX.Y.Z`).
  Never hand-label a build or station release (no `v1.43.1-health`); to try
  unreleased code on a station, ask how to label it first.
- Dependabot's minor and patch web UI updates merge themselves once checks pass
  (`web-ui.yml`), as `chore(deps)` so they ship only with the next `fix` or
  `feat`. Major versions and GitHub Actions updates are merged by hand.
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
  `web-ui/.dev/songbook.conf`.
