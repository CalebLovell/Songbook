"""Tests for station/bin/songbook-system: rendered units, mount name escaping, sudoers and installing."""
from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

import pytest

from tests.shell_helpers import BIN, STATION, bash_env, find_bash, posix

BASH = find_bash()
pytestmark = pytest.mark.skipif(BASH is None, reason="bash not available")

SYSTEM = BIN / "songbook-system"
SAMPLE = {"user": "pi", "home": "/home/pi", "data": "/home/pi/songbook-data"}
MOUNT_NAME = "home-pi-songbook\\x2ddata-incoming.mount"
UNIT_NAMES = {
    "songbook.service",
    "songbook-web.service",
    "songbook-update.service",
    "songbook-update-now.service",
    "songbook-update-check.service",
    "songbook-update.timer",
}
SUDO_COMMANDS = [
    "/usr/bin/systemctl restart songbook.service",
    "/usr/bin/systemctl stop songbook.service",
    "/usr/bin/systemctl start songbook.service",
    "/usr/bin/systemctl --no-block reboot",
    "/usr/bin/systemctl --no-block poweroff",
    # The contract's <Area/City> wildcard, as a sudo regex that matches only a timezone name.
    "/usr/bin/timedatectl ^set-timezone [A-Za-z_+-]+(/[A-Za-z0-9_+-]+)*$",
    "/usr/bin/tee /etc/timezone",
    "/usr/bin/systemctl start songbook-update-check.service",
    "/usr/bin/systemctl start --no-block songbook-update-now.service",
]


def run_system(*args: str, env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        [BASH, posix(SYSTEM), *args], capture_output=True, text=True, env=bash_env(env), timeout=60,
    )


def render(out: Path, user: str = "pi", home: str = "/home/pi", data: str = "/home/pi/songbook-data",
           env: dict | None = None) -> subprocess.CompletedProcess:
    return run_system("--render-only", posix(out), "--user", user, "--home", home, "--data-dir", data, env=env)


def parse_unit(path: Path) -> dict[str, list[tuple[str, str]]]:
    """Section -> [(key, value)] in file order (keys can repeat, so not configparser)."""
    sections: dict[str, list[tuple[str, str]]] = {}
    current = None
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith(("#", ";")):
            continue
        if line.startswith("[") and line.endswith("]"):
            current = line[1:-1]
            sections.setdefault(current, [])
            continue
        assert current is not None, f"{path.name}: key outside a section: {line}"
        key, _, value = line.partition("=")
        sections[current].append((key.strip(), value.strip()))
    return sections


def values(unit: dict, section: str, key: str) -> list[str]:
    return [v for k, v in unit.get(section, []) if k == key]


def one(unit: dict, section: str, key: str) -> str:
    found = values(unit, section, key)
    assert len(found) == 1, f"[{section}] {key}: {found}"
    return found[0]


@pytest.fixture(scope="module")
def rendered(tmp_path_factory) -> Path:
    out = tmp_path_factory.mktemp("render")
    result = render(out)
    assert result.returncode == 0, result.stderr
    return out


def manifest(out: Path) -> list[str]:
    """Installed names (relative to /etc) of the rendered files."""
    return (out / "MANIFEST").read_text(encoding="utf-8").splitlines()


def stored(out: Path, target: str) -> Path:
    """Where render-only put a file: its own name, but a backslash can't be in a Windows file name."""
    return out / (target.replace("\\", "%5c") if os.name == "nt" else target)


def units(out: Path) -> dict[str, dict]:
    return {t.split("/", 1)[1]: parse_unit(stored(out, t)) for t in manifest(out) if t.startswith("systemd/")}


def test_renders_exactly_the_unit_files(rendered):
    expected = {f"systemd/{n}" for n in UNIT_NAMES | {MOUNT_NAME}} | {"sudoers.d/songbook"}
    assert set(manifest(rendered)) == expected
    on_disk = {p.relative_to(rendered).as_posix() for p in rendered.rglob("*") if p.is_file()}
    assert on_disk == {stored(rendered, t).relative_to(rendered).as_posix() for t in expected} | {"MANIFEST"}


