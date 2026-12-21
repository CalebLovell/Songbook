"""Tests for station/bridge/songbook-bridge: go switch, checks, install, import, switch, watch, fall back.

The job runs against a scratch root (BRIDGE_ROOT): a fake legacy station under home/<user>, with
every outside command (systemctl, curl, apt-get, sudo, getconf, python3, df, git, chown, visudo,
journalctl, sleep) a stand-in on PATH that logs its call to calls.log.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import time
from pathlib import Path

import pytest

from tests.shell_helpers import STATION, bash_env, find_bash, posix

BASH = find_bash()
pytestmark = pytest.mark.skipif(BASH is None, reason="bash not available")

BRIDGE = STATION / "bridge" / "songbook-bridge"
REPO = "example/songbook-v3"
TAG = "v3.0.0"
COMMIT = "c0ffee" + "0" * 34
SWITCH_URL = "https://raw.githubusercontent.com/example/switch/main/bridge.json"

# As the legacy installer writes them: a #birdnet marker line before each job.
LEGACY_CRONTAB = (
    "# /etc/crontab: system-wide crontab\n"
    "SHELL=/bin/sh\n"
    "17 *\t* * *\troot\tcd / && run-parts --report /etc/cron.hourly\n"
    "#birdnet\n"
    "*/5 * * * * $USER /usr/local/bin/disk_check.sh >/dev/null 2>&1\n"
    "#birdnet\n"
    "@reboot $USER /usr/local/bin/cleanup.sh >/dev/null 2>&1\n"
    "#\n"
)
LEGACY_UNITS = {
    "birdnet_recording.service": "enabled active",
    "custom_recording.service": "disabled inactive",
    "birdnet_analysis.service": "enabled active",
    "birdnet_web_ui.service": "enabled active",
    "birdnet_update.timer": "enabled active",
    "birdnet_update.service": "static inactive",
    "birdnet_update_now.service": "static inactive",
}
V3_UNITS = ("songbook.service", "songbook-web.service", "songbook-update.timer")
MOUNT_UNIT = "home-pi-songbook\\x2ddata-incoming.mount"
# One recording, as songbook/pipeline.py logs it ("%s: %d windows, ..., overlap %g, %.1f s").
ANALYSED = "INFO pipeline: 2026-12-20-birdnet-02:01:00.wav: 3 windows, 0 detections, 0 saved, " \
           "0 voice windows masked, overlap 0, {:.1f} s\n"

STUBS = {
    # Stateful: FAKE_UNITS/<unit> holds "<enabled> <active>". A unit with no file reads as active,
    # and as not found to is-enabled. FAKE_INACTIVE always reads as inactive; FAKE_FAIL_START's
    # units fail to start. FAKE_SYSTEMCTL_KILL: the first call containing it kills the bridge
    # outright (SIGKILL, as a power cut would) before it takes effect.
    "systemctl": r'''
log "systemctl $*"
if [[ -n ${FAKE_SYSTEMCTL_KILL:-} && "systemctl $*" == *"$FAKE_SYSTEMCTL_KILL"* ]]; then
    kill -KILL "$PPID"
    exit 0
fi
words=()
now=0
quiet=0
for a in "$@"; do
    case $a in
        --now) now=1 ;;
        --quiet) quiet=1 ;;
        --*) ;;
        *) words+=("$a") ;;
    esac
done
cmd=${words[0]:-}
units=("${words[@]:1}")
file() { printf '%s/%s' "$FAKE_UNITS" "${1//\\/%5c}"; }
if [[ $cmd == is-active && -n ${FAKE_SYSTEMCTL_PAUSE:-} ]]; then
    echo "$PPID" >"$FAKE_SYSTEMCTL_PAUSE"
    /usr/bin/sleep 3
fi
((quiet)) && exec >/dev/null
case $cmd in
    is-active)
        for unit in "${units[@]}"; do
            [[ " ${FAKE_INACTIVE:-} " == *" ${unit%.service} "* ]] && { echo inactive; exit 3; }
            if [[ -f $(file "$unit") ]]; then
                read -r _ active <"$(file "$unit")"
                [[ $active == active ]] || { echo "$active"; exit 3; }
            fi
        done
        echo active ;;
    is-enabled)
        [[ -f $(file "${units[0]}") ]] || { echo "Failed to get unit file state for ${units[0]}" >&2; exit 1; }
        read -r enabled _ <"$(file "${units[0]}")"
        echo "$enabled"
        [[ $enabled == enabled ]] ;;
    enable | disable | start | stop)
        for unit in "${units[@]}"; do
            [[ $cmd == start && " ${FAKE_FAIL_START:-} " == *" $unit "* ]] && exit 1
            enabled=disabled active=inactive
            [[ -f $(file "$unit") ]] && read -r enabled active <"$(file "$unit")"
            case $cmd in
                enable) enabled=enabled; ((now)) && active=active ;;
                disable) enabled=disabled; ((now)) && active=inactive ;;
                start) active=active ;;
                stop) active=inactive ;;
            esac
            echo "$enabled $active" >"$(file "$unit")"
            # FAKE_STALE_INCOMING: a recording V3 left waiting for 10 minutes.
            if [[ $cmd == start && $unit == songbook.service && -n ${FAKE_STALE_INCOMING:-} ]]; then
                mkdir -p "$(dirname "$FAKE_STALE_INCOMING")"
                touch -d '10 minutes ago' "$FAKE_STALE_INCOMING"
            fi
        done ;;
esac
exit 0
''',
    "visudo": r'''
log "visudo $*"
exit "${FAKE_VISUDO_RC:-0}"
''',
    # The songbook journal: FAKE_JOURNAL's lines, else one recording analysed in 4.2 s, in the line
    # songbook/pipeline.py logs per recording, as `journalctl -o cat` shows it.
    "journalctl": r'''
log "journalctl $*"
if [[ -n ${FAKE_JOURNAL:-} ]]; then
    cat -- "$FAKE_JOURNAL"
else
    printf '%s' "INFO pipeline: 2026-12-20-birdnet-02:00:00.wav: 3 windows, 1 detections, 1 saved, "
    echo "0 voice windows masked, overlap 0, 4.2 s"
fi
''',
    # The watch's clock: returns at once. FAKE_POWER_CUT_AT=N kills the bridge outright (SIGKILL, as
    # a power cut would) at its Nth sleep; FAKE_SLEEP_PAUSE reports the bridge's pid and waits.
    "sleep": r'''
log "sleep $*"
n=$(grep -c '^sleep' "$CALLS")
if [[ -n ${FAKE_POWER_CUT_AT:-} ]] && ((n >= FAKE_POWER_CUT_AT)); then
    kill -KILL "$PPID"
    exit 0
fi
if [[ -n ${FAKE_SLEEP_PAUSE:-} ]]; then
    echo "$PPID" >"$FAKE_SLEEP_PAUSE"
    /usr/bin/sleep 3
fi
exit 0
''',
    "apt-get": r'''
log "apt-get $*"
exit "${FAKE_APT_RC:-0}"
''',
    "getconf": r'''
log "getconf $*"
echo "${FAKE_BITS:-64}"
''',
    "chown": r'''
log "chown $*"
''',
    "df": r'''
log "df $*"
[[ -z ${FAKE_DF_RC:-} ]] || exit "$FAKE_DF_RC"
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n'
printf '/dev/root 30000000 1000 %s 1%% /\n' "${FAKE_DF_AVAIL_KB:-20000000}"
''',
    "sudo": r'''
log "sudo $*"
target=root
while (($#)); do
    case $1 in
        -u) target=$2; shift 2 ;;
        --) shift; break ;;
        -*) shift ;;
        *) break ;;
    esac
done
[[ $target == root ]] || export HOME="$BRIDGE_ROOT/home/$target"
exec "$@"
''',
    "curl": r'''
log "curl $*"
url=${*: -1}
case $url in
    file://*) cat -- "${url#file://}" ;;
    http://127.0.0.1/)
        # FAKE_WEB_FAIL_AT: the checks (1, 2, ...) at which the web UI doesn't answer.
        n=$(grep -c '^curl .*http://127.0.0.1/$' "$CALLS")
        [[ " ${FAKE_WEB_FAIL_AT:-} " == *" $n "* ]] && exit 7
        exit "${FAKE_WEB_RC:-0}" ;;
    */bridge.json)
        [[ -f $FAKE_SWITCH ]] || exit 22
        cat -- "$FAKE_SWITCH" ;;
    https://github.com/*/releases/download/*)
        rest=${url#https://github.com/*/releases/download/}
        [[ -f $FAKE_RELEASES/$rest ]] || exit 22
        cat -- "$FAKE_RELEASES/$rest" ;;
    *) exit 22 ;;
esac
''',
    "git": r'''
log "git $*"
dir=.
if [[ $1 == -C ]]; then dir=$2; shift 2; fi
case $1 in
    init) mkdir -p "${@: -1}/.git" ;;
    remote)
        case $2 in
            add) echo "$4" >"$dir/.git/origin" ;;
            get-url) cat "$dir/.git/origin" ;;
        esac ;;
    fetch) [[ -z ${FAKE_GIT_FAIL:-} ]] || exit 1 ;;
    checkout) cp -r "$FAKE_CHECKOUT/." "$dir/" ;;
    rev-parse) echo "${FAKE_HEAD:-$FAKE_COMMIT}" ;;
esac
''',
    # The version check runs the stand-in; everything else (JSON, sqlite) goes to a real Python.
    "python3": r'''
log "python3 $*"
if [[ $1 == -m && $2 == venv ]]; then
    mkdir -p "$3/bin"
    cp -- "$FAKE_VENV_PYTHON" "$3/bin/python"
    chmod +x "$3/bin/python"
    exit 0
fi
if [[ $* == *version_info* ]]; then
    exit "${FAKE_PY_OLD:-0}"
fi
exec "$REAL_PYTHON" "$@"
''',
}


def make_bundle(path: Path, tag: str) -> str:
    """A web UI release tarball (one top folder, as songbook-package makes); returns its sha256."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for name, text in {"server/index.mjs": "// server\n", "VERSION": f"{tag}\n"}.items():
            data = text.encode()
            info = tarfile.TarInfo(f"songbook-web-{tag}/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    path.write_bytes(buf.getvalue())
    return hashlib.sha256(buf.getvalue()).hexdigest()


def tree_digest(folder: Path) -> dict[str, str]:
    """Every file under FOLDER with its content hash and mtime, to prove nothing changed."""
    out = {}
    for p in sorted(folder.rglob("*")):
        if p.is_file():
            digest = hashlib.sha256(p.read_bytes()).hexdigest()
            out[p.relative_to(folder).as_posix()] = f"{digest} {p.stat().st_mtime_ns}"
    return out


class Station:
    def __init__(self, tmp: Path, user: str = "pi") -> None:
        self.tmp = tmp
        self.user = user
        self.root = tmp / "root"
        self.home = self.root / "home" / user
        self.calls = tmp / "calls.log"
        self.fakebin = tmp / "fakebin"
        self.releases = tmp / "releases"
        self.switch = tmp / "switch.json"
        self.pin = tmp / "bridge-release.json"
        self.checkout = tmp / "checkout"
        self.units = tmp / "units"
        self.venv_python = tmp / "venv-python"
        self.extra_env: dict[str, str] = {}

        # The legacy station.
        conf = self.root / "etc" / "birdnet" / "birdnet.conf"
        conf.parent.mkdir(parents=True)
        conf.write_text(f'SITE_NAME="Test"\nBIRDNET_USER={user}\nRECS_DIR=/home/{user}/BirdSongs\n', newline="\n")
        scripts = self.home / "BirdNET-Pi" / "scripts"
        scripts.mkdir(parents=True)
        with sqlite3.connect(scripts / "birds.db") as db:
            db.execute("CREATE TABLE detections (Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT)")
            db.execute("INSERT INTO detections VALUES "
                       "('2026-12-19', '23:59:00', 'Turdus migratorius', 'American Robin')")
        db.close()
        clip = self.home / "BirdSongs" / "Extracted" / "By_Date" / "2026-12-19" / "American_Robin" / "a.mp3"
        clip.parent.mkdir(parents=True)
        clip.write_bytes(b"mp3")
        self.stream = self.home / "BirdSongs" / "StreamData"
        self.stream.mkdir(parents=True)
        (self.stream / "analyzing_now.txt").write_text("/home/x/BirdSongs/StreamData/rec.wav")
        web = self.home / "BirdNET-Pi-web"
        web.mkdir()
        (web / "update-status.json").write_text(json.dumps({"state": "idle", "message": "Up to date."}))
        (self.root / "proc").mkdir()
        self.set_memory_kb(948056)
        (self.root / "run" / "systemd" / "system").mkdir(parents=True)
        node = self.root / "opt" / "songbook-node" / "bin" / "node"
        node.parent.mkdir(parents=True)
        node.write_text("#!/bin/bash\necho v22.12.0\n", newline="\n")
        node.chmod(0o755)
        self.crontab = self.root / "etc" / "crontab"
        self.crontab.write_bytes(LEGACY_CRONTAB.replace("$USER", user).encode())
        self.units.mkdir()
        for unit, state in LEGACY_UNITS.items():
            (self.units / unit).write_text(state + "\n", newline="\n")
        # The V3 venv's python: logs, and stands in for import-legacy (a full import writes
        # songbook.db). FAKE_PIP_FAIL fails pip, FAKE_IMPORT_FAIL the full import, FAKE_TOPUP_FAIL
        # the top-up; FAKE_IMPORT_POWER_CUT and FAKE_TOPUP_POWER_CUT kill the bridge outright in
        # them; FAKE_TOPUP_PAUSE reports the bridge's pid there and waits a moment.
        self.venv_python.write_text(
            '#!/bin/bash\necho "venv-python $*" >>"$CALLS"\n'
            'if [[ $* == *pip* ]]; then [[ -z ${FAKE_PIP_FAIL:-} ]]; exit; fi\n'
            'if [[ $* == *import-legacy* ]]; then\n'
            '    echo "import-legacy in ${PWD##*/home/} with ${SONGBOOK_CONF:-}" >>"$CALLS"\n'
            '    if [[ $* == *--top-up* ]]; then\n'
            '        [[ -z ${FAKE_TOPUP_POWER_CUT:-} ]] || { kill -KILL "$PPID"; exit 0; }\n'
            '        if [[ -n ${FAKE_TOPUP_PAUSE:-} ]]; then echo "$PPID" >"$FAKE_TOPUP_PAUSE"; /usr/bin/sleep 3; fi\n'
            '        [[ -z ${FAKE_TOPUP_FAIL:-} ]]; exit\n'
            '    fi\n'
            '    [[ -z ${FAKE_IMPORT_FAIL:-} ]] || exit 1\n'
            '    [[ -z ${FAKE_IMPORT_POWER_CUT:-} ]] || { kill -KILL "$PPID"; exit 0; }\n'
            '    mkdir -p "$HOME/songbook-data" && echo db >"$HOME/songbook-data/songbook.db"\n'
            'fi\n', newline="\n")

        # What `git checkout` puts in ~/songbook: the real songbook-system and its templates, and a
        # stand-in songbook-models that only logs.
        cbin = self.checkout / "station" / "bin"
        cbin.mkdir(parents=True)
        for name in ("songbook-system", "songbook-lib.sh"):
            shutil.copy(STATION / "bin" / name, cbin / name)
        shutil.copytree(STATION / "system", self.checkout / "station" / "system")
        shutil.copy(STATION / "requirements.txt", self.checkout / "station" / "requirements.txt")
        # FAKE_MODELS_PAUSE: write the bridge's pid (this stand-in's parent) there, then wait a moment.
        (cbin / "songbook-models").write_text(
            f'#!/bin/bash\necho "songbook-models $*" >>"{posix(self.calls)}"\n'
            'if [[ -n ${FAKE_MODELS_PAUSE:-} ]]; then echo "$PPID" >"$FAKE_MODELS_PAUSE"; /usr/bin/sleep 3; fi\n',
            newline="\n")
        (cbin / "songbook-models").chmod(0o755)

        # The V3 release and the go switch.
        (self.releases / TAG).mkdir(parents=True)
        bundle = f"songbook-web-{TAG}.tar.gz"
        sha = make_bundle(self.releases / TAG / bundle, TAG)
        self.write_pin(sha256=sha)
        self.set_switch({"migrate": True})

        self.fakebin.mkdir()
        for name, body in STUBS.items():
            (self.fakebin / name).write_text(
                "#!/bin/bash\n"
                'log() { printf "%s\\n" "$*" >>"$CALLS"; }\n' + body.lstrip("\n"), newline="\n")
            (self.fakebin / name).chmod(0o755)

    # -- setup -----------------------------------------------------------------------------------
    def write_pin(self, **changes: str) -> None:
        pin = {"repo": REPO, "tag": TAG, "commit": COMMIT, "bundle": f"songbook-web-{TAG}.tar.gz",
               "switch_repo": "example/switch"}
        if self.pin.exists():
            pin.update(json.loads(self.pin.read_text()))
        pin.update(changes)
        self.pin.write_text(json.dumps(pin))

    def set_switch(self, value) -> None:
        if value is None:
            self.switch.unlink(missing_ok=True)
        else:
            self.switch.write_text(json.dumps(value))

    def set_memory_kb(self, kb: int) -> None:
        (self.root / "proc" / "meminfo").write_text(f"MemTotal:       {kb} kB\nMemFree:          1000 kB\n")

    # -- running ---------------------------------------------------------------------------------
    def env(self, **extra: str) -> dict:
        env = {
            "PATH": f"{posix(self.fakebin)}:/usr/bin:/bin",
            "BRIDGE_ROOT": posix(self.root),
            "BRIDGE_RELEASE_FILE": posix(self.pin),
            "BRIDGE_NOW": "02:00",
            "CALLS": posix(self.calls),
            "FAKE_SWITCH": posix(self.switch),
            "FAKE_RELEASES": posix(self.releases),
            "FAKE_CHECKOUT": posix(self.checkout),
            "FAKE_COMMIT": COMMIT,
            "FAKE_UNITS": posix(self.units),
            "FAKE_VENV_PYTHON": posix(self.venv_python),
            "REAL_PYTHON": posix(Path(sys.executable)),
            "MSYS": "winsymlinks:sys",
        }
        env.update(self.extra_env)
        env.update(extra)
        return env

    def run(self, *args: str, **extra: str) -> subprocess.CompletedProcess:
        return subprocess.run([BASH, posix(BRIDGE), *(args or ("run",))], capture_output=True, text=True,
                              encoding="utf-8", env=bash_env(self.env(**extra)), timeout=180)

    def calls_made(self) -> list[str]:
        return self.calls.read_text(encoding="utf-8").splitlines() if self.calls.exists() else []

    def clear_calls(self) -> None:
        self.calls.unlink(missing_ok=True)

    @property
    def state_file(self) -> Path:
        return self.home / "BirdSongs" / "Songbook-data" / "bridge-state.json"

    def state(self) -> dict:
        return json.loads(self.state_file.read_text(encoding="utf-8"))

    def update_status(self) -> dict:
        return json.loads((self.home / "BirdNET-Pi-web" / "update-status.json").read_text(encoding="utf-8"))

    def legacy_digest(self) -> dict:
        return {name: tree_digest(self.home / name) for name in ("BirdNET-Pi", "BirdSongs/Extracted")} | {
            "etc": tree_digest(self.root / "etc" / "birdnet")}

    def unit_states(self) -> dict[str, str]:
        """Every unit the systemctl stand-in knows, as "<enabled> <active>"."""
        return {f.name.replace("%5c", "\\"): f.read_text().strip() for f in sorted(self.units.iterdir())}

    def set_journal(self, text: str) -> None:
        journal = self.tmp / "journal.txt"
        journal.write_text(text, newline="\n")
        self.extra_env["FAKE_JOURNAL"] = posix(journal)


@pytest.fixture
def station(tmp_path):
    return Station(tmp_path)


def v3_paths(st: Station) -> list[Path]:
    return [st.home / "songbook", st.home / "songbook-data", st.home / "songbook-web", st.root / "etc" / "songbook"]


def assert_legacy_units_untouched(st: Station) -> None:
    for call in st.calls_made():
        if call.startswith("systemctl"):
            assert call.split()[1] == "is-active", call


# --- the go switch and the window -------------------------------------------------------------

def test_waits_without_go(station):
    station.set_switch({"migrate": False})
    result = station.run()
    assert result.returncode == 0, result.stderr
    assert station.state()["phase"] == "waiting"
    assert not any(c.startswith("apt-get") for c in station.calls_made())
    status = station.update_status()
    assert status["bridge"]["state"] == "waiting"
    assert status["state"] == "idle" and status["message"] == "Up to date."


@pytest.mark.parametrize("switch", [None, {"migrate": "true"}, {"migrate": 1}, [True], "yes"])
def test_anything_but_migrate_true_waits(station, switch):
    station.set_switch(switch)
    assert station.run().returncode == 0
    assert station.state()["phase"] == "waiting"
    assert not (station.home / "songbook").exists()


def test_switch_url_comes_from_the_pin_and_can_be_overridden(station):
    station.set_switch({"migrate": False})
    station.run()
    assert any(SWITCH_URL in c for c in station.calls_made())
    station.clear_calls()
    station.run(BRIDGE_SWITCH_URL="https://example.invalid/other/bridge.json")
    assert any("https://example.invalid/other/bridge.json" in c for c in station.calls_made())


@pytest.mark.parametrize("now", ["12:00", "00:59", "05:00", "23:30"])
def test_outside_window_does_nothing(station, now):
    result = station.run(BRIDGE_NOW=now)
    assert result.returncode == 0, result.stderr
    assert station.calls_made() == []
    assert not station.state_file.exists()


def test_manual_skips_switch_and_window(station):
    station.set_switch({"migrate": False})
    result = station.run("manual", BRIDGE_NOW="12:00")
    assert result.returncode == 0, result.stderr
    assert station.state()["phase"] == "migrated", station.state()
    assert not any("bridge.json" in c for c in station.calls_made())


# --- checks -------------------------------------------------------------------------------------

@pytest.mark.parametrize("setup, reason", [
    ({"FAKE_BITS": "32"}, "32-bit"),
    ({"FAKE_PY_OLD": "1"}, "python"),
    ({"memory": 700000}, "memory"),
])
def test_permanent_reasons_stop_for_good(station, setup, reason):
    if "memory" in setup:
        station.set_memory_kb(setup.pop("memory"))
    result = station.run(**setup)
    assert result.returncode == 0, result.stderr
    state = station.state()
    assert state["phase"] == "skipped-permanent"
    assert state["result"] == "skipped"
    assert state["reason"] == reason
    assert station.update_status()["bridge"]["state"] == "skipped-permanent"
    assert not any(c.startswith("apt-get") for c in station.calls_made())

    station.clear_calls()
    station.set_memory_kb(948056)
    assert station.run().returncode == 0
    assert station.calls_made() == []
    assert station.state()["phase"] == "skipped-permanent"


def test_32_bit_is_permanent(station):
    station.run(FAKE_BITS="32")
    assert station.state()["phase"] == "skipped-permanent"
    station.clear_calls()
    station.run()
    station.run("manual")
    assert station.calls_made() == []


def test_low_disk_skips_for_now(station):
    # 2 GB plus the database: just under is not enough.
    result = station.run(FAKE_DF_AVAIL_KB=str(2 * 1024 * 1024))
    assert result.returncode == 0, result.stderr
    state = station.state()
    assert state["phase"] == "skipped"
    assert state["reason"] == "disk"
    assert not (station.home / "songbook").exists()

    result = station.run()
    assert result.returncode == 0, result.stderr
    assert station.state()["phase"] == "migrated"


@pytest.mark.parametrize("setup, reason", [
    ({"FAKE_INACTIVE": "birdnet_analysis"}, "legacy-not-analysing"),
    ({"stale": True}, "legacy-not-analysing"),
    ({"corrupt": True}, "database"),
    ({"no_systemd": True}, "systemd"),
])
def test_temporary_reasons_skip_for_now(station, setup, reason):
    if setup.pop("stale", False):
        old = time.time() - 11 * 60
        os.utime(station.stream / "analyzing_now.txt", (old, old))
    if setup.pop("corrupt", False):
        (station.home / "BirdNET-Pi" / "scripts" / "birds.db").write_bytes(b"not a database at all" * 100)
    if setup.pop("no_systemd", False):
        shutil.rmtree(station.root / "run" / "systemd")
    result = station.run(**setup)
    assert result.returncode == 0, result.stderr
    assert station.state()["phase"] == "skipped"
    assert station.state()["reason"] == reason
    assert not (station.home / "songbook").exists()


def test_recent_analysis_json_counts_as_proof(station):
    old = time.time() - 11 * 60
    os.utime(station.stream / "analyzing_now.txt", (old, old))
    (station.stream / "2026-12-20-birdnet-01-59-00.wav.json").write_text("{}")
    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated"


def test_bundle_sha_mismatch_aborts_before_install(station):
    station.write_pin(sha256="f" * 64)
    result = station.run()
    assert result.returncode == 0, result.stderr
    state = station.state()
    assert state["phase"] == "skipped"
    assert state["reason"] == "bundle"
    calls = station.calls_made()
    assert not any(c.startswith(("apt-get", "git", "venv-python")) for c in calls)
    for path in v3_paths(station):
        assert not path.exists(), path


def test_foreign_v3_folder_is_left_alone(station):
    mine = station.home / "songbook"
    mine.mkdir()
    (mine / "notes.txt").write_text("someone else's")
    assert station.run().returncode == 0
    assert station.state()["phase"] == "skipped"
    assert station.state()["reason"] == "v3-exists"
    assert (mine / "notes.txt").read_text() == "someone else's"


# --- install ------------------------------------------------------------------------------------

def test_paths_follow_birdnet_user(tmp_path):
    st = Station(tmp_path, user="globalist")
    result = st.run()
    assert result.returncode == 0, result.stdout + result.stderr
    assert st.state()["phase"] == "migrated", st.state()
    assert [p.name for p in (st.root / "home").iterdir()] == ["globalist"]
    assert (st.home / "songbook" / ".venv" / "bin" / "python").is_file()
    assert (st.home / "songbook-web" / "releases" / TAG / "server" / "index.mjs").is_file()
    assert json.loads((st.home / "songbook-web" / "installed.json").read_text())["commit"] == COMMIT
    assert (st.home / "songbook-data").is_dir()
    assert (st.root / "etc" / "songbook").is_dir()
    units = st.home / "BirdSongs" / "Songbook-data" / "bridge-units"
    service = (units / "systemd" / "songbook.service").read_text()
    assert "User=globalist" in service and "/home/globalist/songbook" in service
    assert "globalist ALL=(root)" in (units / "sudoers.d" / "songbook").read_text()
    for call in st.calls_made():
        if call.startswith("sudo") and " -u " in call:
            assert " -u globalist " in call, call
    assert "/home/pi" not in "\n".join(st.calls_made())
    installed = (st.root / "etc" / "systemd" / "system" / "songbook.service").read_text()
    assert "User=globalist" in installed
    assert "home-globalist-songbook\\x2ddata-incoming.mount" in st.unit_states()


def test_user_defaults_to_the_owner_of_birdnet_pi(tmp_path):
    st = Station(tmp_path, user="songbird")
    (st.root / "etc" / "birdnet" / "birdnet.conf").write_text('SITE_NAME="Test"\n', newline="\n")
    st.set_switch({"migrate": False})
    assert st.run().returncode == 0
    assert st.state()["phase"] == "waiting"


def test_install_runs_v3_steps_in_order(station):
    assert station.run().returncode == 0
    calls = station.calls_made()

    def first(prefix: str) -> int:
        return next(i for i, c in enumerate(calls) if prefix in c)

    order = [first("apt-get update"), first("git -C"), first("venv-python -m pip install -q -r"),
             first("songbook-models"), first("curl -fsSL --retry 3 --connect-timeout 20 --max-time 1800 -- file://")]
    assert order == sorted(order)
    assert station.state()["result"] == "ok"
    assert station.update_status()["bridge"] == {"state": "migrated", "message": "Upgraded to Songbook V3."}


def test_fresh_install_layout_finds_birds_db_under_station(station):
    """Stations installed after the station/ move keep birds.db in BirdNET-Pi/station/scripts."""
    legacy = station.home / "BirdNET-Pi"
    (legacy / "station").mkdir()
    shutil.move(str(legacy / "scripts"), str(legacy / "station" / "scripts"))
    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated", station.state()


def test_install_failure_removes_v3_paths(station):
    before = station.legacy_digest()
    result = station.run(FAKE_PIP_FAIL="1")
    assert result.returncode == 0, result.stderr
    state = station.state()
    assert state["phase"] == "failed"
    assert state["result"] == "failed"
    assert state["reason"] == "python"
    for path in v3_paths(station):
        assert not path.exists(), path
    assert_legacy_units_untouched(station)
    assert station.legacy_digest() == before
    assert station.update_status()["bridge"]["state"] == "failed"


def test_wrong_commit_fails_and_cleans_up(station):
    result = station.run(FAKE_HEAD="f" * 40)
    assert result.returncode == 0, result.stderr
    assert station.state()["phase"] == "failed"
    assert station.state()["reason"] == "code"
    assert not (station.home / "songbook").exists()


def test_failed_install_retries_next_night(station):
    station.run(FAKE_APT_RC="100")
    assert station.state()["phase"] == "failed"
    assert station.state()["reason"] == "packages"
    assert station.state()["attempts"] == 1
    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated"


def test_three_failures_stop_for_good(station):
    for attempt in (1, 2):
        station.clear_calls()
        assert station.run(FAKE_APT_RC="100").returncode == 0
        assert any(c.startswith("apt-get") for c in station.calls_made())  # still retried
        assert station.state()["phase"] == "failed"
        assert station.state()["attempts"] == attempt
    station.run(FAKE_APT_RC="100")
    state = station.state()
    assert state["phase"] == "skipped-permanent"
    assert state["reason"] == "failed-3-times: packages"
    assert state["attempts"] == 3
    assert station.update_status()["bridge"]["state"] == "skipped-permanent"
    station.clear_calls()
    assert station.run().returncode == 0
    assert station.calls_made() == []


def test_unexpected_error_in_the_checks_fails(station):
    result = station.run(FAKE_DF_RC="1")
    assert result.returncode == 0, result.stderr
    state = station.state()
    assert state["phase"] == "failed"
    assert state["reason"] == "checks"
    assert state["attempts"] == 1
    assert not any(c.startswith(("apt-get", "git")) for c in station.calls_made())
    for path in v3_paths(station):
        assert not path.exists(), path


def terminate_while_paused(station: Station, pause_var: str) -> None:
    """Run the bridge; when the stand-in named by PAUSE_VAR reports the bridge's pid, send it TERM."""
    marker = station.tmp / "paused-pid"
    proc = subprocess.Popen([BASH, posix(BRIDGE), "run"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            env=bash_env(station.env(**{pause_var: posix(marker)})))
    try:
        deadline = time.time() + 120
        while (not (marker.exists() and marker.read_text().strip()) and proc.poll() is None
               and time.time() < deadline):
            time.sleep(0.2)
        assert marker.exists(), f"the run never reached the {pause_var} stand-in"
        pid = marker.read_text().strip()
        subprocess.run([BASH, "-c", f"kill -TERM {pid}"], check=True, env=bash_env())
        assert proc.wait(timeout=120) == 0
    finally:
        if proc.poll() is None:
            proc.kill()


def test_terminated_check_records_failed(station):
    station.set_switch({"migrate": False})
    station.run()
    assert station.state()["phase"] == "waiting"
    station.set_switch({"migrate": True})
    terminate_while_paused(station, "FAKE_SYSTEMCTL_PAUSE")
    state = station.state()
    assert state["phase"] == "failed"
    assert state["reason"] == "checks"
    assert state["attempts"] == 1
    assert not any(c.startswith("apt-get") for c in station.calls_made())


def test_terminated_install_cleans_up_and_fails(station):
    terminate_while_paused(station, "FAKE_MODELS_PAUSE")
    state = station.state()
    assert state["phase"] == "failed"
    assert state["reason"] == "models"
    for path in v3_paths(station):
        assert not path.exists(), path
    assert_legacy_units_untouched(station)


def test_failed_import_cleans_up_and_retries(station):
    before = station.legacy_digest()
    assert station.run(FAKE_IMPORT_FAIL="1").returncode == 0
    state = station.state()
    assert state["phase"] == "failed"
    assert state["reason"] == "import"
    for path in v3_paths(station):
        assert not path.exists(), path
    assert_legacy_units_untouched(station)
    assert station.unit_states() == LEGACY_UNITS
    assert station.legacy_digest() == before

    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated"
    assert (station.home / "songbook-web" / "releases" / TAG / "server" / "index.mjs").is_file()


def test_placeholder_pin_never_installs(station):
    station.write_pin(commit="0" * 40)
    assert station.run().returncode == 0
    assert station.state()["phase"] == "waiting"
    assert not any(c.startswith(("apt-get", "curl")) for c in station.calls_made())


# --- import, switch, watch, fall back ------------------------------------------------------------

def cron_jobs(text: str) -> list[str]:
    lines = text.splitlines()
    return [lines[i + 1] for i, line in enumerate(lines[:-1]) if line == "#birdnet"]


def assert_legacy_restored(st: Station) -> None:
    """Legacy units as they were, V3's units off and gone, /etc/crontab byte for byte."""
    states = st.unit_states()
    for unit, state in LEGACY_UNITS.items():
        assert states[unit] == state, unit
    for unit in (*V3_UNITS, MOUNT_UNIT):
        assert states.get(unit, "disabled inactive") == "disabled inactive", unit
    assert st.crontab.read_bytes() == LEGACY_CRONTAB.replace("$USER", st.user).encode()
    assert not (st.root / "etc" / "sudoers.d" / "songbook").exists()
    for unit in ("songbook.service", "songbook-web.service", "songbook-update.timer"):
        assert not (st.root / "etc" / "systemd" / "system" / unit).exists(), unit


def bridge_units_off(st: Station) -> None:
    states = st.unit_states()
    assert states["songbook-bridge.timer"].startswith("disabled")
    assert states["songbook-bridge-recover.service"].startswith("disabled")


def assert_never_runs_again(st: Station) -> None:
    migrated = st.state()["phase"] == "migrated"
    st.clear_calls()
    for mode in ("run", "manual", "recover"):
        assert st.run(mode).returncode == 0
    if migrated:
        # Only a look that V3's updater is on and the bridge off (both already so).
        calls = st.calls_made()
        assert calls and all(c.startswith(("systemctl is-enabled ", "systemctl is-active ")) for c in calls), calls
    else:
        assert st.calls_made() == []


def test_switch_disables_legacy_then_starts_v3(station):
    assert station.run().returncode == 0, station.run("status").stdout
    calls = station.calls_made()

    def first(text: str) -> int:
        return next(i for i, c in enumerate(calls) if c == text or c.startswith(text + " "))

    full_import = next(i for i, c in enumerate(calls) if "import-legacy" in c and "--top-up" not in c)
    order = [
        full_import,
        # Legacy's updater first, so no update starts while the switch waits for one to end.
        first("systemctl stop birdnet_update.timer"),
        first("systemctl disable birdnet_update.timer"),
        first("systemctl is-active --quiet birdnet_update.service"),
        first("systemctl stop birdnet_recording.service"),
        first("systemctl stop birdnet_analysis.service"),
        first("systemctl stop birdnet_web_ui.service"),
        first("systemctl disable birdnet_analysis.service"),
        next(i for i, c in enumerate(calls) if "import-legacy" in c and "--top-up" in c),
        first("visudo -cf"),
        first("systemctl daemon-reload"),
        first(f"systemctl enable {MOUNT_UNIT} songbook.service songbook-web.service"),
        first(f"systemctl start {MOUNT_UNIT} songbook.service songbook-web.service"),
        first("sleep 60"),
        # V3's updater only once migrated.
        first("systemctl enable songbook-update.timer"),
    ]
    assert order == sorted(order), [calls[i] for i in order]
    assert calls.count("systemctl stop birdnet_update.timer") == 1
    assert len([c for c in calls if c.startswith("sleep 60")]) == 30
    assert first("systemctl enable songbook-update.timer") > max(i for i, c in enumerate(calls) if c == "sleep 60")
    # The web probe follows / to the page it redirects to.
    probes = [c for c in calls if c.startswith("curl") and c.endswith("http://127.0.0.1/")]
    assert probes and all(c.startswith("curl -fsSL ") for c in probes), probes
    # custom_recording was neither enabled nor running: left exactly as it was.
    assert "systemctl disable custom_recording.service" not in calls
    # The import runs as the station user from the V3 checkout, with V3's config.
    imports = [c for c in calls if c.startswith("import-legacy in")]
    conf = f"{posix(station.root)}/etc/songbook/songbook.conf"
    assert imports == [f"import-legacy in pi/songbook/station with {conf}"] * 2
    full = next(c for c in calls if c.startswith("venv-python") and "import-legacy" in c)
    assert f"--legacy-home {posix(station.home)}" in full
    assert f"--update-repo {REPO}" in full
    assert f"--auth {posix(station.root)}/etc/songbook/web-ui/auth.conf" in full

    installed = station.root / "etc" / "systemd" / "system"
    assert "User=pi" in (installed / "songbook.service").read_text()
    assert (installed / "songbook-web.service").is_file()
    assert "pi ALL=(root)" in (station.root / "etc" / "sudoers.d" / "songbook").read_text()
    saved = json.loads((station.home / "BirdSongs" / "Songbook-data" / "bridge-units.json").read_text())
    # The updater's own services aren't stopped or restored: the switch only waits for them.
    assert {u["unit"]: f'{u["enabled"]} {u["active"]}' for u in saved["units"]} == {
        unit: state for unit, state in LEGACY_UNITS.items() if not unit.endswith("update.service")
        and not unit.endswith("update_now.service")}


def test_switch_waits_for_a_legacy_update_to_end(station):
    # Still running after 30 minutes: legacy's update timer is put back, the rest was never
    # stopped, the copy is removed, and it tries again tomorrow.
    (station.units / "birdnet_update.service").write_text("static active\n", newline="\n")
    # A crontab backup from an earlier attempt is never restored over tonight's crontab.
    stale = station.home / "BirdSongs" / "Songbook-data" / "bridge-crontab.bak"
    stale.parent.mkdir(parents=True)
    stale.write_text("stale\n")
    before = station.legacy_digest()
    assert station.run().returncode == 0
    state = station.state()
    assert (state["phase"], state["reason"]) == ("failed", "switch"), state
    calls = station.calls_made()
    assert calls.count("sleep 30") == 60
    assert calls.index("systemctl stop birdnet_update.timer") < calls.index("sleep 30")
    assert not any(c.startswith(("systemctl stop birdnet_r", "systemctl stop birdnet_a", "systemctl stop birdnet_w"))
                   for c in calls)
    assert station.unit_states() == LEGACY_UNITS | {"birdnet_update.service": "static active"}
    for path in v3_paths(station):
        assert not path.exists(), path
    assert station.crontab.read_bytes() == LEGACY_CRONTAB.replace("$USER", "pi").encode()
    assert station.legacy_digest() == before


def test_watch_passes_after_30_good_minutes(station):
    before = station.legacy_digest()
    assert station.run().returncode == 0
    state = station.state()
    assert (state["phase"], state["result"]) == ("migrated", "ok"), state
    calls = station.calls_made()
    assert calls.count("sleep 60") == 30
    assert len([c for c in calls if c.startswith("journalctl -u songbook.service")]) == 30
    assert len([c for c in calls if c.startswith("curl") and c.endswith("http://127.0.0.1/")]) == 30
    states = station.unit_states()
    for unit in ("birdnet_recording.service", "birdnet_analysis.service", "birdnet_web_ui.service",
                 "birdnet_update.timer"):
        assert states[unit] == "disabled inactive", unit
    assert states["custom_recording.service"] == "disabled inactive"
    for unit in (*V3_UNITS, MOUNT_UNIT):
        assert states[unit] == "enabled active", unit
    bridge_units_off(station)
    assert station.update_status()["bridge"] == {"state": "migrated", "message": "Upgraded to Songbook V3."}
    assert station.legacy_digest() == before
    assert (station.home / "songbook-data" / "songbook.db").is_file()
    assert_never_runs_again(station)
    assert station.unit_states()["birdnet_analysis.service"] == "disabled inactive"


def test_crontab_lines_commented_and_restored(station):
    original = station.crontab.read_bytes()
    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated"
    text = station.crontab.read_text()
    jobs = cron_jobs(text)
    assert jobs and all(job.startswith("#songbook-bridge# ") for job in jobs), jobs
    assert text.replace("#songbook-bridge# ", "").encode() == original
    backup = station.home / "BirdSongs" / "Songbook-data" / "bridge-crontab.bak"
    assert backup.read_bytes() == original

    # A station that falls back gets the file back byte for byte.
    other = Station(station.tmp / "other")
    assert other.run(FAKE_WEB_RC="7").returncode == 0
    assert other.state()["phase"] == "rolled-back"
    assert other.crontab.read_bytes() == original


def test_two_bad_checks_in_a_row_are_tolerated(station):
    # Bad at checks 1, 2, 4, 5 and the last two: never three in a row, and the watch ends on a pass.
    assert station.run(FAKE_WEB_FAIL_AT="1 2 4 5 29 30").returncode == 0
    assert station.state()["phase"] == "migrated"
    assert station.calls_made().count("sleep 60") == 31


def test_three_bad_checks_fall_back(station):
    before = station.legacy_digest()
    assert station.run(FAKE_WEB_FAIL_AT="2 3 4").returncode == 0
    state = station.state()
    assert (state["phase"], state["result"]) == ("rolled-back", "rolled-back"), state
    assert state["reason"] == "the web UI doesn't answer on port 80"
    assert station.calls_made().count("sleep 60") == 4
    assert_legacy_restored(station)
    bridge_units_off(station)
    status = station.update_status()["bridge"]
    assert status["state"] == "rolled-back"
    assert "still on the old version" in status["message"]
    # V3's code and data stay for diagnosis.
    assert (station.home / "songbook-data" / "songbook.db").is_file()
    assert (station.home / "songbook" / ".venv").is_dir()
    assert station.legacy_digest() == before
    assert_never_runs_again(station)
    assert_legacy_restored(station)


@pytest.mark.parametrize("setup, reason", [
    ({"journal": ANALYSED.format(4.0) + ANALYSED.format(14.0)}, "14.0 s"),
    ({"journal": "INFO pipeline: analysing recordings in /x\n"}, "no recording"),
    ({"FAKE_INACTIVE": "songbook-web"}, "songbook-web.service"),
    ({"stale": True}, "over 2 minutes"),
])
def test_bad_watch_probes_fall_back(station, setup, reason):
    if "journal" in setup:
        station.set_journal(setup.pop("journal"))
    if setup.pop("stale", False):
        setup["FAKE_STALE_INCOMING"] = posix(station.home / "songbook-data" / "incoming" / "rec.wav")
    before = station.legacy_digest()
    assert station.run(**setup).returncode == 0
    state = station.state()
    assert state["phase"] == "rolled-back", state
    assert reason in state["reason"]
    assert station.calls_made().count("sleep 60") == 3
    assert_legacy_restored(station)
    assert station.legacy_digest() == before


def test_slow_analysis_falls_back(station):
    station.set_journal(ANALYSED.format(3.1) + ANALYSED.format(14.0) + ANALYSED.format(5.2))
    assert station.run().returncode == 0
    assert station.state()["phase"] == "rolled-back"
    assert "14.0 s" in station.state()["reason"]
    assert_legacy_restored(station)


def test_twelve_seconds_is_fast_enough(station):
    station.set_journal(ANALYSED.format(12.0))
    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated"


def test_topup_failure_falls_back_then_retries(station):
    before = station.legacy_digest()
    assert station.run(FAKE_TOPUP_FAIL="1").returncode == 0
    state = station.state()
    assert (state["phase"], state["reason"], state["attempts"]) == ("failed", "top-up", 1), state
    assert_legacy_restored(station)
    calls = station.calls_made()
    assert not any(c.startswith("systemctl enable") and "songbook" in c for c in calls)
    for path in v3_paths(station):
        assert not path.exists(), path
    assert station.legacy_digest() == before

    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated"


def test_v3_that_will_not_start_falls_back(station):
    assert station.run(FAKE_FAIL_START="songbook.service").returncode == 0
    state = station.state()
    assert state["phase"] == "rolled-back", state
    assert state["reason"].startswith("start")
    assert_legacy_restored(station)
    assert_never_runs_again(station)


def test_terminated_watch_falls_back(station):
    before = station.legacy_digest()
    terminate_while_paused(station, "FAKE_SLEEP_PAUSE")
    state = station.state()
    assert state["phase"] == "rolled-back", state
    assert_legacy_restored(station)
    assert station.legacy_digest() == before


def test_recover_after_switch_phase_restores_legacy(station):
    before = station.legacy_digest()
    station.run(FAKE_TOPUP_POWER_CUT="1")  # the power goes during the top-up
    assert station.state()["phase"] == "switched"
    assert station.unit_states()["birdnet_analysis.service"] == "disabled inactive"
    station.clear_calls()

    assert station.run("recover").returncode == 0
    state = station.state()
    assert state["phase"] == "rolled-back", state
    assert "switched" in state["reason"]
    assert_legacy_restored(station)
    # At boot it only queues the starts: they run once the recover unit is done.
    starts = [c for c in station.calls_made() if c.startswith("systemctl") and " start " in c]
    assert starts and all("--no-block" in c for c in starts), starts
    assert station.legacy_digest() == before
    assert_never_runs_again(station)


def test_recover_after_power_cut_mid_watch(station):
    before = station.legacy_digest()
    station.run(FAKE_POWER_CUT_AT="5")
    assert station.state()["phase"] == "watching"
    assert station.unit_states()["songbook.service"] == "enabled active"
    # V3's updater (Persistent=true) isn't enabled before migrated, so this boot can't run it.
    assert "songbook-update.timer" not in station.unit_states()
    assert station.run("recover").returncode == 0
    assert station.state()["phase"] == "rolled-back"
    assert_legacy_restored(station)
    assert (station.home / "songbook-data" / "songbook.db").is_file()
    assert station.legacy_digest() == before


def test_run_after_an_unrecovered_cut_falls_back_first(station):
    station.run(FAKE_POWER_CUT_AT="2")
    assert station.state()["phase"] == "watching"
    station.clear_calls()
    assert station.run().returncode == 0
    assert station.state()["phase"] == "rolled-back"
    assert not any(c.startswith(("curl -fsSL", "apt-get")) for c in station.calls_made())
    assert_legacy_restored(station)


@pytest.mark.parametrize("phase", [None, "waiting", "failed", "installed", "importing", "skipped-permanent"])
def test_recover_outside_the_switch_does_nothing(station, phase):
    if phase:
        station.state_file.parent.mkdir(parents=True)
        station.state_file.write_text(json.dumps({"phase": phase, "result": "ok", "reason": "", "attempts": 0}))
    assert station.run("recover").returncode == 0
    assert station.calls_made() == []
    assert station.unit_states() == LEGACY_UNITS


def test_recover_after_migrated_does_nothing(station):
    assert station.run().returncode == 0
    assert station.state()["phase"] == "migrated"
    states = station.unit_states()
    station.clear_calls()
    assert station.run("recover").returncode == 0
    assert station.calls_made() == []
    assert station.unit_states() == states
    assert station.state()["phase"] == "migrated"


def test_killed_run_falls_back_at_once_through_exec_stop_post(station):
    # Killed outright mid-switch: the service's ExecStopPost (systemd sets SERVICE_RESULT) runs
    # recover straight away, so legacy runs again without waiting for a reboot or the next night.
    before = station.legacy_digest()
    station.run(FAKE_TOPUP_POWER_CUT="1")
    assert station.state()["phase"] == "switched"
    station.clear_calls()
    assert station.run("recover", SERVICE_RESULT="signal").returncode == 0
    state = station.state()
    assert state["phase"] == "rolled-back", state
    assert "switched" in state["reason"]
    assert_legacy_restored(station)
    # Not at boot: the restored units are checked, and found running.
    calls = station.calls_made()
    assert "systemctl is-active --quiet birdnet_analysis.service" in calls
    assert "it is running" in station.update_status()["bridge"]["message"]
    assert station.legacy_digest() == before
    assert_never_runs_again(station)


# Holds the bridge's lock the way the bridge takes it here: flock on Linux (on fd 8, which the
# bridge leaves alone, so a bridge started from the holder still finds the lock taken), else the
# folder holding the owner's pid. $LOCK is the lock file; the holder touches $LOCK.ready once
# it has the lock, then runs the rest of its command.
HOLD_LOCK = (
    'if command -v flock >/dev/null; then exec 8>>"$LOCK"; flock -n 8 || exit 1; '
    'else mkdir "$LOCK.d" && echo $$ >"$LOCK.d/pid" || exit 1; fi; touch "$LOCK.ready"; '
)


def test_recover_waits_a_little_for_a_killed_runs_lock(station):
    station.run(FAKE_TOPUP_POWER_CUT="1")
    assert station.state()["phase"] == "switched"
    lock = station.home / "BirdSongs" / "Songbook-data" / "bridge.lock"
    shutil.rmtree(f"{lock}.d", ignore_errors=True)  # the killed run's own lock (a dead pid: free)
    ready = Path(f"{lock}.ready")
    # A leftover child of the killed run still holds the lock for a moment.
    holder = subprocess.Popen(
        [BASH, "-c", HOLD_LOCK + '/usr/bin/sleep 3; rm -rf "$LOCK.d"'],
        env=bash_env(station.env(LOCK=posix(lock))))
    try:
        deadline = time.time() + 30
        while not ready.exists() and holder.poll() is None and time.time() < deadline:
            time.sleep(0.1)
        assert ready.exists(), "the holder never took the lock"
        # With no wait it gives up at once rather than hang.
        assert station.run("recover", SERVICE_RESULT="signal", BRIDGE_LOCK_WAIT="0").returncode == 0
        assert station.state()["phase"] == "switched"
        assert station.run("recover", SERVICE_RESULT="signal").returncode == 0
    finally:
        holder.wait(timeout=30)
    assert station.state()["phase"] == "rolled-back"
    assert_legacy_restored(station)


@pytest.mark.parametrize("cut", ["systemctl daemon-reload", f"systemctl start {MOUNT_UNIT}"])
def test_recover_from_starting_restores_legacy(station, cut):
    before = station.legacy_digest()
    station.run(FAKE_SYSTEMCTL_KILL=cut)
    assert station.state()["phase"] == "starting"
    assert (station.root / "etc" / "systemd" / "system" / "songbook.service").is_file()
    assert station.run("recover").returncode == 0
    state = station.state()
    assert state["phase"] == "rolled-back", state
    assert "starting" in state["reason"]
    assert_legacy_restored(station)
    assert station.legacy_digest() == before


@pytest.mark.parametrize("cut", ["systemctl stop songbook-web.service", "systemctl enable birdnet_analysis.service"])
def test_recover_from_rolling_back_restores_legacy(station, cut):
    before = station.legacy_digest()
    station.run(FAKE_WEB_RC="7", FAKE_SYSTEMCTL_KILL=cut)
    assert station.state()["phase"] == "rolling-back"
    assert station.run("recover").returncode == 0
    state = station.state()
    assert state["phase"] == "rolled-back", state
    assert_legacy_restored(station)
    assert station.legacy_digest() == before
    assert_never_runs_again(station)


def test_terminated_top_up_puts_legacy_back_and_fails(station):
    before = station.legacy_digest()
    terminate_while_paused(station, "FAKE_TOPUP_PAUSE")
    state = station.state()
    assert (state["phase"], state["result"], state["reason"], state["attempts"]) == ("failed", "failed", "top-up", 1)
    assert_legacy_restored(station)
    assert "needs a visit" not in station.update_status()["bridge"]["message"]
    for path in v3_paths(station):
        assert not path.exists(), path
    assert station.legacy_digest() == before


def test_recover_without_saved_units_restores_a_standard_station(station):
    station.run(FAKE_TOPUP_POWER_CUT="1")
    assert station.state()["phase"] == "switched"
    (station.home / "BirdSongs" / "Songbook-data" / "bridge-units.json").unlink()
    assert station.run("recover").returncode == 0
    assert station.state()["phase"] == "rolled-back"
    states = station.unit_states()
    for unit in ("birdnet_recording.service", "birdnet_analysis.service", "birdnet_web_ui.service",
                 "birdnet_update.timer"):
        assert states[unit] == "enabled active", unit
    assert_legacy_restored(station)
    log = (station.home / "BirdSongs" / "Songbook-data" / "bridge.log").read_text(encoding="utf-8")
    assert "no saved legacy unit states" in log


def test_cut_offs_before_the_switch_count_and_stop_for_good(station):
    before = station.legacy_digest()
    for attempt in range(3):
        station.clear_calls()
        station.run(FAKE_IMPORT_POWER_CUT="1")  # killed outright: no exit status to check
        state = station.state()
        assert (state["phase"], state["attempts"]) == ("importing", attempt), state
        # The last cut-off was cleaned up before this run installed afresh.
        assert any(c.startswith("apt-get") for c in station.calls_made())
    assert station.run().returncode == 0
    state = station.state()
    assert state["phase"] == "skipped-permanent", state
    assert state["reason"] == "failed-3-times: cut off during importing"
    assert state["attempts"] == 3
    for path in v3_paths(station):
        assert not path.exists(), path
    assert station.unit_states() == LEGACY_UNITS
    assert station.crontab.read_bytes() == LEGACY_CRONTAB.replace("$USER", "pi").encode()
    assert station.legacy_digest() == before
    assert_never_runs_again(station)


def test_a_cut_off_install_is_cleaned_up_and_retried(station):
    station.run(FAKE_IMPORT_POWER_CUT="1")
    assert station.state()["phase"] == "importing"
    assert station.run().returncode == 0
    state = station.state()
    assert (state["phase"], state["attempts"]) == ("migrated", 1), state
    assert "the last run was cut off during importing" in \
        (station.home / "BirdSongs" / "Songbook-data" / "bridge.log").read_text(encoding="utf-8")


def test_migrated_station_gets_its_updater_and_loses_the_bridge(station):
    # The power goes between recording migrated and enabling V3's updater.
    station.run(FAKE_SYSTEMCTL_KILL="systemctl enable songbook-update.timer")
    assert station.state()["phase"] == "migrated"
    assert "songbook-update.timer" not in station.unit_states()
    (station.units / "songbook-bridge.timer").write_text("enabled active\n", newline="\n")
    (station.units / "songbook-bridge-recover.service").write_text("enabled inactive\n", newline="\n")
    assert station.run(BRIDGE_NOW="12:00").returncode == 0
    states = station.unit_states()
    assert states["songbook-update.timer"] == "enabled active"
    bridge_units_off(station)
    assert states["songbook-bridge.timer"] == "disabled inactive"
    assert station.state()["phase"] == "migrated"
    assert states["birdnet_analysis.service"] == "disabled inactive"
    assert_never_runs_again(station)


def test_fallback_says_when_legacy_is_running(station):
    assert station.run(FAKE_WEB_RC="7").returncode == 0
    message = station.update_status()["bridge"]["message"]
    assert message.startswith("Upgrade undone; still on the old version, and it is running."), message
    assert "needs a visit" not in message


def test_fallback_says_when_legacy_is_not_running(station):
    assert station.run(FAKE_WEB_RC="7", FAKE_FAIL_START="birdnet_analysis.service").returncode == 0
    state = station.state()
    assert state["phase"] == "rolled-back", state
    message = station.update_status()["bridge"]["message"]
    assert "isn't running (birdnet_analysis.service): it needs a visit" in message, message
    # Checked for a while (15 tries) before giving up.
    assert station.calls_made().count("sleep 2") == 14
    log = (station.home / "BirdSongs" / "Songbook-data" / "bridge.log").read_text(encoding="utf-8")
    assert "the old station isn't running (birdnet_analysis.service)" in log


def test_failed_switch_says_when_legacy_is_not_running(station):
    assert station.run(FAKE_TOPUP_FAIL="1", FAKE_FAIL_START="birdnet_web_ui.service").returncode == 0
    state = station.state()
    assert (state["phase"], state["reason"]) == ("failed", "top-up"), state
    message = station.update_status()["bridge"]["message"]
    assert "isn't running (birdnet_web_ui.service): it needs a visit" in message, message


def test_recover_at_boot_only_queues_and_says_so(station):
    station.run(FAKE_TOPUP_POWER_CUT="1")
    station.clear_calls()
    assert station.run("recover").returncode == 0
    assert "which is starting" in station.update_status()["bridge"]["message"]
    assert not any(c.startswith("systemctl is-active") for c in station.calls_made())


def test_watch_reads_the_line_the_pipeline_logs():
    """The watch's slowest-analysis probe parses this exact log line; a change here must change both."""
    source = (STATION / "songbook" / "pipeline.py").read_text(encoding="utf-8")
    assert ('"%s: %d windows, %d detections, %d saved, %d voice windows masked, overlap %g, %.1f s"'
            in source)
    assert 'log = logging.getLogger("songbook.pipeline")' in source  # "INFO pipeline: ..." in the journal


def test_recover_unit_is_shipped():
    unit = (STATION / "bridge" / "songbook-bridge-recover.service").read_text()
    assert "Type=oneshot" in unit
    assert "ExecStart=/opt/songbook-bridge/songbook-bridge recover" in unit
    before = next(line for line in unit.splitlines() if line.startswith("Before="))
    for name in ("birdnet_analysis.service", "birdnet_recording.service", "birdnet_web_ui.service",
                 "songbook.service", "songbook-web.service"):
        assert name in before, name
    assert "WantedBy=multi-user.target" in unit


# --- the rest ---------------------------------------------------------------------------------

def test_status_prints_the_state(station):
    station.set_switch({"migrate": False})
    station.run()
    result = station.run("status")
    assert result.returncode == 0
    assert json.loads(result.stdout)["phase"] == "waiting"


def test_a_second_run_waits_for_the_lock(station):
    lock = station.home / "BirdSongs" / "Songbook-data" / "bridge.lock"
    lock.parent.mkdir(parents=True)
    holder = HOLD_LOCK + f'"$BASH" "{posix(BRIDGE)}" run'
    result = subprocess.run([BASH, "-c", holder], capture_output=True, text=True,
                            env=bash_env(station.env(LOCK=posix(lock))), timeout=60)
    assert result.returncode == 0, result.stderr
    assert not station.state_file.exists()
    assert not any(c.startswith("curl") for c in station.calls_made())


def test_unknown_mode_is_a_usage_error(station):
    assert station.run("bogus").returncode == 2


def test_units_files_are_shipped():
    timer = (STATION / "bridge" / "songbook-bridge.timer").read_text()
    assert "OnCalendar=*-*-* 01:30:00" in timer
    assert "RandomizedDelaySec=30min" in timer
    assert "Persistent=false" in timer
    service = (STATION / "bridge" / "songbook-bridge.service").read_text()
    assert "songbook-bridge run" in service
    assert "ExecStopPost=/opt/songbook-bridge/songbook-bridge recover" in service.splitlines()
    assert "TimeoutStopSec=5min" in service
    assert "TimeoutStartSec=6h" in service
    pin = json.loads((STATION / "bridge" / "bridge-release.json").read_text())
    assert set(pin) >= {"repo", "tag", "commit", "bundle", "sha256", "switch_repo"}
