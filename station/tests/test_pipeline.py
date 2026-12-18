"""Tests for songbook.pipeline: finding finished recordings and the analysis loop."""
import os
import re
import shutil
import sqlite3
import sys
import threading
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from songbook import pipeline as pipeline_mod
from songbook import store as store_mod
from songbook.analyzer import RecordingInfo, parse_recording_name
from songbook.config import Settings, SettingsSource
from songbook.pipeline import Analyzer, finished_recordings
from songbook.store import StoreError

TESTDATA = Path(__file__).resolve().parent / "testdata"
MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
WREN_START = datetime(2026, 7, 6, 9, 59, 40)
WINDOWS = sys.platform == "win32"
# Windows can't create names containing ':'; stand in a look-alike and map it back when parsing.
COLON = "꞉" if WINDOWS else ":"
NOW = 1_000_000.0


def parse(path):
    info = parse_recording_name(Path(Path(path).name.replace(COLON, ":")))
    return RecordingInfo(Path(path), info.start, info.stream)


def name(clock, stream=None, day="2026-12-12"):
    rtsp = f"RTSP_{stream}-" if stream else ""
    return f"{day}-songbook-{rtsp}{clock.replace(':', COLON)}.wav"


def touch(folder, filename, age_s, size=100):
    path = folder / filename
    path.write_bytes(b"\0" * size)
    os.utime(path, (NOW - age_s, NOW - age_s))
    return path


def ready(folder, length=15):
    return [p.name for p in finished_recordings(folder, length, now=lambda: NOW, parse=parse)]


# ---- finished_recordings

def test_lone_recording_still_changing_is_not_ready(tmp_path):
    touch(tmp_path, name("06:31:15"), age_s=1)
    assert ready(tmp_path) == []


def test_lone_recording_quiet_long_enough_is_ready(tmp_path):
    touch(tmp_path, name("06:31:15"), age_s=19.9)
    assert ready(tmp_path) == []
    touch(tmp_path, name("06:31:15"), age_s=20)
    assert ready(tmp_path) == [name("06:31:15")]
    assert ready(tmp_path, length=30) == []


def test_later_file_from_same_source_makes_earlier_ready(tmp_path):
    touch(tmp_path, name("06:31:15"), age_s=0)
    touch(tmp_path, name("06:31:30"), age_s=0)
    assert ready(tmp_path) == [name("06:31:15")]


def test_sources_are_independent(tmp_path):
    touch(tmp_path, name("06:31:15"), age_s=0)
    touch(tmp_path, name("06:31:16", stream=1), age_s=0)
    touch(tmp_path, name("06:31:31", stream=1), age_s=0)
    touch(tmp_path, name("06:31:17", stream=2), age_s=0)
    assert ready(tmp_path) == [name("06:31:16", stream=1)]


def test_oldest_first_by_name_time(tmp_path):
    files = [name("23:59:50", day="2026-12-11"), name("00:00:05"), name("00:00:20"), name("00:00:35")]
    for f in reversed(files):
        touch(tmp_path, f, age_s=0)
    assert ready(tmp_path) == files[:3]


def test_ignores_other_files_and_folders(tmp_path):
    touch(tmp_path, "notes.txt", age_s=100)
    (tmp_path / name("06:31:00")).mkdir()
    assert ready(tmp_path) == []
    assert finished_recordings(tmp_path / "missing", 15) == []


def test_unparseable_wav_ready_once_quiet(tmp_path):
    touch(tmp_path, "junk.wav", age_s=1)
    assert ready(tmp_path) == []
    touch(tmp_path, "junk.wav", age_s=30)
    assert ready(tmp_path) == ["junk.wav"]


@pytest.mark.skipif(WINDOWS, reason="contract names contain ':'")
def test_contract_names_with_default_parser(tmp_path):
    a = touch(tmp_path, "2026-12-12-songbook-06:31:15.wav", age_s=0)
    touch(tmp_path, "2026-12-12-songbook-06:31:30.wav", age_s=0)
    assert finished_recordings(tmp_path, 15, now=lambda: NOW) == [a]


# ---- Analyzer with fakes

class FakeSource:
    def __init__(self, settings=None):
        self.settings = settings or Settings()

    def current(self):
        return self.settings


