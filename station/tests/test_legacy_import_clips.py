"""Tests for hard-linking legacy clips into the V3 clip tree."""
from __future__ import annotations

import errno
import os
import shutil
from pathlib import Path

import pytest

from songbook.legacy_import import link_clips


def _touch(path, data=b"x"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


@pytest.fixture
def tree(tmp_path):
    src = tmp_path / "Extracted/By_Date"
    _touch(src / "2026-12-01/Northern_Cardinal/c.mp3")
    _touch(src / "2026-12-01/Coopers_Hawk/h.mp3")
    _touch(src / "2026-12-01/House_Wren/w.mp3")
    return src


@pytest.fixture
def tree_with_redpolls(tmp_path):
    src = tmp_path / "Extracted/By_Date"
    _touch(src / "2026-12-01/Hoary_Redpoll/a.mp3")
    _touch(src / "2026-12-01/Common_Redpoll/b.mp3")
    return src


def test_links_share_the_inode(tree, tmp_path):
    assert link_clips(tree, tmp_path / "By_Date", {}) == (3, 0)
    a = tree / "2026-12-01/Northern_Cardinal/c.mp3"
    b = tmp_path / "By_Date/2026-12-01/Northern_Cardinal/c.mp3"
    assert os.stat(a).st_ino == os.stat(b).st_ino
    assert a.read_bytes() == b"x"


def test_renamed_folder_uses_safe_name_for_apostrophes(tree, tmp_path):
    renames = {"Cooper's Hawk": "Cooper's Hawk", "House Wren": "Northern House Wren"}
    link_clips(tree, tmp_path / "B", renames)
    assert (tmp_path / "B/2026-12-01/Northern_House_Wren/w.mp3").exists()
    assert (tmp_path / "B/2026-12-01/Coopers_Hawk/h.mp3").exists()
    assert not (tmp_path / "B/2026-12-01/House_Wren").exists()


def test_two_old_folders_merge_into_one(tree_with_redpolls, tmp_path):
    renames = {"Hoary Redpoll": "Redpoll", "Common Redpoll": "Redpoll"}
    link_clips(tree_with_redpolls, tmp_path / "B", renames)
    assert len(list((tmp_path / "B/2026-12-01/Redpoll").iterdir())) == 2


def test_rerun_is_idempotent(tree, tmp_path):
    link_clips(tree, tmp_path / "B", {})
    assert link_clips(tree, tmp_path / "B", {}) == (0, 3)


def test_existing_destination_is_never_overwritten(tree, tmp_path):
    dst = tmp_path / "B/2026-12-01/Northern_Cardinal/c.mp3"
    _touch(dst, b"keep")
    assert link_clips(tree, tmp_path / "B", {}) == (2, 1)
    assert dst.read_bytes() == b"keep"


def test_ignores_stray_entries_and_symlinks(tree, tmp_path):
    _touch(tree / "stray.txt")
    _touch(tree / "2026-12-01/loose.mp3")
    _touch(tree / "2026-12-01/Northern_Cardinal/deeper/x.mp3")
    link = tree / "2026-12-02"
    try:
        link.symlink_to(tree / "2026-12-01", target_is_directory=True)
    except OSError:
        pytest.skip("symlinks not permitted here")
    assert link_clips(tree, tmp_path / "B", {}) == (3, 0)
    assert not (tmp_path / "B/stray.txt").exists()
    assert not (tmp_path / "B/2026-12-02").exists()


def test_falls_back_to_copy_when_link_is_refused(tree, tmp_path, monkeypatch):
    def refuse(*_a, **_k):
        raise OSError(18, "cross-device")

    monkeypatch.setattr(os, "link", refuse)
    assert link_clips(tree, tmp_path / "B", {}) == (3, 0)
    assert (tmp_path / "B/2026-12-01/Northern_Cardinal/c.mp3").read_bytes() == b"x"


def test_missing_source_links_nothing(tmp_path):
    assert link_clips(tmp_path / "nope", tmp_path / "B", {}) == (0, 0)


def test_stale_part_file_does_not_block_the_copy(tree, tmp_path, monkeypatch):
    stale = tmp_path / "B/2026-12-01/Northern_Cardinal/c.mp3.part"
    _touch(stale, b"trunc")

    def refuse(*_a, **_k):
        raise OSError(errno.EXDEV, "cross-device")

    monkeypatch.setattr(os, "link", refuse)
    assert link_clips(tree, tmp_path / "B", {}) == (3, 0)
    assert (tmp_path / "B/2026-12-01/Northern_Cardinal/c.mp3").read_bytes() == b"x"
    assert not stale.exists()


def test_failed_copy_leaves_no_clip_or_part(tree, tmp_path, monkeypatch):
    def refuse(*_a, **_k):
        raise OSError(errno.EXDEV, "cross-device")

    def boom(src, dst):
        Path(dst).write_bytes(b"tr")
        raise OSError(errno.ENOSPC, "disk full")

    monkeypatch.setattr(os, "link", refuse)
    monkeypatch.setattr(shutil, "copyfile", boom)
    with pytest.raises(OSError):
        link_clips(tree, tmp_path / "B", {})
    folder = tmp_path / "B/2026-12-01"
    assert not [p for p in folder.rglob("*") if p.is_file()]


def test_other_link_errors_are_raised(tree, tmp_path, monkeypatch):
    def deny(*_a, **_k):
        raise OSError(errno.EACCES, "denied")

    monkeypatch.setattr(os, "link", deny)
    with pytest.raises(OSError):
        link_clips(tree, tmp_path / "B", {})


def test_clip_that_vanishes_midway_is_skipped(tree, tmp_path, monkeypatch):
    # Legacy keeps pruning clips during the import: os.link finds the clip gone.
    real_link = os.link

    def vanish(src, dst):
        if Path(src).name == "c.mp3":
            raise FileNotFoundError(errno.ENOENT, "gone", str(src))
        return real_link(src, dst)

    monkeypatch.setattr(os, "link", vanish)
    assert link_clips(tree, tmp_path / "B", {}) == (2, 1)
    assert not (tmp_path / "B/2026-12-01/Northern_Cardinal/c.mp3").exists()


def test_clip_that_vanishes_during_the_copy_is_skipped(tree, tmp_path, monkeypatch):
    def refuse(*_a, **_k):
        raise OSError(errno.EXDEV, "cross-device")

    real_copy = shutil.copyfile

    def vanish(src, dst):
        if Path(src).name == "h.mp3":
            raise FileNotFoundError(errno.ENOENT, "gone", str(src))
        return real_copy(src, dst)

    monkeypatch.setattr(os, "link", refuse)
    monkeypatch.setattr(shutil, "copyfile", vanish)
    assert link_clips(tree, tmp_path / "B", {}) == (2, 1)
    folder = tmp_path / "B/2026-12-01/Coopers_Hawk"
    assert not [p for p in folder.rglob("*") if p.is_file()]


def test_folder_that_vanishes_midway_is_skipped(tree, tmp_path, monkeypatch):
    real_iterdir = Path.iterdir

    def iterdir(self):
        if self.name == "House_Wren":
            raise FileNotFoundError(errno.ENOENT, "gone", str(self))
        return real_iterdir(self)

    monkeypatch.setattr(Path, "iterdir", iterdir)
    assert link_clips(tree, tmp_path / "B", {}) == (2, 1)
    assert not (tmp_path / "B/2026-12-01/House_Wren").exists()