def test_no_placeholder_left(rendered):
    for path in rendered.rglob("*"):
        if path.is_file():
            assert not re.search(r"@[A-Z_]+@", path.read_text(encoding="utf-8")), path.name


def test_files_use_lf_line_endings(rendered):
    for path in rendered.rglob("*"):
        if path.is_file():
            assert b"\r" not in path.read_bytes(), path.name


def test_songbook_service(rendered):
    u = units(rendered)["songbook.service"]
    assert one(u, "Service", "User") == "pi"
    assert one(u, "Service", "WorkingDirectory") == "/home/pi/songbook/station"
    assert one(u, "Service", "ExecStart") == "/home/pi/songbook/.venv/bin/python -m songbook run"
    assert "SONGBOOK_CONF=/etc/songbook/songbook.conf" in values(u, "Service", "Environment")
    assert one(u, "Service", "Restart") == "always"
    assert one(u, "Service", "RestartSec") == "5"
    assert one(u, "Service", "Nice") == "0"
    # Ready (READY=1) only once the models are loaded and the workers run; a Pi needs time for that.
    assert one(u, "Service", "Type") == "notify"
    assert int(one(u, "Service", "TimeoutStartSec")) >= 180
    assert one(u, "Install", "WantedBy") == "multi-user.target"
    after = " ".join(values(u, "Unit", "After")).split()
    assert "network.target" in after
    # RequiresMountsFor= both requires and orders after the mount for that path.
    assert one(u, "Unit", "RequiresMountsFor") == "/home/pi/songbook-data/incoming"


def test_web_service(rendered):
    u = units(rendered)["songbook-web.service"]
    assert one(u, "Service", "User") == "pi"
    assert one(u, "Service", "WorkingDirectory") == "/home/pi/songbook-web/current"
    assert one(u, "Service", "ExecStart") == (
        "/opt/songbook-node/bin/node --max-semi-space-size=2 --max-old-space-size=192 "
        "/home/pi/songbook-web/current/server/index.mjs"
    )
    env = dict(v.split("=", 1) for v in values(u, "Service", "Environment"))
    assert env == {
        "NODE_ENV": "production",
        "PORT": "80",
        "HOST": "::",
        "SONGBOOK_CONF": "/etc/songbook/songbook.conf",
        "SONGBOOK_AUTH_CONF": "/etc/songbook/web-ui/auth.conf",
        "SONGBOOK_DATA_DIR": "/home/pi/songbook-data",
        "SONGBOOK_DB_PATH": "/home/pi/songbook-data/songbook.db",
        "SONGBOOK_MODEL_DIR": "/home/pi/songbook/station/model",
        "SONGBOOK_LABELS_PATH": "/home/pi/songbook/station/model/labels.txt",
        "SONGBOOK_LISTS_DIR": "/home/pi/songbook-data/lists",
        "SONGBOOK_UPDATE_DIR": "/home/pi/songbook-web",
        "SONGBOOK_PYTHON": "/home/pi/songbook/.venv/bin/python",
    }
    assert one(u, "Service", "AmbientCapabilities") == "CAP_NET_BIND_SERVICE"
    assert one(u, "Service", "Restart") == "always"
    assert one(u, "Install", "WantedBy") == "multi-user.target"


@pytest.mark.parametrize("name, exec_start", [
    ("songbook-update.service", "/home/pi/songbook/station/bin/songbook-update --auto"),
    ("songbook-update-now.service", "/home/pi/songbook/station/bin/songbook-update"),
    ("songbook-update-check.service", "/home/pi/songbook/station/bin/songbook-update --check"),
])
def test_update_services(rendered, name, exec_start):
    u = units(rendered)[name]
    assert one(u, "Service", "Type") == "oneshot"
    assert one(u, "Service", "User") == "root"
    assert one(u, "Service", "ExecStart") == exec_start
    # Room for a full update, or a best-effort rollback with pip and model downloads.
    assert one(u, "Service", "TimeoutStartSec") == "1h"
    assert one(u, "Service", "TimeoutStopSec") == "15min"
    assert "network-online.target" in " ".join(values(u, "Unit", "After")).split()
    assert "network-online.target" in " ".join(values(u, "Unit", "Wants")).split()
    assert "Install" not in u


