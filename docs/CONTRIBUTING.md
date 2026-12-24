# Contributing to Songbook

Thanks for helping. Bug reports, ideas and pull requests are all welcome: open an
[issue](https://github.com/CalebLovell/Songbook/issues) to report a problem or talk through a
change before you build it.

## How the project is laid out

| Folder | What's in it |
| --- | --- |
| [`web-ui/`](../web-ui/README.md) | The website, built with React and TanStack Start. Its design rules are in [`DESIGN.md`](../web-ui/DESIGN.md). |
| `station/` | Everything that runs on the Pi. `station/songbook/` is the Python package (`python -m songbook run` records and analyses, `check` prints the station's status), `station/bin/` the updater (`songbook-update`), unit installer, model check, password and uninstall scripts, `station/system/` the systemd unit and sudoers templates, `station/tests/` the tests. |
| [`demo/`](../demo/README.md) | The public demo station: sample data and freely licensed clips, packaged as a container. |
| `displays/` | Firmware for small Wi-Fi screens that show the day's birds. The guide is [`DISPLAYS.md`](DISPLAYS.md). |
| `docs/` | The setup guides and this file. |
| `install.sh` | The one-line installer people run on a fresh Pi. |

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

The Review and Species Filter pages also need the model's species names, which a station writes
when it starts. Write them once with `python3 -m songbook labels`, run from `station/`.

The dev server makes its own password, **`songbook-dev-password`**, and its own config at a
sample location, so every page works with no setup. Its data (database and clips) lives in
`station/dev/data`. The Account page has a **Dev sign-in**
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

The browser tests (`npm run smoke`) run Playwright against a dev server on port 5199, starting one if none is running. Run `npx playwright install chromium` once first. GitHub runs them on web UI pull requests and before every release.

The station's Python code has its own tests and lint. Run them in `station/`, so its
`.flake8` and `pyproject.toml` apply:

```bash
pip install -r requirements.txt pytest pytest-timeout flake8 pillow scipy
```

```bash
python -m pytest && flake8 .
```

The BirdNET+ V3.0 model files are in git, in `model/`. Without ffmpeg the clip tests skip
themselves.

## Changing station code

Stations run unattended in other people's homes, and update themselves overnight. A change to
paths, the installer (`install.sh`), the updater (`station/bin/songbook-update`,
`songbook-lib.sh`, `songbook-system`), the systemd units, or where data lives must:

- keep updating from the current release working, and keep rollback working;
- never move or risk `~/songbook-data` (`songbook.db`, clips, species lists) or the settings in
  `/etc/songbook/songbook.conf`.

Try the update from the current release to your change on a Pi or a test machine before opening a
pull request. Before every release, the **Station** workflow (`.github/workflows/station.yml`)
installs a station fresh with `install.sh` on a clean ARM machine. It checks the unit files and
sudoers grant the installer wrote (`systemd-analyze verify`, `visudo`, all enabled and loaded from
`/etc/systemd/system`), that a test recording becomes a detection and a clip, and that every page
loads signed in and out. Run it by hand from the Actions tab to try a change first.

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
(`station/bin/songbook-package`), tags the commit `vX.Y.Z`, and publishes a GitHub release
with notes grouped from the commit messages. Stations pick it up on their next update. If a check
fails, there is no release.

Versions only ever come from semantic-release. Don't tag or label builds by hand.

## License

Songbook is all rights reserved ([LICENSE](../LICENSE)). By contributing, you agree that the
copyright holder may use, change, relicense and sell your contribution as part of Songbook.
