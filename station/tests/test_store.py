"""Tests for songbook.store: schema, clips and saving detections."""
import shutil
import sqlite3
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import pytest

from songbook import store as store_mod
from songbook.analyzer import Detection, RecordingInfo
from songbook.config import SettingsSource
from songbook.store import Store, StoreError, clip_name, ensure_schema

WREN = Path(__file__).resolve().parent / "testdata" / "wren.wav"


def find_ffmpeg():
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


FFMPEG = find_ffmpeg()
needs_ffmpeg = pytest.mark.skipif(FFMPEG is None, reason="no ffmpeg available")


def clip_seconds(path):
    """Duration of an mp3 from ffmpeg's own report."""
    out = subprocess.run([FFMPEG, "-i", str(path), "-f", "null", "-"], capture_output=True, text=True).stderr
    last = [ln for ln in out.splitlines() if "time=" in ln][-1]
    h, m, s = last.split("time=")[1].split()[0].split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def det(start_s=6.0, stream=None, common="Eurasian Wren's Song", confidence=0.8312, path=WREN):
    start = datetime(2026, 7, 6, 9, 59, 40)
    return Detection(
        date="2026-07-06", time="09:59:46", sci="Troglodytes troglodytes", common=common,
        confidence=confidence, lat=51.5, lon=-0.1, cutoff=0.7, week=27, sensitivity=1.25, overlap=0.0,
        start_s=start_s, end_s=start_s + 3.0, recording=RecordingInfo(path, start, stream))


@pytest.fixture
def env(tmp_path, monkeypatch):
    if sys.platform == "win32":
        real = store_mod.clip_name
        monkeypatch.setattr(store_mod, "clip_name", lambda d: real(d).replace(":", "-"))
    conf = tmp_path / "songbook.conf"
    conf.write_text("")
    db = tmp_path / "data" / "songbook.db"
    clips = tmp_path / "data" / "clips"
    return SettingsSource(conf), db, clips


def make(env, **kw):
    src, db, clips = env
    kw.setdefault("sleep", lambda s: None)
    kw.setdefault("busy_timeout_ms", 50)
    return Store(src, db, clips, ffmpeg=FFMPEG or "ffmpeg", **kw)


def rows(db):
    con = sqlite3.connect(db)
    try:
        return con.execute("SELECT * FROM detections").fetchall()
    finally:
        con.close()


def test_clip_name_contract():
    assert clip_name(det()) == "Eurasian_Wrens_Song-83-2026-07-06-songbook-09:59:46.mp3"
    assert clip_name(det(stream=2)) == "Eurasian_Wrens_Song-83-2026-07-06-songbook-RTSP_2-09:59:46.mp3"


def test_schema_created(tmp_path):
    db = tmp_path / "sub" / "songbook.db"
    ensure_schema(db)
    con = sqlite3.connect(db)
    cols = [r[1] for r in con.execute("PRAGMA table_info(detections)")]
    assert cols == ["Date", "Time", "Sci_Name", "Com_Name", "Confidence", "Lat", "Lon", "Cutoff", "Week",
                    "Sens", "Overlap", "File_Name"]
    notnull = {r[1]: r[3] for r in con.execute("PRAGMA table_info(detections)")}
    assert notnull["Sci_Name"] and notnull["Com_Name"] and notnull["File_Name"]
    idx = {r[1]: r[0] for r in con.execute("SELECT type, name FROM sqlite_master WHERE type='index'")}
    assert {"detections_Com_Name", "detections_Sci_Name", "detections_Date_Time"} <= set(idx)
    sql = con.execute("SELECT sql FROM sqlite_master WHERE name='detections_Date_Time'").fetchone()[0]
    assert "Date DESC" in sql and "Time DESC" in sql
    assert con.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    con.close()


def test_schema_keeps_existing_rows(tmp_path):
    db = tmp_path / "songbook.db"
    ensure_schema(db)
    con = sqlite3.connect(db)
    con.execute("INSERT INTO detections VALUES ('2026-01-01','01:00:00','a','b',0.9,1,2,0.7,1,1.25,0,'f.mp3')")
    con.commit()
    con.close()
    ensure_schema(db)
    assert len(rows(db)) == 1


