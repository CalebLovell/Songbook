"""Tests for station/bin/songbook-update, songbook-package and the shared songbook-lib.sh.

The updater runs against a fake home: a local git repo whose tags are the "releases", release
assets served from file:// or a local HTTP server, and SONGBOOK_SKIP_SYSTEMCTL=1 so nothing
touches the real system.
"""
from __future__ import annotations

import hashlib
import http.server
import io
import json
import os
import shutil
import socket
import subprocess
import tarfile
import threading
from pathlib import Path

import pytest

from tests.shell_helpers import BIN, bash_env, find_bash, posix

BASH = find_bash()
GIT = shutil.which("git")
pytestmark = pytest.mark.skipif(BASH is None, reason="bash not available")

UPDATE = BIN / "songbook-update"
PACKAGE = BIN / "songbook-package"
LIB = BIN / "songbook-lib.sh"
OLD, NEW = "v1.0.0", "v1.1.0"


def have(tool: str) -> bool:
    """True if bash can run TOOL (looked up on bash's own PATH)."""
    if BASH is None:
        return False
    found = subprocess.run([BASH, "-c", f"command -v {tool}"], capture_output=True, env=bash_env())
    return found.returncode == 0


def json_tools() -> list:
    """The JSON back ends to test: python always, jq where it is installed."""
    return ["python", pytest.param("jq", marks=pytest.mark.skipif(not have("jq"), reason="jq not installed"))]


def sh(script: str, *args: str, env: dict | None = None, cwd: Path | None = None,
       timeout: int = 60) -> subprocess.CompletedProcess:
    """Run a bash snippet with songbook-lib.sh sourced; ARGS are $1…"""
    full = f'source "{posix(LIB)}"\n{script}'
    return subprocess.run([BASH, "-c", full, "bash", *args], capture_output=True, text=True,
                          encoding="utf-8", env=bash_env(env), cwd=cwd, timeout=timeout)


