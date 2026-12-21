"""Tests for install.sh's config step: the functions run with the system commands stubbed out."""
from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from tests.shell_helpers import STATION, bash_env, find_bash, posix

BASH = find_bash()
pytestmark = pytest.mark.skipif(BASH is None, reason="bash not available")

INSTALL = STATION.parent / "install.sh"
LIB = STATION / "bin" / "songbook-lib.sh"
COMMIT = "0123456789abcdef0123456789abcdef01234567"

# Load install.sh without running main (its last line), then point it at a temp folder and stub
# what would touch the system or the network.
PRELUDE = r"""
eval "$(sed '$d' "$INSTALL")"
source "$LIB"
CONF_DIR=$TMP/etc
CONF=$CONF_DIR/songbook.conf
DATA=$TMP/data
SRC=$TMP/src
sudo() { if [[ $1 == install ]]; then mkdir -p "${@: -1}"; else "$@"; fi; }
locate() { return 1; }
timedatectl() { return 1; }
git() { [[ $* == *"rev-parse HEAD"* ]] && echo "$COMMIT"; }
curl() {
    printf '{"version": "%s", "commit": "%s", "bundle": "songbook-web-%s.tar.gz", "sha256": "%s"}' \
        "$REF" "$RELEASE_COMMIT" "$REF" "$(printf 'a%.0s' {1..64})"
}
write_config
"""


def write_config(tmp_path: Path, ref: str, release_commit: str = COMMIT) -> dict[str, str]:
    env = bash_env({"INSTALL": posix(INSTALL), "LIB": posix(LIB), "TMP": posix(tmp_path), "COMMIT": COMMIT,
                    "RELEASE_COMMIT": release_commit, "SONGBOOK_REF": ref})
    result = subprocess.run([BASH, "-c", PRELUDE], capture_output=True, text=True, env=env, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
    conf = (tmp_path / "etc" / "songbook.conf").read_text(encoding="utf-8")
    return dict(line.split("=", 1) for line in conf.splitlines() if "=" in line and not line.startswith("#"))


def test_release_install_updates_automatically(tmp_path):
    assert write_config(tmp_path, "v1.2.3")["AUTOMATIC_UPDATE"] == "1"


@pytest.mark.parametrize("ref", ["main", "v3-model", COMMIT])
def test_branch_or_commit_install_does_not_update_automatically(tmp_path, ref):
    assert write_config(tmp_path, ref)["AUTOMATIC_UPDATE"] == "0"


def test_tag_whose_release_names_another_commit_does_not_update_automatically(tmp_path):
    assert write_config(tmp_path, "v1.2.3", release_commit="f" * 40)["AUTOMATIC_UPDATE"] == "0"


GRAPHICS = r"""
eval "$(sed '$d' "$INSTALL")"
sudo() { "$@"; }
graphics_memory_off
"""


def graphics_memory_off(tmp_path: Path, config: str) -> str:
    cfg = tmp_path / "config.txt"
    cfg.write_text(config, encoding="utf-8")
    env = bash_env({"INSTALL": posix(INSTALL), "BOOT_CONFIG": posix(cfg)})
    result = subprocess.run([BASH, "-c", GRAPHICS], capture_output=True, text=True, env=env, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
    return cfg.read_text(encoding="utf-8")


def test_graphics_memory_off_turns_the_display_driver_off_and_sets_gpu_mem(tmp_path):
    out = graphics_memory_off(tmp_path, "dtoverlay=vc4-kms-v3d\nmax_framebuffers=2\n[all]\ntotal_mem=1024\n")
    assert "\ndtoverlay=vc4-kms-v3d" not in "\n" + out
    assert "# Songbook: no screen. dtoverlay=vc4-kms-v3d" in out
    assert out.rstrip().endswith("gpu_mem=16")
    assert "total_mem=1024" in out


def test_graphics_memory_off_twice_changes_nothing_more(tmp_path):
    once = graphics_memory_off(tmp_path, "dtoverlay=vc4-kms-v3d\ngpu_mem=76\n")
    cfg = tmp_path / "config.txt"
    env = bash_env({"INSTALL": posix(INSTALL), "BOOT_CONFIG": posix(cfg)})
    subprocess.run([BASH, "-c", GRAPHICS], capture_output=True, text=True, env=env, timeout=60, check=True)
    assert cfg.read_text(encoding="utf-8") == once
    assert once.count("gpu_mem=") == 1 and "gpu_mem=16" in once
