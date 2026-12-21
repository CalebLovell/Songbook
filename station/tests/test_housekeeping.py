"""Tests for songbook.housekeeping: clip purge, full-disk keep mode and the incoming folder."""
import json
import logging
import os
import sqlite3
import sys
from collections import namedtuple
from dataclasses import replace
from pathlib import Path

import pytest

from songbook.analyzer import RecordingInfo, parse_recording_name
from songbook.config import Settings
from songbook.housekeeping import ClipInfo, Housekeeper, parse_clip_name, purge_candidates

WINDOWS = sys.platform == "win32"
# Windows can't create names containing ':'; stand in a look-alike and map it back when parsing.
COLON = "꞉" if WINDOWS else ":"
NOW = 1_000_000.0
Usage = namedtuple("Usage", "total used free")


def parse_clip(path):
    return parse_clip_name(Path(path).name.replace(COLON, ":"))


def parse_rec(path):
    info = parse_recording_name(Path(Path(path).name.replace(COLON, ":")))
    return RecordingInfo(Path(path), info.start, info.stream)


def clip(root, species, pct, day="2026-12-01", clock="06:00:00", stream=None):
    rtsp = f"RTSP_{stream}-" if stream else ""
    folder = root / "By_Date" / day / species
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{species}-{pct}-{day}-songbook-{rtsp}{clock.replace(':', COLON)}.mp3"
    path.write_bytes(b"\0" * 1000)
    return path


def rec(folder, clock, stream=None, age_s=0.0, size=100):
    rtsp = f"RTSP_{stream}-" if stream else ""
    path = folder / f"2026-12-12-songbook-{rtsp}{clock.replace(':', COLON)}.wav"
    path.write_bytes(b"\0" * size)
    os.utime(path, (NOW - age_s, NOW - age_s))
    return path


class FakeSource:
    def __init__(self, settings):
        self.settings = settings

    def current(self):
        return self.settings


class FakeRecorder:
    def __init__(self):
        self.calls = []

    def pause(self):
        self.calls.append("pause")

    def resume(self):
        self.calls.append("resume")


# ---- clip names

def test_parse_clip_name_from_the_right():
    info = parse_clip_name("Black-capped_Chickadee-83-2026-12-12-songbook-RTSP_1-06:31:18.mp3")
    assert info == ClipInfo("Black-capped_Chickadee", 83, "2026-12-12", "06:31:18")
    assert parse_clip_name("Blue_Jay-7-2026-12-12-songbook-06:31:18.mp3") == ClipInfo(
        "Blue_Jay", 7, "2026-12-12", "06:31:18")


@pytest.mark.parametrize("bad", ["notes.txt", "Blue_Jay-2026-12-12-songbook-06:31:18.mp3",
                                 "Blue_Jay-x-2026-12-12-songbook-06:31:18.mp3", "-50-2026-12-12-songbook-06:31:18.mp3",
                                 "Blue_Jay-50-2026-12-12-songbook-06:31:18.wav"])
def test_parse_clip_name_rejects(bad):
    assert parse_clip_name(bad) is None


# ---- purge order

def test_purge_candidates_keep_best_per_species_in_order(tmp_path):
    a = [clip(tmp_path, "Aaa", 50 + i, day=f"2026-12-{1 + i % 3:02d}", clock=f"06:00:{i:02d}") for i in range(15)]
    b = [clip(tmp_path, "Bbb", 60 + i) for i in range(5)]
    c = [clip(tmp_path, "Ccc", 70 + i, clock=f"07:00:{i:02d}") for i in range(12)]
    got = purge_candidates(tmp_path, 10, set(), parse=parse_clip)
    # lowest five of Aaa (50..54) and lowest two of Ccc (70, 71): lowest confidence first
    assert got == [a[0], a[1], a[2], a[3], a[4], c[0], c[1]]
    assert not set(got) & set(b)