@needs_ffmpeg
def test_save_one_clip_and_row(env):
    s = make(env)
    s.save([det()])
    _, db, clips = env
    name = store_mod.clip_name(det())
    clip = clips / "By_Date" / "2026-07-06" / "Eurasian_Wrens_Song" / name
    assert clip.is_file()
    assert clip_seconds(clip) == pytest.approx(6.0, abs=0.15)
    assert rows(db) == [("2026-07-06", "09:59:46", "Troglodytes troglodytes", "Eurasian Wren's Song", 0.8312,
                         51.5, -0.1, 0.7, 27, 1.25, 0.0, name)]
    assert not list(clip.parent.glob(".tmp*"))


@needs_ffmpeg
@pytest.mark.parametrize("start,expected", [(0.0, 4.5), (12.0, 4.5), (6.0, 6.0)])
def test_clip_clamped_to_recording(env, start, expected):
    s = make(env)
    s.save([det(start_s=start)])
    clip = next(env[2].rglob("*.mp3"))
    assert clip_seconds(clip) == pytest.approx(expected, abs=0.15)


@needs_ffmpeg
def test_clip_follows_extraction_length_setting(env):
    env[0]._path.write_text("EXTRACTION_LENGTH=9\n")
    make(env).save([det()])
    assert clip_seconds(next(env[2].rglob("*.mp3"))) == pytest.approx(9.0, abs=0.15)


@needs_ffmpeg
def test_shared_clip_reused(env):
    d1, d2 = det(), det()
    d2 = Detection(**{**d1.__dict__, "sci": "Other sp", "common": "Eurasian Wren's Song"})
    s = make(env)
    s.save([d1, d2])
    assert len(rows(env[1])) == 2
    assert len(list(env[2].rglob("*.mp3"))) == 1


@needs_ffmpeg
def test_existing_clip_not_recut(env):
    s = make(env)
    s.save([det()])
    clip = next(env[2].rglob("*.mp3"))
    clip.write_bytes(b"sentinel")
    s.save([det()])
    assert clip.read_bytes() == b"sentinel"
    assert len(rows(env[1])) == 2


@needs_ffmpeg
def test_ffmpeg_failure_skips_row(env, tmp_path):
    bad = tmp_path / "bad.wav"
    shutil.copy(WREN, bad)
    s = make(env)
    # second detection's source is unreadable by ffmpeg but has a valid header
    bad2 = tmp_path / "bad2.wav"
    bad2.write_bytes(WREN.read_bytes()[:200])
    good = det()
    other = det(common="Blue Jay", path=bad2)
    s.save([other, good])
    got = rows(env[1])
    assert [r[3] for r in got] == ["Eurasian Wren's Song"]
    assert not list(env[2].rglob(".tmp*"))


@needs_ffmpeg
def test_locked_database_raises_and_leaves_nothing(env):
    s = make(env, busy_timeout_ms=20)
    delays = []
    s._sleep = delays.append
    other = sqlite3.connect(env[1], isolation_level=None)
    other.execute("BEGIN EXCLUSIVE")
    try:
        with pytest.raises(StoreError):
            s.save([det()])
    finally:
        other.execute("ROLLBACK")
        other.close()
    assert delays == [1, 2, 4, 8, 16]
    assert rows(env[1]) == []
    assert not list(env[2].rglob("*.mp3")) if env[2].exists() else True


@needs_ffmpeg
def test_retry_succeeds_when_lock_released(env):
    s = make(env, busy_timeout_ms=20)
    other = sqlite3.connect(env[1], isolation_level=None)
    other.execute("BEGIN EXCLUSIVE")

    def release(_):
        other.execute("ROLLBACK")

    s._sleep = release
    s.save([det()])
    other.close()
    assert len(rows(env[1])) == 1


# ---- one ffmpeg run per recording

def ffmpeg_spy(monkeypatch, fail_batches=False):
    """Record every clip-cutting ffmpeg run's output count; optionally fail the multi-clip runs."""
    runs = []
    real_run = subprocess.run

    def spy(cmd, **kw):
        outputs = cmd.count("libmp3lame")
        if outputs:
            runs.append(outputs)
            if fail_batches and outputs > 1:
                return subprocess.CompletedProcess(cmd, 1, b"", b"simulated failure")
        return real_run(cmd, **kw)

    monkeypatch.setattr(store_mod.subprocess, "run", spy)
    return runs