def git(repo: Path, *args: str) -> str:
    out = subprocess.run([GIT, "-C", str(repo), *args], capture_output=True, text=True, check=True)
    return out.stdout.strip()


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def make_bundle(path: Path, tag: str, with_server: bool = True) -> str:
    """Write a release tarball (one top folder, as songbook-package makes) and return its sha256."""
    files = {"VERSION": f"{tag}\n"}
    if with_server:
        files["server/index.mjs"] = f"// server {tag}\n"
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for name, text in files.items():
            data = text.encode()
            info = tarfile.TarInfo(f"songbook-web-{tag}/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    path.write_bytes(buf.getvalue())
    return hashlib.sha256(buf.getvalue()).hexdigest()


class Station:
    """A fake station: home with ~/songbook (clone), ~/songbook-web, config, and a releases folder."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.origin = root / "origin"
        self.home = root / "home"
        self.src = self.home / "songbook"
        self.web = self.home / "songbook-web"
        self.conf = root / "songbook.conf"
        self.releases = root / "releases"
        self.lock = root / "songbook-update.lock"
        self.commits: dict[str, str] = {}
        self.health_url = ""
        self.releases_url = self.releases.as_uri()

        # Origin repo: one commit per tag.
        self.origin.mkdir()
        git(self.origin, "init", "-q")
        git(self.origin, "config", "user.email", "test@example.invalid")
        git(self.origin, "config", "user.name", "Test")
        git(self.origin, "config", "core.autocrlf", "false")
        (self.origin / "station" / "bin").mkdir(parents=True)
        # Releases from the station rewrite on carry songbook-system; the updater checks for it.
        (self.origin / "station" / "bin" / "songbook-system").write_text("#!/usr/bin/env bash\n", newline="\n")
        for tag in (OLD, NEW):
            (self.origin / "station" / "VERSION").write_text(tag + "\n")
            git(self.origin, "add", "-A")
            git(self.origin, "commit", "-q", "-m", tag)
            git(self.origin, "tag", tag)
            self.commits[tag] = git(self.origin, "rev-parse", "HEAD")

        # The station's checkout at OLD, with a stand-in venv python that logs what it is asked to do.
        self.home.mkdir()
        subprocess.run([GIT, "clone", "-q", str(self.origin), str(self.src)], check=True, capture_output=True)
        git(self.src, "checkout", "-q", "--detach", OLD)
        venv_bin = self.src / ".venv" / "bin"
        venv_bin.mkdir(parents=True)
        self.python_log = self.root / "python.log"
        # Lines in fail-labels ("all" or a tag) make `python -m songbook labels` fail for that code.
        self.fail_labels = self.root / "fail-labels"
        # A tag in slow-labels makes labels for that code take 4 s (to signal the updater meanwhile).
        self.slow_labels = self.root / "slow-labels"
        (venv_bin / "python").write_text(
            "#!/usr/bin/env bash\n"
            f'echo "$PWD $* $(cat VERSION 2>/dev/null)" >>"{posix(self.python_log)}"\n'
            f'f="{posix(self.fail_labels)}"\n'
            '[[ -f $f ]] && grep -qx -e all -e "$(cat VERSION 2>/dev/null)" "$f" && exit 1\n'
            f's="{posix(self.slow_labels)}"\n'
            '[[ -f $s ]] && grep -qx "$(cat VERSION 2>/dev/null)" "$s" && { echo slow-labels-started; sleep 4; }\n'
            "exit 0\n", newline="\n")
        (venv_bin / "python").chmod(0o755)

        # The installed web UI: releases/OLD (+ an older leftover), current -> OLD, installed.json.
        for tag in ("v0.9.0", OLD):
            server = self.web / "releases" / tag / "server"
            server.mkdir(parents=True)
            (server / "index.mjs").write_text(f"// server {tag}\n")
        self.bash('ln -s "releases/$1" "$2/current"', OLD, posix(self.web))
        self.write_installed(OLD)

        self.conf.write_text(
            'SITE_NAME="Test"\nUPDATE_REPO=example/songbook\nAUTOMATIC_UPDATE=1\n'
            f'DATA_DIR={posix(self.root / "data")}\n', newline="\n")

        self.releases.mkdir()
        self.publish(OLD)
        self.publish(NEW)

    # -- helpers ---------------------------------------------------------------------------------
    def bash(self, script: str, *args: str) -> subprocess.CompletedProcess:
        result = subprocess.run([BASH, "-c", script, "bash", *args], capture_output=True, text=True,
                                env=bash_env({"MSYS": "winsymlinks:sys"}))
        assert result.returncode == 0, result.stderr
        return result

    def write_installed(self, tag: str) -> None:
        data = {"version": tag, "commit": self.commits[tag], "installedAt": "2026-01-01T00:00:00Z"}
        (self.web / "installed.json").write_text(json.dumps(data))

    def publish(self, tag: str, commit: str | None = None, sha: str | None = None,
                with_server: bool = True) -> None:
        folder = self.releases / tag
        folder.mkdir(exist_ok=True)
        bundle = f"songbook-web-{tag}.tar.gz"
        real_sha = make_bundle(folder / bundle, tag, with_server)
        manifest = {"version": tag, "commit": commit or self.commits[tag], "bundle": bundle,
                    "sha256": sha or real_sha}
        (folder / "release.json").write_text(json.dumps(manifest))

    def env(self, **extra: str) -> dict:
        env = {
            "SONGBOOK_HOME": posix(self.home),
            "SONGBOOK_CONF": posix(self.conf),
            "SONGBOOK_RELEASES_URL": self.releases_url,
            "SONGBOOK_LATEST_TAG": NEW,
            "SONGBOOK_HEALTH_URL": self.health_url or f"http://127.0.0.1:{free_port()}/",
            "SONGBOOK_HEALTH_TRIES": "2",
            "SONGBOOK_HEALTH_INTERVAL": "0",
            "SONGBOOK_SKIP_SYSTEMCTL": "1",
            "SONGBOOK_LOCK": posix(self.lock),
            "MSYS": "winsymlinks:sys",
        }
        env.update(extra)
        return env

    def run(self, *args: str, **extra: str) -> subprocess.CompletedProcess:
        return subprocess.run([BASH, posix(UPDATE), *args], capture_output=True, text=True, encoding="utf-8",
                              env=bash_env(self.env(**extra)), timeout=180)

    def status(self) -> dict:
        return json.loads((self.web / "update-status.json").read_text(encoding="utf-8"))

    def installed(self) -> dict:
        return json.loads((self.web / "installed.json").read_text(encoding="utf-8"))

    def current(self) -> str:
        return self.bash('readlink "$1/current"', posix(self.web)).stdout.strip()

    def head(self) -> str:
        return git(self.src, "rev-parse", "HEAD")

    def runs_old_code(self) -> bool:
        """Health stand-in: the station is healthy only while the old commit is checked out."""
        return (self.src / ".git" / "HEAD").read_text().strip() == self.commits[OLD]

    def half_apply(self, tag: str) -> None:
        """Leave the station as an interrupted update to TAG would: code and current moved, installed.json not."""
        git(self.src, "fetch", "-q", "origin", "tag", tag)
        git(self.src, "checkout", "-q", "--detach", tag)
        server = self.web / "releases" / tag / "server"
        server.mkdir(parents=True)
        (server / "index.mjs").write_text(f"// server {tag}\n")
        self.bash('ln -sfn "releases/$1" "$2/current"', tag, posix(self.web))

    def tag_release(self, tag: str, without_system: bool = False) -> None:
        """Add a commit tagged TAG to origin (optionally removing songbook-system) and publish it."""
        if without_system:
            (self.origin / "station" / "bin" / "songbook-system").unlink()
        (self.origin / "station" / "VERSION").write_text(tag + "\n")
        git(self.origin, "add", "-A")
        git(self.origin, "commit", "-q", "-m", tag)
        git(self.origin, "tag", tag)
        self.commits[tag] = git(self.origin, "rev-parse", "HEAD")
        self.publish(tag)

    def write_dev_installed(self) -> None:
        """installed.json as a branch install leaves it: dev-<sha7> of the checked-out commit."""
        commit = self.commits[OLD]
        data = {"version": f"dev-{commit[:7]}", "commit": commit, "installedAt": "2026-01-01T00:00:00Z"}
        (self.web / "installed.json").write_text(json.dumps(data))

    def release_dirs(self) -> set[str]:
        return {p.name for p in (self.web / "releases").iterdir()}


def states(result: subprocess.CompletedProcess) -> list[str]:
    """The status states the updater logged, in order (repeats of one state, e.g. per step, counted once)."""
    found: list[str] = []
    for line in result.stdout.splitlines():
        if line.startswith("status: ") and (not found or found[-1] != line.split()[1]):
            found.append(line.split()[1])
    return found


class Server:
    """A local HTTP server serving a folder; /health/ answers 200 while health() is true, else 503."""

    def __init__(self, folder: Path) -> None:
        self.health = lambda: True
        self.health_requests = 0
        outer = self

        class Handler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=str(folder), **kwargs)

            def do_GET(self):  # noqa: N802 (http.server's name)
                if self.path.startswith("/health"):
                    outer.health_requests += 1
                    self.send_response(200 if outer.health() else 503)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                super().do_GET()

            def log_message(self, *args, **kwargs):
                pass

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def station(tmp_path) -> Station:
    if GIT is None:
        pytest.skip("git not available")
    for tool in ("curl", "tar", "sha256sum"):
        if not have(tool):
            pytest.skip(f"{tool} not available to bash")
    return Station(tmp_path)


@pytest.fixture
def server(station):
    srv = Server(station.root)
    station.health_url = srv.url + "/health/"
    yield srv
    srv.close()


# -- songbook-lib.sh -----------------------------------------------------------------------------
@pytest.mark.parametrize("tool", json_tools())
def test_json_merge_keeps_other_fields_and_nests_dotted_keys(tmp_path, tool):
    target = tmp_path / "status.json"
    target.write_text(json.dumps({"state": "idle", "keep": "me", "latest": {"version": "v1"}}))
    result = sh('sb_json_merge "$1" state checking message "Checking for updates…" latest.version v2',
                posix(target), env={"SONGBOOK_JSON_TOOL": tool})
    assert result.returncode == 0, result.stderr
    assert json.loads(target.read_text(encoding="utf-8")) == {
        "state": "checking", "keep": "me", "message": "Checking for updates…", "latest": {"version": "v2"},
    }
    assert [p.name for p in tmp_path.iterdir()] == ["status.json"], "temp file left behind"


@pytest.mark.parametrize("tool", json_tools())
def test_json_merge_replaces_a_broken_file(tmp_path, tool):
    target = tmp_path / "status.json"
    target.write_text("{not json")
    result = sh('sb_json_merge "$1" state idle', posix(target), env={"SONGBOOK_JSON_TOOL": tool})
    assert result.returncode == 0, result.stderr
    assert json.loads(target.read_text(encoding="utf-8")) == {"state": "idle"}


@pytest.mark.parametrize("tool", json_tools())
def test_json_write_and_get(tmp_path, tool):
    target = tmp_path / "installed.json"
    target.write_text(json.dumps({"old": "gone"}))
    env = {"SONGBOOK_JSON_TOOL": tool}
    assert sh('sb_json_write "$1" version v1.2.3 commit abc', posix(target), env=env).returncode == 0
    assert json.loads(target.read_text(encoding="utf-8")) == {"version": "v1.2.3", "commit": "abc"}
    got = sh('echo "[$(sb_json_get version <"$1")][$(sb_json_get missing <"$1")][$(echo nope | sb_json_get a)]"',
             posix(target), env=env)
    assert got.stdout.strip() == "[v1.2.3][][]"


def test_conf_get_reads_last_value_without_quotes_or_cr(tmp_path):
    conf = tmp_path / "songbook.conf"
    conf.write_bytes(b'# c\nUPDATE_REPO=a/b\nDATA_DIR="/srv/x"\r\nUPDATE_REPO="c/d"\n')
    result = sh('echo "[$(sb_conf_get "$1" UPDATE_REPO)][$(sb_conf_get "$1" DATA_DIR)][$(sb_conf_get "$1" NOPE)]"',
                posix(conf))
    assert result.stdout.strip() == "[c/d][/srv/x][]"
    missing = sh('echo "[$(sb_conf_get "$1" X)]"', posix(tmp_path / "absent.conf"))
    assert missing.stdout.strip() == "[]"


def test_lock_is_exclusive(tmp_path):
    lock = posix(tmp_path / "x.lock")
    # A second locker (in a subshell) while the first still holds it.
    first = sh('sb_lock "$1" && echo got-1 && { (sb_lock "$1" && echo again) || echo held; }', lock)
    assert first.returncode == 0, first.stderr
    assert first.stdout.split() == ["got-1", "held"]
    again = sh('sb_lock "$1" && echo got-2', lock)
    assert again.stdout.split() == ["got-2"], "lock not released when its holder exited"


# -- songbook-update -------------------------------------------------------------------------------
def test_check_when_up_to_date(station):
    result = station.run("--check", SONGBOOK_LATEST_TAG=OLD)
    assert result.returncode == 0, result.stdout + result.stderr
    assert states(result) == ["checking", "idle"]
    status = station.status()
    assert status["state"] == "idle"
    assert status["message"] == "Up to date."
    assert status["latest"] == {"version": OLD}
    assert status["checkedAt"].endswith("Z") and status["updatedAt"].endswith("Z")


def test_check_when_newer_changes_nothing(station):
    before = (station.head(), station.current(), station.installed(), station.release_dirs())
    result = station.run("--check")
    assert result.returncode == 0, result.stdout + result.stderr
    assert states(result) == ["checking", "idle"]
    assert station.status()["message"] == f"Version {NEW} is available."
    assert station.status()["latest"] == {"version": NEW}
    assert (station.head(), station.current(), station.installed(), station.release_dirs()) == before


def test_auto_with_automatic_updates_off_only_reports(station):
    station.conf.write_text(station.conf.read_text().replace("AUTOMATIC_UPDATE=1", 'AUTOMATIC_UPDATE="0"'))
    result = station.run("--auto")
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["message"] == f"Version {NEW} is available."
    assert station.current() == f"releases/{OLD}"


@pytest.mark.parametrize("a,b,greater", [
    ("v1.1.0", "v1.0.0", True), ("v1.0.0", "v1.1.0", False), ("v1.0.0", "v1.0.0", False),
    ("v1.10.0", "v1.9.0", True), ("v2.0.0", "v1.99.99", True), ("v1.0.10", "v1.0.9", True),
    ("v1.0.0", "v1.0.0-rc.1", True), ("v1.0.0-rc.1", "v1.0.0", False), ("v1.0.0-rc.2", "v1.0.0-rc.1", True),
    ("v1.0.0-rc.10", "v1.0.0-rc.9", True), ("v1.0.0-beta", "v1.0.0-alpha", True),
    ("v1.0.0-alpha.1", "v1.0.0-alpha", True), ("v1.0.0-1", "v1.0.0-alpha", False),
    ("v1.1.0", "dev-abcdef0", False), ("dev-abcdef0", "v1.0.0", False), ("v1.1.0", "", False),
])
def test_version_gt(a, b, greater):
    result = sh('sb_version_gt "$1" "$2" && echo yes || echo no', a, b)
    assert result.stdout.strip() == ("yes" if greater else "no"), result.stderr


def test_older_release_is_not_applied(station):
    station.publish("v0.9.0", commit=station.commits[OLD])
    result = station.run(SONGBOOK_LATEST_TAG="v0.9.0")
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["state"] == "idle"
    assert station.status()["message"] == "Up to date."
    assert station.head() == station.commits[OLD]
    assert station.current() == f"releases/{OLD}"


def test_dev_install_auto_only_reports(station, server):
    station.write_dev_installed()
    before = (station.head(), station.current(), station.installed(), station.release_dirs())
    result = station.run("--auto")
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["state"] == "idle"
    assert station.status()["message"] == f"Version {NEW} is available."
    assert (station.head(), station.current(), station.installed(), station.release_dirs()) == before


def test_dev_install_check_only_reports(station):
    station.write_dev_installed()
    result = station.run("--check")
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["message"] == f"Version {NEW} is available."
    assert station.head() == station.commits[OLD]


def test_dev_install_manual_run_updates(station, server):
    station.write_dev_installed()
    result = station.run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["state"] == "updated"
    assert station.installed()["version"] == NEW


@pytest.mark.parametrize("dev", [False, True])
def test_release_without_songbook_system_is_refused(station, server, dev):
    station.tag_release("v1.2.0", without_system=True)
    if dev:
        station.write_dev_installed()
    before = (station.head(), station.current(), station.installed(), station.release_dirs())
    result = station.run(SONGBOOK_LATEST_TAG="v1.2.0")
    assert result.returncode == 1
    status = station.status()
    assert status["state"] == "failed"
    assert "station/bin/songbook-system" in status["message"]
    assert (station.head(), station.current(), station.installed(), station.release_dirs()) == before


def models_stub(station, output: str, code: int = 0) -> str:
    """A stand-in songbook-models that logs each run and prints OUTPUT."""
    stub = station.root / "songbook-models"
    log = posix(station.root / "models.log")
    stub.write_text(f'#!/usr/bin/env bash\necho run >>"{log}"\necho "{output}"\nexit {code}\n', newline="\n")
    stub.chmod(0o755)
    return posix(stub)


def model_runs(station) -> int:
    log = station.root / "models.log"
    return len(log.read_text().splitlines()) if log.exists() else 0


RESTART_SONGBOOK = "skipped (SONGBOOK_SKIP_SYSTEMCTL=1): systemctl restart songbook.service"


@pytest.mark.parametrize("args,latest", [(("--auto",), OLD), ((), OLD)])
def test_nightly_or_manual_run_repairs_models_and_restarts_when_a_file_changed(station, args, latest):
    stub = models_stub(station, "songbook-models: model files updated")
    result = station.run(*args, SONGBOOK_MODELS=stub, SONGBOOK_LATEST_TAG=latest)
    assert result.returncode == 0, result.stdout + result.stderr
    assert model_runs(station) == 1
    assert RESTART_SONGBOOK in result.stdout
    assert station.status()["state"] == "idle"


def test_check_with_models_up_to_date_does_not_restart(station):
    stub = models_stub(station, "songbook-models: model files up to date")
    result = station.run("--auto", SONGBOOK_MODELS=stub, SONGBOOK_LATEST_TAG=OLD)
    assert result.returncode == 0, result.stdout + result.stderr
    assert model_runs(station) == 1
    assert RESTART_SONGBOOK not in result.stdout
    assert "model files up to date" in result.stdout


def test_dev_install_nightly_run_repairs_models(station):
    station.write_dev_installed()
    stub = models_stub(station, "songbook-models: model files updated")
    result = station.run("--auto", SONGBOOK_MODELS=stub)
    assert result.returncode == 0, result.stdout + result.stderr
    assert model_runs(station) == 1
    assert station.status()["message"] == f"Version {NEW} is available."


@pytest.mark.parametrize("latest", [OLD, NEW])
def test_check_never_runs_the_model_check(station, latest):
    # The web UI waits on --check; a model download there would hold its request for up to 30 min.
    stub = models_stub(station, "songbook-models: model files updated")
    result = station.run("--check", SONGBOOK_MODELS=stub, SONGBOOK_LATEST_TAG=latest)
    assert result.returncode == 0, result.stdout + result.stderr
    assert model_runs(station) == 0
    assert RESTART_SONGBOOK not in result.stdout
    assert station.status()["state"] == "idle"


def test_model_check_failure_does_not_fail_the_run(station):
    station.write_dev_installed()
    stub = models_stub(station, "songbook-models: the BirdNET+ V3.0 model files are incomplete", code=1)
    result = station.run("--auto", SONGBOOK_MODELS=stub)
    assert result.returncode == 0, result.stdout + result.stderr
    assert model_runs(station) == 1
    assert station.status()["state"] == "idle"
    assert station.status()["message"] == f"Version {NEW} is available."
    assert "model files are incomplete" in result.stdout


def test_full_update(station, server):
    result = station.run(SONGBOOK_RELEASES_URL=server.url + "/releases")
    assert result.returncode == 0, result.stdout + result.stderr
    assert states(result) == ["checking", "updating", "updated"]
    status = station.status()
    assert status["state"] == "updated"
    assert status["message"] == f"Updated to {NEW}."
    assert status["target"] == NEW
    installed = station.installed()
    assert installed["version"] == NEW
    assert installed["commit"] == station.commits[NEW]
    assert installed["installedAt"].endswith("Z")
    assert station.current() == f"releases/{NEW}"
    assert station.head() == station.commits[NEW]
    assert (station.web / "releases" / NEW / "server" / "index.mjs").read_text() == f"// server {NEW}\n"
    assert (station.web / "releases" / NEW / "VERSION").is_file()
    assert station.release_dirs() == {OLD, NEW}, "only the current and previous release are kept"
    # Labels were rebuilt with the new code; the skipped system steps were logged.
    assert "station -m songbook labels" in station.python_log.read_text()
    assert "skipped" in result.stdout and "systemctl" in result.stdout


def test_auto_with_automatic_updates_on_installs(station, server):
    result = station.run("--auto")
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["state"] == "updated"
    assert station.current() == f"releases/{NEW}"


def test_failed_health_check_rolls_back(station, server):
    server.health = station.runs_old_code
    before_installed = station.installed()
    result = station.run()
    assert result.returncode == 1
    assert states(result)[:2] == ["checking", "updating"]
    assert states(result)[-1] == "failed"
    status = station.status()
    assert status["state"] == "failed"
    assert "health check" in status["message"]
    assert f"Rolled back to {OLD}." in status["message"]
    assert "incomplete" not in status["message"]
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]
    assert station.installed() == before_installed


def test_health_needs_two_passes_in_a_row(station, server):
    answers = iter([True, False] * 10)
    server.health = lambda: next(answers)
    result = station.run(SONGBOOK_HEALTH_TRIES="4")
    assert result.returncode == 1
    assert "health check" in station.status()["message"]


def test_health_passes_after_a_slow_start(station, server):
    answers = iter([False, True, True, True, True, True])
    server.health = lambda: next(answers)
    result = station.run(SONGBOOK_HEALTH_TRIES="3")
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["state"] == "updated"


def test_rollback_that_fails_its_health_check_is_reported_incomplete(station):
    result = station.run()  # the health URL never answers, before or after rolling back
    assert result.returncode == 1
    message = station.status()["message"]
    assert "rollback incomplete" in message.lower()
    assert "Rolled back to" not in message
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]


def test_mid_apply_failure_rolls_back(station, server):
    station.fail_labels.write_text(NEW + "\n")
    result = station.run()
    assert result.returncode == 1
    message = station.status()["message"]
    assert station.status()["state"] == "failed"
    assert "labels" in message and f"Rolled back to {OLD}." in message
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]
    # The labels were rebuilt for the old code on the way back.
    assert station.python_log.read_text().splitlines()[-1].endswith(OLD)


def test_rollback_step_failure_still_restores_current(station, server):
    station.fail_labels.write_text("all\n")
    result = station.run()
    assert result.returncode == 1
    message = station.status()["message"]
    assert "rollback incomplete" in message.lower()
    assert "labels" in message
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]
    # Every rollback step still ran: the services were reloaded and restarted after the failure.
    tail = result.stdout[result.stdout.index("Rolling back"):]
    assert "daemon-reload" in tail and "restart songbook.service songbook-web.service" in tail


def test_interrupted_update_rolls_back_to_the_installed_release(station, server):
    station.half_apply(NEW)
    server.health = station.runs_old_code
    result = station.run()
    assert result.returncode == 1
    assert f"Rolled back to {OLD}." in station.status()["message"]
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]
    assert OLD in station.release_dirs()


def test_interrupted_update_restored_even_when_failing_before_any_change(station, server):
    station.half_apply(NEW)
    station.publish(NEW, commit=station.commits[OLD])
    result = station.run()
    assert result.returncode == 1
    assert "doesn't match" in station.status()["message"]
    assert f"Rolled back to {OLD}." in station.status()["message"]
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]


def test_interrupted_update_then_success_keeps_the_installed_release(station, server):
    station.half_apply(NEW)
    result = station.run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.current() == f"releases/{NEW}"
    assert station.release_dirs() == {OLD, NEW}


def test_status_is_refreshed_at_each_step(station, server):
    result = station.run()
    assert result.returncode == 0, result.stdout + result.stderr
    steps = [line for line in result.stdout.splitlines() if line.startswith(f"status: updating - Updating to {NEW}:")]
    for step in ("installing Python packages", "checking the model", "installing the services",
                 "writing labels", "switching the web UI", "restarting", "checking"):
        assert any(step in line for line in steps), step


def test_stopped_updater_rolls_back_from_its_exit_trap(station, server):
    server.health = lambda: False
    proc = subprocess.Popen(
        [BASH, posix(UPDATE)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
        env=bash_env(station.env(SONGBOOK_HEALTH_TRIES="120", SONGBOOK_HEALTH_INTERVAL="0.5")))
    lines = []
    try:
        for line in proc.stdout:
            lines.append(line)
            if line.startswith("Waiting for Songbook"):
                break
        pid = next(ln.split("[", 1)[1].split("]", 1)[0] for ln in lines if ln.startswith("songbook-update["))
        assert station.current() == f"releases/{NEW}"
        server.health = station.runs_old_code
        subprocess.run([BASH, "-c", f"kill -TERM {pid}"], check=True, env=bash_env())
        rest = proc.stdout.read()
        assert proc.wait(timeout=120) != 0
    finally:
        if proc.poll() is None:
            proc.kill()
    status = station.status()
    assert status["state"] == "failed", "".join(lines) + rest
    assert "stopped" in status["message"]
    assert f"Rolled back to {OLD}." in status["message"]
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]


def test_second_signal_does_not_abandon_the_rollback(station, server):
    server.health = lambda: False
    station.slow_labels.write_text(OLD + "\n")
    proc = subprocess.Popen(
        [BASH, posix(UPDATE)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
        env=bash_env(station.env(SONGBOOK_HEALTH_TRIES="120", SONGBOOK_HEALTH_INTERVAL="0.5")))
    lines = []
    try:
        for line in proc.stdout:
            lines.append(line)
            if line.startswith("Waiting for Songbook"):
                break
        pid = next(ln.split("[", 1)[1].split("]", 1)[0] for ln in lines if ln.startswith("songbook-update["))
        server.health = station.runs_old_code
        subprocess.run([BASH, "-c", f"kill -TERM {pid}"], check=True, env=bash_env())
        for line in proc.stdout:
            lines.append(line)
            if "slow-labels-started" in line:
                break
        # A second stop request while the rollback is rebuilding the old labels.
        subprocess.run([BASH, "-c", f"kill -TERM {pid}"], check=True, env=bash_env())
        lines.append(proc.stdout.read())
        proc.wait(timeout=120)
    finally:
        if proc.poll() is None:
            proc.kill()
    status = station.status()
    assert f"Rolled back to {OLD}." in status["message"], "".join(lines)
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]


def test_invalid_installed_version_is_not_used_as_a_path(station, server):
    # installed.json names a version that would leave releases/; a folder exists where it points.
    bogus = station.web / "v1.0.0" / "server"
    bogus.mkdir(parents=True)
    (bogus / "index.mjs").write_text("// not a release\n")
    data = station.installed()
    data["version"] = "../v1.0.0"
    (station.web / "installed.json").write_text(json.dumps(data))
    server.health = station.runs_old_code
    result = station.run()
    assert result.returncode == 1
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]


def test_a_single_health_try_still_works(station, server):
    result = station.run(SONGBOOK_HEALTH_TRIES="1")
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["state"] == "updated"


def test_lock_that_cannot_be_opened_is_an_error(station):
    result = station.run("--check", SONGBOOK_LOCK=posix(station.root / "no" / "such" / "dir" / "x.lock"))
    assert result.returncode == 1
    assert station.status()["state"] == "failed"
    assert "lock" in station.status()["message"]


def test_commit_mismatch_fails_without_changes(station):
    station.publish(NEW, commit=station.commits[OLD])
    result = station.run()
    assert result.returncode == 1
    assert station.status()["state"] == "failed"
    assert "commit" in station.status()["message"]
    assert station.current() == f"releases/{OLD}"
    assert station.head() == station.commits[OLD]


def test_bad_checksum_fails_and_leaves_no_partial_release(station):
    station.publish(NEW, sha="0" * 64)
    result = station.run()
    assert result.returncode == 1
    assert station.status()["state"] == "failed"
    assert "SHA-256" in station.status()["message"]
    assert station.current() == f"releases/{OLD}"
    assert station.release_dirs() == {"v0.9.0", OLD}


def test_bundle_without_server_fails(station):
    station.publish(NEW, with_server=False)
    result = station.run()
    assert result.returncode == 1
    assert "server/index.mjs" in station.status()["message"]
    assert station.release_dirs() == {"v0.9.0", OLD}


def test_missing_manifest_fails(station):
    result = station.run("--check", SONGBOOK_LATEST_TAG="v9.9.9")
    assert result.returncode == 1
    assert station.status()["state"] == "failed"
    assert "v9.9.9" in station.status()["message"]


def test_second_run_while_locked_exits_quietly(station):
    station.run("--check", SONGBOOK_LATEST_TAG=OLD)
    before = (station.web / "update-status.json").read_bytes()
    holder = subprocess.Popen(
        [BASH, "-c", f'source "{posix(LIB)}"; sb_lock "$1" || exit 3; echo locked; exec sleep 30', "bash",
         posix(station.lock)],
        stdout=subprocess.PIPE, text=True, env=bash_env())
    try:
        assert holder.stdout.readline().strip() == "locked"
        result = station.run()
        assert result.returncode == 0, result.stdout + result.stderr
        assert "already running" in (result.stdout + result.stderr)
        assert (station.web / "update-status.json").read_bytes() == before
        assert station.current() == f"releases/{OLD}"
    finally:
        holder.kill()
        holder.wait()


def test_stale_mkdir_lock_is_taken_over(station):
    if have("flock"):
        pytest.skip("flock present: the mkdir lock isn't used")
    lockdir = Path(str(station.lock) + ".d")
    lockdir.mkdir()
    (lockdir / "pid").write_text("999999\n")
    result = station.run("--check", SONGBOOK_LATEST_TAG=OLD)
    assert result.returncode == 0, result.stdout + result.stderr
    assert station.status()["state"] == "idle"
    assert not lockdir.exists()


def test_rejects_unknown_option(station):
    result = station.run("--bogus")
    assert result.returncode == 2


# -- songbook-package ------------------------------------------------------------------------------
def test_package_builds_bundle_and_manifest(tmp_path):
    repo = tmp_path / "repo"
    build = repo / "web-ui" / ".output"
    (build / "server").mkdir(parents=True)
    (build / "server" / "index.mjs").write_text("// server\n")
    (build / "public").mkdir()
    (build / "public" / "a.txt").write_text("a\n")
    (repo / "dist").mkdir()
    (repo / "dist" / "stale.txt").write_text("old\n")

    result = subprocess.run(
        [BASH, posix(PACKAGE), "v2.3.4"], capture_output=True, text=True, cwd=repo,
        env=bash_env({"SONGBOOK_PACKAGE_SKIP_BUILD": "1", "GITHUB_SHA": "f" * 40}), timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr

    dist = repo / "dist"
    assert sorted(p.name for p in dist.iterdir()) == ["release.json", "songbook-web-v2.3.4.tar.gz"]
    tarball = dist / "songbook-web-v2.3.4.tar.gz"
    manifest = json.loads((dist / "release.json").read_text(encoding="utf-8"))
    assert manifest == {
        "version": "v2.3.4",
        "commit": "f" * 40,
        "bundle": "songbook-web-v2.3.4.tar.gz",
        "sha256": hashlib.sha256(tarball.read_bytes()).hexdigest(),
    }
    with tarfile.open(tarball) as tar:
        names = {n.rstrip("/") for n in tar.getnames()}
        version = tar.extractfile("songbook-web-v2.3.4/VERSION").read().decode()
    top = "songbook-web-v2.3.4"
    assert {f"{top}/server/index.mjs", f"{top}/public/a.txt", f"{top}/VERSION"} <= names
    assert version == "v2.3.4\n"


def test_package_refuses_incomplete_build(tmp_path):
    repo = tmp_path / "repo"
    (repo / "web-ui" / ".output" / "public").mkdir(parents=True)
    result = subprocess.run(
        [BASH, posix(PACKAGE), "v2.3.4"], capture_output=True, text=True, cwd=repo,
        env=bash_env({"SONGBOOK_PACKAGE_SKIP_BUILD": "1", "GITHUB_SHA": "f" * 40}), timeout=60)
    assert result.returncode != 0
    assert "server/index.mjs" in result.stderr
    assert not (repo / "dist" / "release.json").exists()


@pytest.mark.parametrize("tag", ["", "1.2.3", "v1.2", "v1.2.3/../x"])
def test_package_rejects_bad_tags(tmp_path, tag):
    result = subprocess.run([BASH, posix(PACKAGE), tag], capture_output=True, text=True, cwd=tmp_path,
                            env=bash_env({"SONGBOOK_PACKAGE_SKIP_BUILD": "1"}), timeout=30)
    assert result.returncode == 2


def test_package_check_accepts_only_this_release(tmp_path):
    repo = tmp_path / "repo"
    (repo / "web-ui" / ".output" / "server").mkdir(parents=True)
    (repo / "web-ui" / ".output" / "server" / "index.mjs").write_text("// server\n")

    def package(*args, commit="f" * 40):
        return subprocess.run(
            [BASH, posix(PACKAGE), *args], capture_output=True, text=True, cwd=repo,
            env=bash_env({"SONGBOOK_PACKAGE_SKIP_BUILD": "1", "GITHUB_SHA": commit}), timeout=60)

    assert package("--check", "v2.3.4").returncode == 1  # nothing built yet
    assert package("v2.3.4").returncode == 0
    result = package("--check", "v2.3.4")
    assert result.returncode == 0, result.stdout + result.stderr
    assert package("--check", "v2.3.5").returncode == 1
    assert package("--check", "v2.3.4", commit="e" * 40).returncode == 1
    with open(repo / "dist" / "songbook-web-v2.3.4.tar.gz", "ab") as bundle:
        bundle.write(b"x")
    result = package("--check", "v2.3.4")
    assert result.returncode == 1
    assert "sha256" in result.stderr


def test_releaserc_calls_the_packager():
    releaserc = json.loads((BIN.parent.parent / ".releaserc.json").read_text(encoding="utf-8"))
    execs = [p[1] for p in releaserc["plugins"] if isinstance(p, list) and p[0] == "@semantic-release/exec"]
    assert execs and execs[0]["prepareCmd"] == "bash station/bin/songbook-package --check v${nextRelease.version}"


def test_scripts_pass_bash_syntax_check():
    for script in (UPDATE, PACKAGE, LIB):
        result = subprocess.run([BASH, "-n", posix(script)], capture_output=True, text=True)
        assert result.returncode == 0, f"{script.name}: {result.stderr}"
    assert os.access(UPDATE, os.F_OK) and os.access(PACKAGE, os.F_OK)