def test_purge_candidates_ties_oldest_first_and_keep_newer(tmp_path):
    old = clip(tmp_path, "Aaa", 80, day="2026-11-01")
    mid = clip(tmp_path, "Aaa", 80, day="2026-11-02", clock="05:00:00")
    mid2 = clip(tmp_path, "Aaa", 80, day="2026-11-02", clock="06:00:00")
    new = clip(tmp_path, "Aaa", 80, day="2026-11-03")
    assert purge_candidates(tmp_path, 1, set(), parse=parse_clip) == [old, mid, mid2]
    assert new.exists()


def test_purge_candidates_skip_protected_and_unparseable(tmp_path):
    low = clip(tmp_path, "Aaa", 10)
    mid = clip(tmp_path, "Aaa", 20, clock="06:00:01")
    clip(tmp_path, "Aaa", 90, clock="06:00:02")
    junk = tmp_path / "By_Date" / "2026-12-01" / "Aaa" / "odd-name.mp3"
    junk.write_bytes(b"x")
    assert purge_candidates(tmp_path, 1, {low}, parse=parse_clip) == [mid]


def test_purge_candidates_skip_clips_being_written(tmp_path):
    done = clip(tmp_path, "Aaa", 10)
    partial = done.with_name(f".tmp-4242-{done.name}")  # store.py's in-progress name
    partial.write_bytes(b"x")
    hidden = done.with_name(f".{done.name}")
    hidden.write_bytes(b"x")
    assert purge_candidates(tmp_path, 0, set(), parse=parse_clip) == [done]


def test_purge_candidates_keep_zero_and_missing_root(tmp_path):
    only = clip(tmp_path, "Aaa", 10)
    assert purge_candidates(tmp_path, 0, set(), parse=parse_clip) == [only]
    assert purge_candidates(tmp_path / "nope", 0, set()) == []


# ---- Housekeeper helpers

class Disk:
    """Fake disk_usage: one filesystem for everything, usage = base + per_clip % per clip file."""

    def __init__(self, data_dir, base=90.0, per_clip=1.0):
        self.data_dir = data_dir
        self.base = base
        self.per_clip = per_clip
        self.measured = []

    def __call__(self, path):
        path = Path(path)
        self.measured.append(path.name)
        clips = list((self.data_dir / "clips").rglob("*.mp3"))
        used = min(self.base + self.per_clip * len(clips), 100.0)
        return Usage(100.0, used, 100.0 - used)


INCOMING_BYTES = 1000  # stand-in tmpfs size: a default 100-byte recording fills 10 %


def make(tmp_path, disk, recorder=None, busy=None, **settings):
    data_dir = tmp_path / "data"
    (data_dir / "incoming").mkdir(parents=True, exist_ok=True)
    (data_dir / "clips" / "By_Date").mkdir(parents=True, exist_ok=True)
    disk.data_dir = data_dir
    source = FakeSource(Settings(data_dir=data_dir, **settings))
    hk = Housekeeper(source, data_dir, recorder or FakeRecorder(), disk_usage=disk, now=lambda: NOW,
                     parse_clip=parse_clip, parse_recording=parse_rec, incoming_capacity=INCOMING_BYTES,
                     busy=busy or set)
    return hk, data_dir


def state(data_dir):
    return json.loads((data_dir / ".songbook-state.json").read_text(encoding="utf-8"))


# ---- full disk: purge

def test_purge_stops_once_under_threshold_minus_two(tmp_path):
    disk = Disk(None, base=40.0, per_clip=1.0)
    hk, data = make(tmp_path, disk, purge_threshold=95, purge_keep_per_species=0)
    root = data / "clips"
    clips = [clip(root, "Aaa", i + 1, clock=f"06:{i // 60:02d}:{i % 60:02d}") for i in range(60)]
    # 40 + 60 clips = 100 %; one batch of 25 brings it to 75 %, under 95 - 2
    hk.run_once()
    assert [p for p in clips if p.exists()] == clips[25:]
    assert disk.measured.count("clips") >= 2