class FakeClassifier:
    """1000 classes; Homo sapiens sits at `human_rank` (0-based) in every window's ranking."""

    labels = ["Cardinalis cardinalis", "Cyanocitta cristata", "Homo sapiens"] + [f"Sp{i}" for i in range(997)]
    sample_rate = 1000
    chunk_seconds = 3
    human_label = "Homo sapiens"

    def __init__(self, score=0.9, human_rank=500):
        self.score = score
        self.human_rank = human_rank

    def predict(self, chunk, sensitivity):
        ranked = [("Cardinalis cardinalis", self.score), ("Cyanocitta cristata", 0.1)]
        ranked += [(f"Sp{i}", 0.01) for i in range(997)]
        ranked.insert(self.human_rank, ("Homo sapiens", 0.001))
        return ranked


class FakeGeo:
    def __init__(self, allowed=None):
        self.allowed_set = allowed
        self.calls = []

    def allowed(self, lat, lon, week, threshold, labels):
        self.calls.append((lat, lon, week, threshold))
        return self.allowed_set


class FakeStore:
    def __init__(self, fail=False, saved=None):
        self.fail = fail
        self.saved_override = saved
        self.calls = []

    def save(self, detections):
        self.calls.append(list(detections))
        if self.fail:
            raise StoreError("locked")
        return len(detections) if self.saved_override is None else self.saved_override


def wav(folder, filename, seconds=6, rate=1000):
    path = folder / filename
    sf.write(path, np.zeros(int(seconds * rate), dtype=np.float32), rate, subtype="PCM_16")
    return path


@pytest.fixture
def labels_dir(tmp_path):
    d = tmp_path / "model"
    d.mkdir()
    (d / "BirdNET+_V3.0_Global_12K_Labels.csv").write_text(
        "scientific_name,common_name,birdnet_id,taxon_group,common_name_de\n"
        "Cardinalis cardinalis,Northern Cardinal,B1,Aves,Rotkardinal\n"
        "Cyanocitta cristata,Blue Jay,B2,Aves,Blauhaher\n"
        "Homo sapiens,Human,H1,Human,Mensch\n", encoding="utf-8")
    return d


def analyzer(tmp_path, labels_dir, source=None, store=None, geo=None, clf=None, **kw):
    incoming = tmp_path / "incoming"
    incoming.mkdir(exist_ok=True)
    lists = tmp_path / "lists"
    return Analyzer(source or FakeSource(), clf or FakeClassifier(), geo if geo is not None else FakeGeo(),
                    store or FakeStore(), incoming, lists, model_dir=labels_dir, parse=parse, **kw)


def test_process_saves_and_deletes(tmp_path, labels_dir):
    store = FakeStore()
    geo = FakeGeo()
    src = FakeSource(Settings(latitude=42.5, longitude=-71.25, sf_thresh=0.05, database_lang="de"))
    a = analyzer(tmp_path, labels_dir, source=src, store=store, geo=geo)
    path = wav(a.incoming, name("06:31:15"))
    assert a.process(path) == 1  # both windows are one bout
    assert not path.exists()
    dets = store.calls[0]
    assert [(d.time, d.common) for d in dets] == [("06:31:15", "Rotkardinal")]
    assert (dets[0].start_s, dets[0].end_s) == (0.0, 3.0)
    assert geo.calls == [(42.5, -71.25, 46, 0.05)]  # 12 December: (12-1)*4 + 2


def test_current_is_the_file_in_flight(tmp_path, labels_dir):
    seen = []

    class Watching(FakeStore):
        def save(self, detections):
            seen.append(a.current)
            return super().save(detections)

    a = analyzer(tmp_path, labels_dir, store=Watching(fail=True))
    assert a.current is None
    path = wav(a.incoming, name("06:31:15"))
    with pytest.raises(StoreError):
        a.process(path)
    assert seen == [path]
    assert a.current is None


def test_process_with_explicit_info(tmp_path, labels_dir):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store)
    path = wav(a.incoming, "anything.wav")
    assert a.process(path, RecordingInfo(path, WREN_START, 3)) == 1
    assert store.calls[0][0].recording.stream == 3 and store.calls[0][0].time == "09:59:40"
    assert not path.exists()


def test_process_no_detections_deletes(tmp_path, labels_dir):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store, clf=FakeClassifier(score=0.2))
    path = wav(a.incoming, name("06:31:15"))
    assert a.process(path) == 0
    assert store.calls == [[]]
    assert not path.exists()


def test_process_store_error_keeps_wav(tmp_path, labels_dir):
    a = analyzer(tmp_path, labels_dir, store=FakeStore(fail=True))
    path = wav(a.incoming, name("06:31:15"))
    with pytest.raises(StoreError):
        a.process(path)
    assert path.exists()


