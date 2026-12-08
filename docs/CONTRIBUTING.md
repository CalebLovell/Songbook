# Contributing to Songbook

Thanks for helping. Bug reports, ideas and pull requests are all welcome: open an
[issue](https://github.com/CalebLovell/Songbook/issues) to report a problem or talk through a
change before you build it.

## How the project is laid out

| Folder | What's in it |
| --- | --- |
| [`web-ui/`](../web-ui/README.md) | The website, built with React and TanStack Start. Its design rules are in [`DESIGN.md`](../web-ui/DESIGN.md). |
| `station/` | Everything that runs on the Pi: recording, analysis, the installer, the updater and the systemd services. |
| `docs/` | The setup guides and this file. How the web UI's routes, data loading and states are built lives in [`web-philosophy.md`](https://github.com/CalebLovell/claude-tools/blob/main/web-philosophy.md) in the claude-tools repo. |
| `newinstaller.sh` | The one-line installer people run on a fresh Pi. |
| `scripts/update_birdnet_snippets.sh` | A stand-in kept at its old path, because updaters from older releases run it there. Don't move it. |

## Running the web UI on your computer

You need Node 22 and Python 3.

```bash
cd web-ui
npm install
npm run db:reset
npm run dev
```

`npm install` also turns on the repository's pre-push hook. `npm run db:reset` fills a local
database with a year of sample detections, ending today, and sample recordings to play.
`npm run db:reset:empty` gives a brand-new station instead, and `npm run db:reset:5y` five years
of history.

The dev server makes its own password, **`birdnet-dev-password`**, and its own config at a
sample location, so every page works with no setup. The Account page has a **Dev sign-in**
button. [`web-ui/README.md`](../web-ui/README.md) has the details and the environment variables.

## Checks

Run these in `web-ui/` before you push. The pre-push hook and CI run the same ones:

```bash
npx biome check --write .
```

```bash
npx tsc --noEmit
```

```bash
npm test
```

The browser tests (`npm run smoke`) run Playwright against a dev server on port 5199, starting one if none is running. Run `npx playwright install chromium` once first.

The station's Python code has its own tests and lint, from the repository root:

```bash
pip install -r station/requirements.txt pytest flake8
```

```bash
pytest station/tests && flake8 --config station/.flake8
```

## Changing station code

Stations run unattended in other people's homes, and update themselves overnight. A change to
paths, the updater (`station/scripts/update_birdnet.sh`, `update_birdnet_snippets.sh`,
`pre_update.sh`), systemd units, cron, or where data lives must:

- keep updating from an older release working, and keep rollback working;
- never move or risk `birds.db` or other recorded data.

Try the update from the current release to your change on a Pi or a test machine before opening a
pull request. Before every release, the **Station** workflow (`.github/workflows/station.yml`)
installs a station on a clean ARM machine three ways: fresh, from v1.73.1 (before `station/`) and
from the previous release, each updated by that release's own updater. It checks systemd runs the
unit files the release wrote, a recording becomes detections, and every page loads signed in and
out. Run it by hand from the Actions tab, with any commit, to try a change first.

## Generated images

Generated images are committed. To rebuild them, run these in `web-ui/`:

```bash
npm run link-images
```

```bash
npm run db:reset && npm run build && npm run screenshots
```

The first renders the link-preview image and home-screen icons. The second captures the README's
screenshots from the sample data. It runs the production build on its own port with a throwaway
config and password, so no real station name, location or password can appear in them.
`db:reset` replaces your local dev database.

## Commit messages and releases

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), and they
decide the next version. Every push to `main` runs `.github/workflows/release.yml`, which checks the
web UI and then lets [semantic-release](https://semantic-release.gitbook.io/) pick the version from
the commits since the last release:

| Commit message | Release |
| --- | --- |
| `fix(ui): …`, `perf: …` | patch: 1.4.0 → 1.4.1 |
| `feat(ui): …` | minor: 1.4.0 → 1.5.0 |
| `feat(ui)!: …`, or a `BREAKING CHANGE:` footer | major: 1.4.0 → 2.0.0 |
| `test:`, `docs:`, `chore:`, `refactor:`, `style:`, `ci:` | none |

The highest one among the new commits wins. A release builds the web UI bundle
(`station/scripts/package_release.sh`), tags the commit `vX.Y.Z`, and publishes a GitHub release
with notes grouped from the commit messages. Stations pick it up on their next update. If a check
fails, there is no release.

Versions only ever come from semantic-release. Don't tag or label builds by hand.

## License

By contributing, you agree that your work is licensed under the project's
[CC BY-NC-SA 4.0](../LICENSE) license.