def test_purge_keeps_going_in_batches_until_under(tmp_path):
    disk = Disk(None, base=0.0, per_clip=1.0)
    hk, data = make(tmp_path, disk, purge_threshold=50, purge_keep_per_species=0)
    root = data / "clips"
    clips = [clip(root, "Aaa", 1 + i % 99, day=f"2026-11-{1 + i // 30:02d}", clock=f"06:00:{i % 30:02d}")
             for i in range(90)]
    hk.run_once()  # 90 -> 65 -> 40 (< 48): two batches
    assert sum(p.exists() for p in clips) == 40


def test_purge_removes_empty_folders_and_keeps_rows(tmp_path, caplog):
    disk = Disk(None, base=95.0, per_clip=0.0)
    hk, data = make(tmp_path, disk, purge_keep_per_species=1)
    root = data / "clips"
    gone = clip(root, "Aaa", 10, day="2026-11-01")
    clip(root, "Aaa", 90, day="2026-11-02")
    caplog.set_level(logging.INFO)
    hk.run_once()
    assert not gone.exists()
    assert not (root / "By_Date" / "2026-11-01").exists()
    assert (root / "By_Date" / "2026-11-02" / "Aaa").is_dir()
    assert (root / "By_Date").is_dir()
    assert any("deleted 1 clip" in r.getMessage() for r in caplog.records)


def test_purge_protects_confirmed_reviews(tmp_path):
    disk = Disk(None, base=99.0, per_clip=0.0)
    hk, data = make(tmp_path, disk, purge_keep_per_species=0)
    root = data / "clips"
    keep = clip(root, "Aaa", 10)
    gone = clip(root, "Aaa", 20, clock="06:00:01")
    con = sqlite3.connect(data / "songbook.db")
    con.execute("CREATE TABLE reviews (Date TEXT, Time TEXT, Com_Name TEXT, File_Name TEXT, action TEXT, "
                "confidence REAL, reviewed_at TEXT)")
    con.execute("INSERT INTO reviews VALUES ('2026-12-01', '06:00:00', 'Aaa', ?, 'confirmed', 0.1, 'x')",
                (keep.name,))
    con.execute("INSERT INTO reviews VALUES ('2026-12-01', '06:00:01', 'Aaa', ?, 'rejected', 0.2, 'x')",
                (gone.name,))
    con.commit()
    con.close()
    hk.run_once()
    assert keep.exists()
    assert not gone.exists()


def test_under_threshold_deletes_nothing(tmp_path):
    disk = Disk(None, base=50.0)
    hk, data = make(tmp_path, disk, purge_keep_per_species=0)
    one = clip(data / "clips", "Aaa", 10)
    hk.run_once()
    assert one.exists()


# ---- full disk: keep

def test_keep_mode_pauses_then_resumes_recorder(tmp_path, caplog):
    disk = Disk(None, base=96.0, per_clip=0.0)
    recorder = FakeRecorder()
    hk, data = make(tmp_path, disk, recorder, full_disk="keep", purge_keep_per_species=0)
    one = clip(data / "clips", "Aaa", 10)
    hk.run_once()
    assert recorder.calls == ["pause"]
    assert one.exists()
    assert any(r.levelno == logging.WARNING and "pausing" in r.getMessage() for r in caplog.records)
    hk.run_once()  # still full: no second pause
    disk.base = 95.0  # at the threshold: stay paused
    hk.run_once()
    assert recorder.calls == ["pause"]
    disk.base = 94.5
    hk.run_once()
    assert recorder.calls == ["pause", "resume"]
    hk.run_once()
    assert recorder.calls == ["pause", "resume"]


def test_paused_recording_resumes_when_switched_to_purge_with_a_higher_threshold(tmp_path):
    # Usage sits between the new threshold - 2 and the new threshold, so purge never runs.
    disk = Disk(None, base=96.0, per_clip=0.0)
    recorder = FakeRecorder()
    hk, data = make(tmp_path, disk, recorder, full_disk="keep", purge_threshold=95)
    hk.run_once()
    assert recorder.calls == ["pause"]
    hk._settings.settings = replace(hk._settings.settings, full_disk="purge", purge_threshold=97)
    hk.run_once()
    assert recorder.calls == ["pause", "resume"]