def test_update_timer(rendered):
    u = units(rendered)["songbook-update.timer"]
    assert one(u, "Timer", "OnCalendar") == "*-*-* 03:00:00"
    assert one(u, "Timer", "RandomizedDelaySec") == "2h"
    assert one(u, "Timer", "Persistent") == "true"
    assert one(u, "Timer", "Unit") == "songbook-update.service"
    assert one(u, "Install", "WantedBy") == "timers.target"


def test_incoming_mount(rendered):
    u = units(rendered)[MOUNT_NAME]
    assert one(u, "Mount", "What") == "tmpfs"
    assert one(u, "Mount", "Where") == "/home/pi/songbook-data/incoming"
    assert one(u, "Mount", "Type") == "tmpfs"
    assert one(u, "Mount", "Options") == "mode=1777,size=64M,nosuid,nodev"
    assert one(u, "Unit", "Before") == "songbook.service"
    assert one(u, "Install", "WantedBy") == "local-fs.target"


def test_sudoers_is_exactly_the_contract_commands(rendered):
    lines = [
        line for line in (rendered / "sudoers.d" / "songbook").read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.startswith("#")
    ]
    assert lines == [f"pi ALL=(root) NOPASSWD: {cmd}" for cmd in SUDO_COMMANDS]


def test_timezone_rule_is_a_regex_for_one_name(rendered):
    text = (rendered / "sudoers.d" / "songbook").read_text(encoding="utf-8")
    assert "set-timezone *" not in text
    rule = re.compile(r"^set-timezone [A-Za-z_+-]+(/[A-Za-z0-9_+-]+)*$")
    for ok in ("set-timezone Europe/Amsterdam", "set-timezone America/Argentina/Buenos_Aires",
               "set-timezone Etc/GMT+5", "set-timezone UTC"):
        assert rule.match(ok), ok
    for bad in ("set-timezone Europe/Amsterdam --host=x", "set-timezone ../etc", "set-timezone",
                "set-timezone A B", "set-ntp false"):
        assert not rule.match(bad), bad


def test_double_slashes_are_collapsed(tmp_path):
    result = render(tmp_path, home="//home//pi/", data="/home//pi///songbook-data/")
    assert result.returncode == 0, result.stderr
    assert f"systemd/{MOUNT_NAME}" in manifest(tmp_path)
    u = units(tmp_path)
    assert one(u["songbook.service"], "Service", "ExecStart") == "/home/pi/songbook/.venv/bin/python -m songbook run"
    assert one(u[MOUNT_NAME], "Mount", "Where") == "/home/pi/songbook-data/incoming"
    for path in tmp_path.rglob("*"):
        if path.is_file() and path.name != "MANIFEST":
            assert "//" not in path.read_text(encoding="utf-8"), path.name


def test_other_user_home_and_data_dir(tmp_path):
    result = render(tmp_path, user="song-bird", home="/srv/song-bird", data="/data/my-songs.v2")
    assert result.returncode == 0, result.stderr
    assert "systemd/data-my\\x2dsongs.v2-incoming.mount" in manifest(tmp_path)
    u = units(tmp_path)
    assert one(u["songbook.service"], "Service", "User") == "song-bird"
    assert one(u["songbook.service"], "Service", "ExecStart") == (
        "/srv/song-bird/songbook/.venv/bin/python -m songbook run"
    )
    assert one(u["songbook-update.service"], "Service", "ExecStart") == (
        "/srv/song-bird/songbook/station/bin/songbook-update --auto"
    )
    assert one(u["data-my\\x2dsongs.v2-incoming.mount"], "Mount", "Where") == "/data/my-songs.v2/incoming"
    sudoers = (tmp_path / "sudoers.d" / "songbook").read_text(encoding="utf-8")
    assert "song-bird ALL=(root) NOPASSWD: /usr/bin/systemctl restart songbook.service" in sudoers