def test_process_nothing_saved_keeps_wav(tmp_path, labels_dir):
    a = analyzer(tmp_path, labels_dir, store=FakeStore(saved=0))
    path = wav(a.incoming, name("06:31:15"))
    with pytest.raises(StoreError):
        a.process(path)
    assert path.exists()


def test_process_zero_byte_and_bad_name_deleted(tmp_path, labels_dir):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store)
    empty = a.incoming / name("06:31:15")
    empty.write_bytes(b"")
    junk = wav(a.incoming, "junk.wav")
    assert a.process(empty) == 0
    assert a.process(junk) == 0
    assert not empty.exists() and not junk.exists()
    assert store.calls == []


def test_process_reads_lists_fresh(tmp_path, labels_dir):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store)
    (tmp_path / "lists").mkdir()
    a.process(wav(a.incoming, name("06:31:15")))
    (tmp_path / "lists" / "exclude_species_list.txt").write_text("Cardinalis cardinalis\n")
    a.process(wav(a.incoming, name("06:31:30")))
    assert [len(c) for c in store.calls] == [1, 0]


def test_process_reads_species_groups_fresh(tmp_path, labels_dir):
    (labels_dir / "species_groups.json").write_text(
        '{"groups": [{"key": "red", "label": "Red", "description": "", "recommended": false, "default": true,'
        ' "species": ["Cardinalis cardinalis"]}]}', encoding="utf-8")
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store)
    (tmp_path / "lists").mkdir()
    a.process(wav(a.incoming, name("06:31:15")))
    (tmp_path / "lists" / "species_groups.txt").write_text("")
    a.process(wav(a.incoming, name("06:31:30")))
    (tmp_path / "lists" / "species_groups.txt").write_text("red\n")
    a.process(wav(a.incoming, name("06:31:45")))
    assert [len(c) for c in store.calls] == [1, 0, 1]


DEPTH_CASES = [(0, 9, True), (0, 10, False), (2, 19, True), (2, 20, False)]


@pytest.mark.parametrize("privacy,human_rank,masked", DEPTH_CASES)
def test_process_uses_privacy_depth(tmp_path, labels_dir, privacy, human_rank, masked):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store, source=FakeSource(Settings(privacy_threshold=privacy)),
                 clf=FakeClassifier(human_rank=human_rank))
    a.process(wav(a.incoming, name("06:31:15")))
    assert len(store.calls[0]) == (0 if masked else 1)


class Ticker:
    """Injectable clock for the loop; advance() moves time forward."""

    def __init__(self, t=NOW):
        self.t = t

    def __call__(self):
        return self.t


def test_loop_processes_ready_files_oldest_first(tmp_path, labels_dir):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store, now=Ticker())
    for clock in ("06:31:45", "06:31:15", "06:31:30"):
        p = wav(a.incoming, name(clock))
        os.utime(p, (NOW, NOW))
    a.poll_once()
    assert [c[0].time for c in store.calls] == ["06:31:15", "06:31:30"]
    assert [p.name for p in a.incoming.iterdir()] == [name("06:31:45")]


def test_loop_retries_store_failures_five_times_then_deletes(tmp_path, labels_dir):
    store = FakeStore(fail=True)
    clock = Ticker()
    a = analyzer(tmp_path, labels_dir, store=store, now=clock, clock=clock)
    path = wav(a.incoming, name("06:31:15"))
    os.utime(path, (NOW - 100, NOW - 100))
    for attempt in range(1, 6):
        a.poll_once()
        assert len(store.calls) == attempt
        a.poll_once()  # too soon to retry
        assert len(store.calls) == attempt
        if attempt < 5:
            assert path.exists()
        clock.t += 15
    assert not path.exists()
    a.poll_once()
    assert len(store.calls) == 5


def test_loop_retry_succeeds_after_failure(tmp_path, labels_dir):
    store = FakeStore(fail=True)
    clock = Ticker()
    a = analyzer(tmp_path, labels_dir, store=store, now=clock, clock=clock)
    path = wav(a.incoming, name("06:31:15"))
    os.utime(path, (NOW - 100, NOW - 100))
    a.poll_once()
    assert path.exists()
    store.fail = False
    clock.t += 15
    a.poll_once()
    assert not path.exists()