def test_paused_recording_resumes_when_the_keep_threshold_is_raised(tmp_path):
    disk = Disk(None, base=96.0, per_clip=0.0)
    recorder = FakeRecorder()
    hk, data = make(tmp_path, disk, recorder, full_disk="keep", purge_threshold=95)
    hk.run_once()
    hk._settings.settings = replace(hk._settings.settings, purge_threshold=97)
    hk.run_once()
    assert recorder.calls == ["pause", "resume"]


# ---- incoming folder

def test_overfull_incoming_drops_oldest_ready_not_newest_per_source(tmp_path, caplog):
    disk = Disk(None, base=0.0)
    hk, data = make(tmp_path, disk)
    inc = data / "incoming"
    mic = [rec(inc, f"06:00:{s:02d}") for s in (0, 15, 30, 45)]
    rtsp = [rec(inc, f"06:00:{s:02d}", stream=1) for s in (1, 16, 31)]
    stream2 = rec(inc, "05:00:00", stream=2, age_s=600)  # lone and quiet, but newest of its source
    # 8 files = 80 %: not over 80 %
    hk.run_once()
    assert all(p.exists() for p in mic + rtsp + [stream2])
    extra = rec(inc, "06:01:00", age_s=0)  # 9 files = 90 % -> drop until under 60 %: 4 files
    hk.run_once()
    gone = [p for p in mic + rtsp + [stream2, extra] if not p.exists()]
    assert gone == [mic[0], mic[1], rtsp[0], rtsp[1]]
    assert stream2.exists() and rtsp[-1].exists() and extra.exists()
    assert state(data)["dropped_recordings"] == 4
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING and "dropped" in r.getMessage()]
    assert len(warnings) == 4


def test_overfull_incoming_never_drops_newest_even_if_still_over(tmp_path):
    disk = Disk(None, base=0.0)
    hk, data = make(tmp_path, disk)
    inc = data / "incoming"
    a = rec(inc, "06:00:00", age_s=100, size=450)
    b = rec(inc, "06:00:15", age_s=100, size=450)
    hk.run_once()
    assert not a.exists() and b.exists()
    assert state(data)["dropped_recordings"] == 1
    hk.run_once()
    assert b.exists()
    assert state(data)["dropped_recordings"] == 1


def test_counter_survives_a_new_housekeeper(tmp_path):
    disk = Disk(None, base=0.0)
    hk, data = make(tmp_path, disk)
    inc = data / "incoming"
    rec(inc, "06:00:00", size=450)
    rec(inc, "06:00:15", size=450)
    hk.run_once()
    hk2, _ = make(tmp_path, disk)
    rec(inc, "06:00:30", size=450)
    hk2.run_once()
    st = state(data)
    assert st["dropped_recordings"] == 2
    assert "last_run" in st
    assert not list(data.glob(".songbook-state.json.*"))


def test_incoming_on_a_busy_disk_with_little_audio_drops_nothing(tmp_path):
    """No tmpfs mounted: incoming shares an 85 %-full data disk but holds only a few MB of WAVs."""
    disk = Disk(None, base=85.0, per_clip=0.0)
    data = tmp_path / "data"
    disk.data_dir = data
    inc = data / "incoming"
    inc.mkdir(parents=True)
    files = [rec(inc, f"06:00:{s:02d}", size=1_000_000) for s in (0, 15, 30, 45)]
    hk = Housekeeper(FakeSource(Settings(data_dir=data)), data, FakeRecorder(), disk_usage=disk, now=lambda: NOW,
                     parse_recording=parse_rec)
    hk.run_once()
    assert all(p.exists() for p in files)
    assert state(data)["dropped_recordings"] == 0