@pytest.mark.parametrize("user, home, data", [
    ("pi", "home/pi", "/home/pi/songbook-data"),          # relative home
    ("pi", "/home/pi", "songbook-data"),                  # relative data dir
    ("p i", "/home/pi", "/home/pi/songbook-data"),        # space in user
    ("root", "/root", "/root/songbook-data"),             # never root
    ("pi", "/home/pi", "/home/pi/my data"),               # space breaks unit and sudoers syntax
    ("pi", "/home/pi|x", "/home/pi/songbook-data"),       # would break sed
    ("pi", "/home/pi", "/home/pi/a&b"),                   # would break sed
    ("pi", "/home/pi", "/home/pi/../etc"),                # no parent references
])
def test_rejects_unsafe_values(tmp_path, user, home, data):
    out = tmp_path / "out"
    result = render(out, user=user, home=home, data=data)
    assert result.returncode != 0
    assert result.stderr.strip()
    assert not out.exists() or not any(out.rglob("*"))


def test_render_only_touches_nothing_else(tmp_path):
    fake = tmp_path / "fakebin"
    fake.mkdir()
    log = tmp_path / "calls.log"
    for name in ("sudo", "systemctl", "visudo", "install"):
        script = fake / name
        script.write_bytes(f'#!/bin/bash\necho "{name} $*" >> "{posix(log)}"\n'.encode())
        script.chmod(0o755)
    result = render(tmp_path / "out", env={"PATH": f"{posix(fake)}:/usr/bin:/bin"})
    assert result.returncode == 0, result.stderr
    assert not log.exists()


# --- mount unit name escaping (the fallback used when systemd-escape is missing) ---

@pytest.mark.parametrize("path, expected", [
    ("/home/pi/songbook-data/incoming", "home-pi-songbook\\x2ddata-incoming.mount"),
    ("/home/pi/songbook-data/incoming/", "home-pi-songbook\\x2ddata-incoming.mount"),
    ("//home//pi///x", "home-pi-x.mount"),
    ("/", "-.mount"),
    ("/a b", "a\\x20b.mount"),
    ("/.hidden/x", "\\x2ehidden-x.mount"),
    ("/a/.b", "a-.b.mount"),
    ("/a:b_c.d/E9", "a:b_c.d-E9.mount"),
    ("/café", "caf\\xc3\\xa9.mount"),
    ("/a\\b", "a\\x5cb.mount"),
])
def test_mount_name_fallback(path, expected):
    result = run_system("--mount-name", path, env={"SONGBOOK_NO_SYSTEMD_ESCAPE": "1", "LANG": "C.UTF-8"})
    assert result.returncode == 0, result.stderr
    assert result.stdout == expected + "\n"


def test_mount_name_matches_systemd_escape_when_present():
    probe = subprocess.run([BASH, "-c", "command -v systemd-escape"], capture_output=True, text=True,
                           env=bash_env())
    if probe.returncode != 0:
        pytest.skip("systemd-escape not available")
    for path in ("/home/pi/songbook-data/incoming", "/data/my-songs.v2/incoming", "/.x/a b/café"):
        ours = run_system("--mount-name", path, env={"SONGBOOK_NO_SYSTEMD_ESCAPE": "1"}).stdout
        theirs = subprocess.run([BASH, "-c", 'systemd-escape -p --suffix=mount "$1"', "_", path],
                                capture_output=True, text=True, env=bash_env()).stdout
        assert ours == theirs


# --- install mode, with stand-ins for sudo, systemctl and visudo ---

def fake_system(tmp_path: Path, visudo_status: int = 0) -> tuple[dict, Path]:
    fake = tmp_path / "fakebin"
    fake.mkdir()
    log = tmp_path / "calls.log"
    (fake / "sudo").write_bytes(f'#!/bin/bash\necho "sudo $*" >> "{posix(log)}"\nexec "$@"\n'.encode())
    (fake / "systemctl").write_bytes(f'#!/bin/bash\necho "systemctl $*" >> "{posix(log)}"\n'.encode())
    (fake / "visudo").write_bytes(
        f'#!/bin/bash\necho "visudo $*" >> "{posix(log)}"\nexit {visudo_status}\n'.encode()
    )
    for p in fake.iterdir():
        p.chmod(0o755)
    systemd_dir = tmp_path / "etc" / "systemd" / "system"
    sudoers_dir = tmp_path / "etc" / "sudoers.d"
    systemd_dir.mkdir(parents=True)
    sudoers_dir.mkdir(parents=True)
    env = {
        "PATH": f"{posix(fake)}:/usr/bin:/bin",
        "SONGBOOK_SYSTEMD_DIR": posix(systemd_dir),
        "SONGBOOK_SUDOERS_FILE": posix(sudoers_dir / "songbook"),
        "SONGBOOK_NO_SYSTEMD_ESCAPE": "1",
    }
    return env, log


