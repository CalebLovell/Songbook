"""Tests for station/bin/songbook-models: check the V3 files' md5s and restore a bad one from git."""
from __future__ import annotations

import hashlib
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.shell_helpers import BIN, STATION, bash_env, find_bash, posix

BASH = find_bash()
GIT = shutil.which("git")
pytestmark = [
    pytest.mark.skipif(BASH is None, reason="bash not available"),
    pytest.mark.skipif(GIT is None, reason="git not available"),
]

MODELS = BIN / "songbook-models"
REAL_DIR = STATION / "model"
FILES = {
    "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite": "a3575f46173acbe089cabe076b85998b",
    "BirdNET+_V3.0_Global_12K_Labels.csv": "bb25847af8a581e1382081382f01e762",
}
LABELS = "BirdNET+_V3.0_Global_12K_Labels.csv"


def md5(path: Path) -> str:
    digest = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def git(repo: Path, *args: str) -> None:
    subprocess.run([GIT, "-C", str(repo), *args], check=True, capture_output=True, timeout=60)


def make_repo(root: Path, files: dict[str, bytes | Path]) -> Path:
    """A git checkout with station/model holding `files` (contents or a file to copy), committed."""
    model_dir = root / "station" / "model"
    model_dir.mkdir(parents=True)
    for name, content in files.items():
        if isinstance(content, Path):
            shutil.copyfile(content, model_dir / name)
        else:
            (model_dir / name).write_bytes(content)
    git(root, "init", "-q")
    git(root, "add", "-A")
    git(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "model")
    return model_dir


@pytest.fixture(scope="module")
def real_repo(tmp_path_factory):
    root = tmp_path_factory.mktemp("models") / "songbook"
    make_repo(root, {name: REAL_DIR / name for name in FILES})
    return root


@pytest.fixture
def repo(real_repo):
    """The checkout with the real model files, its model folder reset to the commit."""
    git(real_repo, "checkout", "-q", "-f", "HEAD", "--", "station/model")
    git(real_repo, "clean", "-q", "-f", "-d", "-x", "--", "station/model")
    return real_repo


def run_models(repo: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        [BASH, posix(MODELS)], capture_output=True, text=True, timeout=120,
        env=bash_env({"REPO": posix(repo)}),
    )


def names(folder: Path) -> set[str]:
    return {p.name for p in folder.iterdir()}


def test_the_repository_holds_the_right_model_files():
    for name, expected in FILES.items():
        assert md5(REAL_DIR / name) == expected


def test_git_keeps_the_model_files_byte_for_byte():
    attrs = subprocess.run(
        [GIT, "-C", str(STATION), "check-attr", "text", "--", *(f"model/{name}" for name in FILES)],
        capture_output=True, text=True, check=True, timeout=30,
    ).stdout
    assert attrs.count(": text: unset") == len(FILES), attrs


def test_files_present_are_left_alone(repo):
    model_dir = repo / "station" / "model"
    before = {name: (model_dir / name).stat().st_mtime_ns for name in FILES}
    result = run_models(repo)
    assert result.returncode == 0, result.stderr
    assert {name: (model_dir / name).stat().st_mtime_ns for name in FILES} == before
    assert result.stdout.splitlines()[-1] == "songbook-models: model files up to date"


def test_missing_file_is_restored_from_git(repo):
    model_dir = repo / "station" / "model"
    (model_dir / LABELS).unlink()
    result = run_models(repo)
    assert result.returncode == 0, result.stderr
    assert md5(model_dir / LABELS) == FILES[LABELS]
    assert names(model_dir) == set(FILES)
    assert result.stdout.splitlines()[-1] == "songbook-models: model files updated"


def test_damaged_file_is_restored_from_git(repo):
    model_dir = repo / "station" / "model"
    (model_dir / LABELS).write_text("truncated")
    result = run_models(repo)
    assert result.returncode == 0, result.stderr
    assert md5(model_dir / LABELS) == FILES[LABELS]
    assert names(model_dir) == set(FILES)
    assert result.stdout.splitlines()[-1] == "songbook-models: model files updated"


def test_wrong_file_in_git_is_refused_and_nothing_left(tmp_path):
    root = tmp_path / "songbook"
    model_dir = make_repo(root, {name: b"not the model\n" for name in FILES})
    for name in FILES:
        (model_dir / name).unlink()
    result = run_models(root)
    assert result.returncode == 1
    assert "md5" in result.stderr
    assert names(model_dir) == set()


def test_not_a_git_checkout_exits_1_and_leaves_no_temp_files(tmp_path):
    model_dir = tmp_path / "songbook" / "station" / "model"
    model_dir.mkdir(parents=True)
    (model_dir / "keep.txt").write_text("other file\n")
    result = run_models(tmp_path / "songbook")
    assert result.returncode == 1
    assert "not in the git checkout" in result.stderr
    assert names(model_dir) == {"keep.txt"}