def test_loop_retries_after_newer_recordings(tmp_path, labels_dir):
    order = []

    class Flaky(FakeStore):
        def save(self, detections):
            order.append(detections[0].time)
            if detections[0].time == "06:31:15" and order.count("06:31:15") == 1:
                raise StoreError("locked")
            return len(detections)

    clock = Ticker()
    a = analyzer(tmp_path, labels_dir, store=Flaky(), now=clock, clock=clock)
    first = wav(a.incoming, name("06:31:15"))
    os.utime(first, (NOW - 100, NOW - 100))
    a.poll_once()
    clock.t += 15
    for c in ("06:31:30", "06:31:45"):
        p = wav(a.incoming, name(c))
        os.utime(p, (clock.t - 100, clock.t - 100))
    a.poll_once()
    assert order == ["06:31:15", "06:31:30", "06:31:45", "06:31:15"]
    assert list(a.incoming.iterdir()) == []


def test_loop_survives_unexpected_errors(tmp_path, labels_dir):
    class Broken(FakeClassifier):
        def predict(self, chunk, sensitivity):
            raise RuntimeError("boom")

    clock = Ticker()
    a = analyzer(tmp_path, labels_dir, clf=Broken(), now=clock, clock=clock)
    path = wav(a.incoming, name("06:31:15"))
    os.utime(path, (NOW - 100, NOW - 100))
    for _ in range(5):
        a.poll_once()
        clock.t += 15
    assert not path.exists()


def test_stuck_recorder_warning(tmp_path, labels_dir, caplog):
    clock = Ticker()
    a = analyzer(tmp_path, labels_dir, now=clock, clock=clock)
    a.poll_once()
    clock.t += 15 * 4 + 59
    a.poll_once()
    assert "stuck" not in caplog.text
    clock.t += 2
    a.poll_once()
    assert caplog.text.count("stuck") == 1
    a.poll_once()
    assert caplog.text.count("stuck") == 1  # once per stall
    wav(a.incoming, name("06:31:15"))
    a.poll_once()
    clock.t += 15 * 4 + 61
    a.poll_once()
    assert caplog.text.count("stuck") == 2


def test_run_stops_promptly(tmp_path, labels_dir):
    a = analyzer(tmp_path, labels_dir, poll_s=0.01)
    stop = threading.Event()
    t = threading.Thread(target=a.run, args=(stop,), daemon=True)
    t.start()
    stop.set()
    t.join(5)
    assert not t.is_alive()


# ---- end to end with the real classifier and store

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
MODELS_PRESENT = all((MODEL_DIR / f).is_file() for f in (
    "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite", "BirdNET+_V3.0_Global_12K_Labels.csv",
    "BirdNET+_Geomodel_V3.0.5_Global_14K_FP16.tflite"))
real = pytest.mark.skipif(not MODELS_PRESENT or FFMPEG is None, reason="model files or ffmpeg missing")


@pytest.fixture
def real_parts(tmp_path, monkeypatch):
    from songbook.geo import GeoFilter
    from songbook.model import Classifier
    if WINDOWS:
        orig = store_mod.clip_name
        monkeypatch.setattr(store_mod, "clip_name", lambda d: orig(d).replace(":", "-"))
    conf = tmp_path / "songbook.conf"
    conf.write_text("")
    source = SettingsSource(conf)
    db = tmp_path / "data" / "songbook.db"
    store = store_mod.Store(source, db, tmp_path / "data" / "clips", ffmpeg=FFMPEG)
    incoming = tmp_path / "incoming"
    incoming.mkdir()
    a = Analyzer(source, Classifier(MODEL_DIR), GeoFilter(MODEL_DIR), store, incoming, tmp_path / "lists",
                 model_dir=MODEL_DIR)
    copy = incoming / "wren-copy.wav"
    shutil.copy(TESTDATA / "wren.wav", copy)
    return a, store, db, copy


@real
def test_process_real_wren(real_parts):
    a, _, db, copy = real_parts
    saved = a.process(copy, RecordingInfo(copy, WREN_START, None))
    assert saved >= 1
    assert not copy.exists()
    con = sqlite3.connect(db)
    got = con.execute("SELECT Date, Time, Sci_Name FROM detections").fetchall()
    con.close()
    assert ("2026-07-06", "09:59:43", "Thryothorus ludovicianus") in got


@real
def test_process_real_store_error_keeps_copy(real_parts):
    a, store, db, copy = real_parts

    def broken(values):
        raise sqlite3.OperationalError("disk I/O error")

    store._write = broken
    with pytest.raises(StoreError):
        a.process(copy, RecordingInfo(copy, WREN_START, None))
    assert copy.exists()