def test_incoming_fill_is_wav_bytes_against_64_mb():
    from songbook.housekeeping import INCOMING_CAPACITY
    assert INCOMING_CAPACITY == 64 * 1024 * 1024


def test_overfull_incoming_skips_the_file_being_analysed(tmp_path):
    disk = Disk(None, base=0.0)
    busy = set()
    hk, data = make(tmp_path, disk, busy=lambda: set(busy))
    inc = data / "incoming"
    a = rec(inc, "06:00:00", size=300)
    b = rec(inc, "06:00:15", size=300)
    c = rec(inc, "06:00:30", size=300)
    busy.add(a)
    hk.run_once()  # 90 %: a is busy, c is newest, so only b can go (-> 60 %, not under; nothing else)
    assert a.exists() and not b.exists() and c.exists()
    assert state(data)["dropped_recordings"] == 1


def test_stale_files_in_incoming_are_deleted(tmp_path):
    disk = Disk(None, base=0.0)
    hk, data = make(tmp_path, disk)
    inc = data / "incoming"
    old_junk = inc / "junk.tmp"
    old_junk.write_bytes(b"x")
    os.utime(old_junk, (NOW - 3601, NOW - 3601))
    new_junk = inc / "fresh.tmp"
    new_junk.write_bytes(b"x")
    os.utime(new_junk, (NOW - 3000, NOW - 3000))
    stuck = rec(inc, "00:00:00", age_s=6 * 3600 + 1)
    young = rec(inc, "01:00:00", age_s=5 * 3600)
    hk.run_once()
    assert not old_junk.exists() and new_junk.exists()
    assert not stuck.exists() and young.exists()


def test_run_once_survives_missing_folders_and_disk_errors(tmp_path):
    def broken(path):
        raise OSError("no such filesystem")

    data = tmp_path / "data"
    hk = Housekeeper(FakeSource(Settings(data_dir=data)), data, FakeRecorder(), disk_usage=broken, now=lambda: NOW)
    hk.run_once()
    assert state(data)["dropped_recordings"] == 0


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


class FakeStop:
    """Stop event whose wait() moves the fake clock on; set once the clock passes `until`."""

    def __init__(self, clock, until):
        self.clock = clock
        self.until = until

    def is_set(self):
        return self.clock.t >= self.until

    def wait(self, timeout):
        self.clock.t += timeout
        return self.is_set()


def test_incoming_is_checked_every_20_s_between_full_passes(tmp_path):
    disk = Disk(None, base=0.0)
    data = tmp_path / "data"
    clock = FakeClock()
    hk = Housekeeper(FakeSource(Settings(data_dir=data)), data, FakeRecorder(), disk_usage=disk, now=lambda: NOW,
                     clock=clock)
    full, incoming = [], []
    hk.run_once = lambda: full.append(clock.t)
    hk.check_incoming = lambda: incoming.append(clock.t)
    hk.run(FakeStop(clock, until=610))
    assert full == [0, 300, 600]
    assert incoming == [float(t) for t in range(20, 600, 20) if t != 300]


def test_check_incoming_drops_and_counts_without_a_disk_pass(tmp_path):
    disk = Disk(None, base=99.0)
    recorder = FakeRecorder()
    hk, data = make(tmp_path, disk, recorder, full_disk="keep")
    inc = data / "incoming"
    a = rec(inc, "06:00:00", age_s=100, size=450)
    b = rec(inc, "06:00:15", age_s=100, size=450)
    hk.check_incoming()
    assert not a.exists() and b.exists()
    assert state(data)["dropped_recordings"] == 1
    assert disk.measured == [] and recorder.calls == []


def test_run_loops_until_stopped(tmp_path):
    import threading

    disk = Disk(None, base=0.0)
    hk, data = make(tmp_path, disk)
    stop = threading.Event()
    calls = []
    hk.run_once = lambda: (calls.append(1), stop.set() if len(calls) >= 2 else None)
    hk._interval = 0.01
    hk.run(stop)
    assert len(calls) == 2