# No '-' in this data dir: the escaped mount name would hold a backslash, which Windows can't store.
INSTALL_MOUNT = "home-pi-songbookdata-incoming.mount"


def install(env: dict) -> subprocess.CompletedProcess:
    return run_system("--user", "pi", "--home", "/home/pi", "--data-dir", "/home/pi/songbookdata", env=env)


def test_install_validates_sudoers_then_installs_and_enables(tmp_path):
    env, log = fake_system(tmp_path)
    result = install(env)
    assert result.returncode == 0, result.stderr
    systemd_dir = tmp_path / "etc" / "systemd" / "system"
    assert {p.name for p in systemd_dir.iterdir()} == UNIT_NAMES | {INSTALL_MOUNT}
    assert (tmp_path / "etc" / "sudoers.d" / "songbook").is_file()
    calls = log.read_text().splitlines()
    visudo = [i for i, c in enumerate(calls) if c.startswith("visudo -cf")]
    reload_ = [i for i, c in enumerate(calls) if c == "systemctl daemon-reload"]
    enable = [c for c in calls if c.startswith("systemctl enable")]
    assert visudo and reload_ and visudo[0] < reload_[0]
    # Sudoers goes in atomically: a dotted temp name (sudo skips it), then a rename.
    sudoers = posix(tmp_path / "etc" / "sudoers.d")
    staged = [i for i, c in enumerate(calls)
              if c.startswith("sudo install -m 0440 ") and c.endswith(f"{sudoers}/.songbook.new")]
    moved = [i for i, c in enumerate(calls) if c == f"sudo mv -f {sudoers}/.songbook.new {sudoers}/songbook"]
    assert staged and moved and staged[0] < moved[0]
    assert not (tmp_path / "etc" / "sudoers.d" / ".songbook.new").exists()
    assert enable == [f"systemctl enable {INSTALL_MOUNT} songbook.service songbook-web.service songbook-update.timer"]


def test_install_aborts_when_visudo_rejects(tmp_path):
    env, log = fake_system(tmp_path, visudo_status=1)
    (tmp_path / "etc" / "sudoers.d" / "songbook").write_text("old\n")
    result = install(env)
    assert result.returncode != 0
    assert "sudoers" in result.stderr
    assert (tmp_path / "etc" / "sudoers.d" / "songbook").read_text() == "old\n"
    assert not any((tmp_path / "etc" / "systemd" / "system").iterdir())
    assert "systemctl" not in log.read_text()


def test_install_removes_a_stale_songbook_mount(tmp_path):
    env, log = fake_system(tmp_path)
    systemd_dir = tmp_path / "etc" / "systemd" / "system"
    stale = systemd_dir / "old-incoming.mount"
    stale.write_text("# Managed by Songbook\n[Mount]\nWhere=/old-data/incoming\n")
    foreign = systemd_dir / "mnt-usb.mount"
    foreign.write_text("[Mount]\nWhere=/mnt/usb\n")
    result = install(env)
    assert result.returncode == 0, result.stderr
    assert not stale.exists()
    assert foreign.exists()
    assert f"systemctl disable --now {stale.name}" in log.read_text()


def test_templates_exist_for_every_rendered_unit():
    names = {p.name for p in (STATION / "system").iterdir()}
    assert names == {
        "songbook.service.in", "songbook-web.service.in", "songbook-update.service.in",
        "songbook-update-now.service.in", "songbook-update-check.service.in", "songbook-update.timer",
        "incoming.mount.in", "sudoers.in",
    }