def three():
    return [det(start_s=0.0, common="Blue Jay"), det(start_s=6.0), det(start_s=12.0, common="Song Sparrow")]


@needs_ffmpeg
def test_one_ffmpeg_run_cuts_every_clip_of_a_recording(env, monkeypatch):
    runs = ffmpeg_spy(monkeypatch)
    assert make(env).save(three()) == 3
    assert runs == [3]
    clips = {p.name.split("-")[0]: p for p in env[2].rglob("*.mp3")}
    assert {k: round(clip_seconds(v), 1) for k, v in clips.items()} == pytest.approx(
        {"Blue_Jay": 4.5, "Eurasian_Wrens_Song": 6.0, "Song_Sparrow": 4.5}, abs=0.15)
    assert not list(env[2].rglob(".tmp*"))


@needs_ffmpeg
def test_failed_batch_falls_back_to_one_clip_at_a_time(env, monkeypatch):
    runs = ffmpeg_spy(monkeypatch, fail_batches=True)
    assert make(env).save(three()) == 3
    assert runs == [3, 1, 1, 1]
    assert len(list(env[2].rglob("*.mp3"))) == 3
    assert not list(env[2].rglob(".tmp*"))


@needs_ffmpeg
def test_one_bad_clip_in_a_failed_batch_loses_only_itself(env, monkeypatch):
    ffmpeg_spy(monkeypatch, fail_batches=True)
    s = make(env)
    real_cut = s._cut
    s._cut = lambda d, path, length: d.common != "Blue Jay" and real_cut(d, path, length)
    assert s.save(three()) == 2
    assert sorted(r[3] for r in rows(env[1])) == ["Eurasian Wren's Song", "Song Sparrow"]
    assert len(list(env[2].rglob("*.mp3"))) == 2


def test_batch_cuts_each_new_clip_once_and_reuses_existing(env):
    s = make(env)
    batches = []
    created = []
    s._cut = fake_cut(created)

    def batch(items, length):
        batches.append([path.name for _, path in items])
        return set()  # nothing cut: every clip falls back to _cut

    s._cut_batch = batch
    s.save([det(start_s=0.0)])
    assert batches == []  # a lone clip goes straight to _cut
    jay = det(common="Blue Jay")
    assert s.save([det(start_s=0.0), jay, jay, det(common="Song Sparrow")]) == 4
    assert batches == [[store_mod.clip_name(jay), store_mod.clip_name(det(common="Song Sparrow"))]]
    assert len(created) == 3


# ---- caller contract: row count, any sqlite error -> StoreError

def fake_cut(created):
    def cut(d, path, length):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"mp3")
        created.append(path)
        return True
    return cut


def test_save_returns_rows_saved(env):
    s = make(env)
    created = []
    s._cut = fake_cut(created)
    assert s.save([det(), det(common="Blue Jay")]) == 2
    assert s.save([]) == 0
    s._cut = lambda d, path, length: False
    assert s.save([det(common="Song Sparrow")]) == 0
    assert len(rows(env[1])) == 2


def test_any_sqlite_error_becomes_store_error_and_removes_clips(env):
    s = make(env)
    created = []
    s._cut = fake_cut(created)

    def broken(values):
        raise sqlite3.DatabaseError("database disk image is malformed")

    s._write = broken
    with pytest.raises(StoreError) as info:
        s.save([det()])
    assert isinstance(info.value.__cause__, sqlite3.DatabaseError)
    assert created and not any(p.exists() for p in created)


class _FailingConnection:
    """Insert fails with IntegrityError, then ROLLBACK fails too."""

    def execute(self, sql, *args):
        if sql == "ROLLBACK":
            raise sqlite3.OperationalError("cannot rollback - no transaction is active")

    def executemany(self, sql, values):
        raise sqlite3.IntegrityError("NOT NULL constraint failed: detections.Sci_Name")

    def close(self):
        pass


def test_failed_rollback_does_not_mask_original_error(env, monkeypatch):
    s = make(env)
    s._cut = fake_cut([])
    monkeypatch.setattr(store_mod, "_connect", lambda db, ms: _FailingConnection())
    with pytest.raises(StoreError) as info:
        s.save([det()])
    assert isinstance(info.value.__cause__, sqlite3.IntegrityError)
