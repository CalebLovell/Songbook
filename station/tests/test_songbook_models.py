"""Tests for station/bin/songbook-models: download the V3 files, check md5, leave no temp files."""
from __future__ import annotations

import functools
import hashlib
import http.server
import shutil
import socket
import subprocess
import threading
from pathlib import Path

import pytest

from tests.shell_helpers import BIN, STATION, bash_env, find_bash, posix

BASH = find_bash()
pytestmark = pytest.mark.skipif(BASH is None, reason="bash not available")

MODELS = BIN / "songbook-models"
REAL_DIR = STATION / "model"
FILES = {
    "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite": "a3575f46173acbe089cabe076b85998b",
    "BirdNET+_V3.0_Global_12K_Labels.csv": "bb25847af8a581e1382081382f01e762",
}
needs_real_files = pytest.mark.skipif(
    not all((REAL_DIR / name).is_file() for name in FILES), reason="V3 files not downloaded",
)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D401 - silence the per-request log
        pass


@pytest.fixture
def serve():
    """serve(folder) -> base URL of a local HTTP server for that folder."""
    servers = []

    def start(folder: Path) -> str:
        handler = functools.partial(QuietHandler, directory=str(folder))
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
        return f"http://127.0.0.1:{server.server_address[1]}"

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


def closed_port_url() -> str:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    return f"http://127.0.0.1:{port}"


def run_models(model_dir: Path, base_url: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [BASH, posix(MODELS)], capture_output=True, text=True, timeout=300,
        env=bash_env({"MODEL_DIR": posix(model_dir), "BASE_URL": base_url}),
    )


def md5(path: Path) -> str:
    digest = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def names(folder: Path) -> set[str]:
    return {p.name for p in folder.iterdir()} if folder.exists() else set()


@needs_real_files
def test_downloads_both_files_and_checks_them(tmp_path, serve):
    model_dir = tmp_path / "model"
    result = run_models(model_dir, serve(REAL_DIR))
    assert result.returncode == 0, result.stderr
    assert names(model_dir) == set(FILES)
    for name, expected in FILES.items():
        assert md5(model_dir / name) == expected
    assert result.stdout.splitlines()[-1] == "songbook-models: model files updated"


def test_wrong_md5_is_rejected_and_nothing_left(tmp_path, serve):
    served = tmp_path / "served"
    served.mkdir()
    for name in FILES:
        (served / name).write_bytes(b"not the model\n")
    model_dir = tmp_path / "model"
    model_dir.mkdir()
    result = run_models(model_dir, serve(served))
    assert result.returncode == 1
    assert "md5" in result.stderr.lower()
    assert names(model_dir) == set()


def test_unreachable_url_exits_1_and_leaves_no_temp_files(tmp_path):
    model_dir = tmp_path / "model"
    model_dir.mkdir()
    (model_dir / "keep.txt").write_text("other file\n")
    result = run_models(model_dir, closed_port_url())
    assert result.returncode == 1
    assert result.stderr.strip()
    assert names(model_dir) == {"keep.txt"}


def test_missing_file_on_server_exits_1(tmp_path, serve):
    served = tmp_path / "served"
    served.mkdir()
    model_dir = tmp_path / "model"
    result = run_models(model_dir, serve(served))
    assert result.returncode == 1
    assert names(model_dir) == set()


@needs_real_files
def test_files_already_present_are_not_downloaded_again(tmp_path):
    model_dir = tmp_path / "model"
    model_dir.mkdir()
    for name in FILES:
        shutil.copyfile(REAL_DIR / name, model_dir / name)
    result = run_models(model_dir, closed_port_url())
    assert result.returncode == 0, result.stderr
    assert names(model_dir) == set(FILES)
    assert result.stdout.splitlines()[-1] == "songbook-models: model files up to date"


@needs_real_files
def test_corrupt_existing_file_is_replaced(tmp_path, serve):
    model_dir = tmp_path / "model"
    model_dir.mkdir()
    name = "BirdNET+_V3.0_Global_12K_Labels.csv"
    (model_dir / name).write_text("truncated")
    result = run_models(model_dir, serve(REAL_DIR))
    assert result.returncode == 0, result.stderr
    assert md5(model_dir / name) == FILES[name]
    assert names(model_dir) == set(FILES)
    assert result.stdout.splitlines()[-1] == "songbook-models: model files updated"