def test_process_logs_detections_and_saved(tmp_path, labels_dir, caplog):
    caplog.set_level("INFO", logger="songbook.pipeline")
    a = analyzer(tmp_path, labels_dir, store=FakeStore(saved=1), clf=Scripted([0.9, 0.0, 0.9, 0.9]))
    path = wav(a.incoming, name("06:31:15"), seconds=9)
    assert a.process(path) == 1
    line = [r.getMessage() for r in caplog.records if r.getMessage().startswith(path.name)][0]
    assert "3 windows, 2 detections, 0 continued, 1 saved, 0 voice windows masked" in line
    a.process(wav(a.incoming, name("06:31:24"), seconds=9))
    line = [r.getMessage() for r in caplog.records if r.getMessage().startswith(name("06:31:24"))][0]
    assert "3 windows, 0 detections, 1 continued, 1 saved" in line


@pytest.mark.parametrize("privacy,depth", [(0, 10), (3, 30)])
def test_each_window_keeps_only_what_the_analysis_needs(tmp_path, labels_dir, monkeypatch, privacy, depth):
    """1000 classes per window, one above CONFIDENCE: a window keeps only its top voice-depth ranks."""
    kept_sizes = []
    real_mask = pipeline_mod.mask_voices

    def spy(preds, human, top_n):
        kept_sizes.extend(len(p) for p in preds)
        return real_mask(preds, human, top_n)

    monkeypatch.setattr(pipeline_mod, "mask_voices", spy)
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store, source=FakeSource(Settings(privacy_threshold=privacy,
                                                                               overlap=1.5)))
    a.process(wav(a.incoming, name("06:31:15"), seconds=15))
    assert len(kept_sizes) == 10  # 15 s at overlap 1.5: starts 0, 1.5, … 13.5
    assert max(kept_sizes) == depth
    assert len(store.calls[0]) == 1  # one bout


# ---- catch-up: overlap 0 while recordings queue

def queue(a, clocks, seconds=15):
    for clock in clocks:
        p = wav(a.incoming, name(clock), seconds=seconds)
        os.utime(p, (NOW - 100, NOW - 100))


def chunk_spy(monkeypatch):
    """(overlap, window starts) of every chunk_audio call."""
    calls = []
    real_chunk = pipeline_mod.chunk_audio

    def spy(signal, rate, seconds, overlap):
        out = real_chunk(signal, rate, seconds, overlap)
        calls.append((overlap, [start for start, _ in out]))
        return out

    monkeypatch.setattr(pipeline_mod, "chunk_audio", spy)
    return calls


def test_queue_of_three_is_analysed_at_overlap_zero_until_one_is_left(tmp_path, labels_dir, monkeypatch):
    calls = chunk_spy(monkeypatch)
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, source=FakeSource(Settings(overlap=1.5)), store=store, now=Ticker())
    queue(a, ["06:31:15", "06:31:30", "06:31:45"])
    a.poll_once()
    assert [overlap for overlap, _ in calls] == [0.0, 0.0, 1.5]
    assert [len(starts) for _, starts in calls] == [5, 5, 10]
    assert calls[0][1] == [0.0, 3.0, 6.0, 9.0, 12.0]
    assert calls[2][1][:3] == [0.0, 1.5, 3.0]
    assert [{d.overlap for d in c} for c in store.calls] == [{0.0}, set(), set()]  # one bout over all three


def test_queue_of_one_uses_the_configured_overlap(tmp_path, labels_dir):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, source=FakeSource(Settings(overlap=1.5)), store=store, now=Ticker())
    queue(a, ["06:31:15"])
    a.poll_once()
    assert [len(c) for c in store.calls] == [1]
    assert {d.overlap for d in store.calls[0]} == {1.5}


def test_catch_up_logs_start_end_and_overlap_per_recording(tmp_path, labels_dir, caplog):
    caplog.set_level("INFO", logger="songbook.pipeline")
    a = analyzer(tmp_path, labels_dir, source=FakeSource(Settings(overlap=1.5)), now=Ticker())
    queue(a, ["06:31:15", "06:31:30", "06:31:45"])
    a.poll_once()
    queue(a, ["06:32:00"])
    a.poll_once()
    lines = [r.getMessage() for r in caplog.records]
    assert len([m for m in lines if "catching up" in m]) == 1
    assert "3 recordings waiting" in [m for m in lines if "catching up" in m][0]
    assert len([m for m in lines if "caught up" in m]) == 1
    per_recording = [m for m in lines if " windows, " in m]
    assert [m.split(": ", 1)[1].split(",")[0] for m in per_recording] == ["5 windows", "5 windows", "10 windows",
                                                                          "10 windows"]
    assert ", overlap 0, " in per_recording[0] and ", overlap 1.5, " in per_recording[2]
    assert all(re.search(r", \d+\.\d s$", m) for m in per_recording)


# ---- one bout = one detection, across recordings too

class Scripted(FakeClassifier):
    """Scores the cardinal from a list, one score per window in order, then 0."""

    def __init__(self, scores):
        super().__init__()
        self.scores = list(scores)

    def predict(self, chunk, sensitivity):
        self.score = self.scores.pop(0) if self.scores else 0.0
        return super().predict(chunk, sensitivity)


def run_files(tmp_path, labels_dir, clocks, overlap=0.0, clf=None, streams=None):
    store = FakeStore()
    a = analyzer(tmp_path, labels_dir, store=store, clf=clf, source=FakeSource(Settings(overlap=overlap)))
    for i, clock in enumerate(clocks):
        a.process(wav(a.incoming, name(clock, stream=streams[i] if streams else None), seconds=15))
    return [[(d.time, d.confidence) for d in c] for c in store.calls]


def test_continuous_singer_is_one_detection_per_recording(tmp_path, labels_dir):
    clf = Scripted([0.8, 0.85, 0.8, 0.9, 0.95, 0.9, 0.8, 0.8, 0.75, 0.8])
    assert run_files(tmp_path, labels_dir, ["06:31:15"], overlap=1.5, clf=clf) == [[("06:31:21", 0.95)]]


def test_bout_running_into_the_next_recording_counts_once(tmp_path, labels_dir):
    assert run_files(tmp_path, labels_dir, ["06:31:15", "06:31:30"]) == [[("06:31:15", 0.9)], []]


def test_bout_over_three_recordings_counts_once(tmp_path, labels_dir):
    got = run_files(tmp_path, labels_dir, ["06:31:15", "06:31:30", "06:31:45"], overlap=1.5)
    assert got == [[("06:31:15", 0.9)], [], []]


def test_gap_between_recordings_keeps_both(tmp_path, labels_dir):
    assert run_files(tmp_path, labels_dir, ["06:31:15", "06:31:45"]) == [[("06:31:15", 0.9)], [("06:31:45", 0.9)]]


def test_recording_start_within_a_second_still_continues(tmp_path, labels_dir):
    assert run_files(tmp_path, labels_dir, ["06:31:15", "06:31:31"]) == [[("06:31:15", 0.9)], []]


def test_out_of_order_recordings_do_not_continue(tmp_path, labels_dir):
    assert run_files(tmp_path, labels_dir, ["06:31:30", "06:31:15"]) == [[("06:31:30", 0.9)], [("06:31:15", 0.9)]]


def test_other_stream_does_not_continue(tmp_path, labels_dir):
    got = run_files(tmp_path, labels_dir, ["06:31:15", "06:31:30"], streams=[None, 2])
    assert got == [[("06:31:15", 0.9)], [("06:31:30", 0.9)]]


def test_bout_ending_before_the_recording_end_does_not_continue(tmp_path, labels_dir):
    clf = Scripted([0.9, 0.9, 0.9, 0.9, 0.0, 0.8, 0.8])
    got = run_files(tmp_path, labels_dir, ["06:31:15", "06:31:30"], clf=clf)
    assert got == [[("06:31:15", 0.9)], [("06:31:30", 0.8)]]


def test_later_run_in_the_next_recording_is_kept(tmp_path, labels_dir):
    clf = Scripted([0, 0, 0, 0, 0.9, 0.8, 0, 0.7, 0, 0])
    got = run_files(tmp_path, labels_dir, ["06:31:15", "06:31:30"], clf=clf)
    assert got == [[("06:31:27", 0.9)], [("06:31:36", 0.7)]]


def test_failed_save_does_not_count_as_the_previous_recording(tmp_path, labels_dir):
    store = FakeStore(fail=True)
    a = analyzer(tmp_path, labels_dir, store=store)
    first = wav(a.incoming, name("06:31:15"), seconds=15)
    with pytest.raises(StoreError):
        a.process(first)
    store.fail = False
    a.process(wav(a.incoming, name("06:31:30"), seconds=15))
    assert len(store.calls[-1]) == 1
