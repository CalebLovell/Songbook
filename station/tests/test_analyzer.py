"""Tests for songbook.analyzer's pure analysis steps."""
import json
import os
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from songbook import analyzer as analyzer_mod
from songbook.analyzer import (
    Detection,
    RecordingInfo,
    SpeciesLists,
    chunk_audio,
    keep_needed,
    load_species_groups,
    load_species_lists,
    merge_runs,
    mask_voices,
    parse_recording_name,
    pick_detections,
    read_audio,
    voice_depth,
)
from songbook.config import Settings

TESTDATA = Path(__file__).resolve().parent / "testdata"
MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
HUMAN = "Homo sapiens"
START = datetime(2026, 7, 6, 9, 59, 40)


def rec(stream=None):
    return RecordingInfo(Path("x.wav"), START, stream)


# ---- parse_recording_name

def test_parse_microphone_name():
    info = parse_recording_name(Path("/d/incoming/2026-12-12-songbook-06:31:15.wav"))
    assert info.start == datetime(2026, 12, 12, 6, 31, 15)
    assert info.stream is None
    assert info.path == Path("/d/incoming/2026-12-12-songbook-06:31:15.wav")


def test_parse_stream_name():
    info = parse_recording_name(Path("2026-12-12-songbook-RTSP_2-06:31:15.wav"))
    assert info.start == datetime(2026, 12, 12, 6, 31, 15)
    assert info.stream == 2


@pytest.mark.parametrize("name", ["junk.wav", "2026-12-12-songbook-25:00:00.wav",
                                  "2026-12-12-songbook-RTSP_x-06:31:15.wav"])
def test_parse_bad_name_raises(name):
    with pytest.raises(ValueError):
        parse_recording_name(Path(name))


# ---- read_audio / chunk_audio

def test_read_audio_mixes_to_mono_and_resamples(tmp_path):
    t = np.arange(48000) / 48000
    left = 0.5 * np.sin(2 * np.pi * 440 * t)
    stereo = np.stack([left, left], axis=1)
    path = tmp_path / "a.wav"
    sf.write(path, stereo, 48000, subtype="PCM_16")
    out = read_audio(path, 32000)
    assert out.dtype == np.float32 and out.ndim == 1
    assert abs(len(out) - 32000) <= 2
    assert 0.45 < np.abs(out).max() < 0.55


def test_chunk_counts_and_starts():
    rate = 32000
    sig = np.ones(15 * rate, dtype=np.float32)
    plain = chunk_audio(sig, rate, 3, 0.0)
    assert [s for s, _ in plain] == [0, 3, 6, 9, 12]
    lapped = chunk_audio(sig, rate, 3, 1.2)
    assert len(lapped) == 8
    assert lapped[1][0] == pytest.approx(1.8)
    assert lapped[-1][0] == pytest.approx(12.6)
    assert all(len(c) == 3 * rate for _, c in lapped)
    last = lapped[-1][1]
    assert last[: int(2.4 * rate)].min() == 1 and last[int(2.4 * rate) + 1:].max() == 0


def test_chunk_tail_dropped_when_under_half_window():
    rate = 1000
    assert len(chunk_audio(np.ones(int(3 * rate + 1.4 * rate), dtype=np.float32), rate, 3, 0.0)) == 1
    assert len(chunk_audio(np.ones(int(3 * rate + 1.5 * rate), dtype=np.float32), rate, 3, 0.0)) == 2


def test_chunk_empty_signal():
    assert chunk_audio(np.zeros(0, dtype=np.float32), 1000, 3, 0.0) == []


# ---- voice mask

def p(*pairs):
    return list(pairs)


def window(top=(), human_rank=None, n=20):
    """A prediction list of n classes; Homo sapiens sits at human_rank (0-based) when given."""
    names = [f"Sp{i}" for i in range(n)]
    if human_rank is not None:
        names.insert(human_rank, HUMAN)
        names = names[:n]
    return [(name, 0.9 - i * 0.01) for i, name in enumerate(names)]


def test_voice_depth_has_floor_of_ten():
    assert voice_depth(0.0, 11725) == 10
    assert voice_depth(5.0, 11725) == 587
    assert voice_depth(100.0, 100) == 100


def test_mask_voices_masks_neighbours():
    wins = [window() for _ in range(6)]
    wins[3] = window(human_rank=2)
    out = mask_voices(wins, HUMAN, 10)
    assert [w is None for w in out] == [False, False, True, True, True, False]
    assert out[0] is wins[0]


def test_mask_voices_depth_limit():
    wins = [window(), window(human_rank=10), window()]
    assert all(w is not None for w in mask_voices(wins, HUMAN, 10))
    wins[1] = window(human_rank=9)
    assert [w is None for w in mask_voices(wins, HUMAN, 10)] == [True, True, True]


def test_mask_voices_edges_and_empty():
    assert mask_voices([], HUMAN, 10) == []
    wins = [window(human_rank=0), window(), window()]
    assert [w is None for w in mask_voices(wins, HUMAN, 10)] == [True, True, False]


def test_mask_voices_ignores_score_value():
    low = [("Sp0", 0.9)] + [(HUMAN, 0.0001)]
    assert mask_voices([low], HUMAN, 10) == [None]


# ---- species lists

def test_load_species_lists(tmp_path):
    (tmp_path / "include_species_list.txt").write_text(
        "Cardinalis cardinalis_Northern Cardinal\n\nCyanocitta cristata\n")
    (tmp_path / "exclude_species_list.txt").write_text("  Corvus brachyrhynchos_American Crow  \n")
    lists = load_species_lists(tmp_path)
    assert lists.include == {"Cardinalis cardinalis_Northern Cardinal", "Cyanocitta cristata"}
    assert lists.exclude == {"Corvus brachyrhynchos_American Crow"}
    assert lists.whitelist == set()


def test_load_species_lists_missing_dir(tmp_path):
    lists = load_species_lists(tmp_path / "nope")
    assert lists == SpeciesLists(set(), set(), set())


# ---- species groups

GROUPS_JSON = {"groups": [
    {"key": "backyard", "label": "Backyard", "description": "", "recommended": True, "default": True,
     "species": ["Sciurus carolinensis", "Canis latrans"]},
    {"key": "insects", "label": "Insects", "description": "", "recommended": False, "default": False,
     "species": ["Gryllus pennsylvanicus"]},
    {"key": "sounds", "label": "Sounds", "description": "", "recommended": False, "default": True,
     "species": ["Siren"]},
]}


@pytest.fixture
def groups_dir(tmp_path):
    d = tmp_path / "model"
    d.mkdir()
    (d / "species_groups.json").write_text(json.dumps(GROUPS_JSON), encoding="utf-8")
    return d


def test_groups_file_missing_uses_defaults(tmp_path, groups_dir):
    lists = load_species_lists(tmp_path / "lists", groups_dir)
    assert lists.off == {"Gryllus pennsylvanicus"}


def test_groups_file_empty_turns_every_group_off(tmp_path, groups_dir):
    (tmp_path / "species_groups.txt").write_text("\n  \n")
    lists = load_species_lists(tmp_path, groups_dir)
    assert lists.off == {"Sciurus carolinensis", "Canis latrans", "Gryllus pennsylvanicus", "Siren"}


def test_groups_file_lists_enabled_keys(tmp_path, groups_dir):
    (tmp_path / "species_groups.txt").write_text("  insects \n\nnot_a_group\nbackyard\n")
    lists = load_species_lists(tmp_path, groups_dir)
    assert lists.off == {"Siren"}


def test_groups_without_model_dir_filter_nothing(tmp_path):
    (tmp_path / "species_groups.txt").write_text("")
    assert load_species_lists(tmp_path).off == set()


@pytest.mark.parametrize("content", [None, "{not json", '{"groups": [{"key": "x"}]}', "[]"])
def test_groups_json_missing_or_broken_filters_nothing(tmp_path, caplog, monkeypatch, content):
    monkeypatch.setattr(analyzer_mod, "_warned_groups", set())
    d = tmp_path / "model"
    d.mkdir()
    if content is not None:
        (d / "species_groups.json").write_text(content, encoding="utf-8")
    (tmp_path / "species_groups.txt").write_text("")
    with caplog.at_level("WARNING", logger="songbook.analyzer"):
        assert load_species_lists(tmp_path, d).off == set()
        assert load_species_lists(tmp_path, d).off == set()
    assert load_species_groups(d) is None
    assert len([r for r in caplog.records if "species_groups.json" in r.getMessage()]) == 1


def test_groups_json_reloaded_when_it_changes(tmp_path, groups_dir):
    (tmp_path / "species_groups.txt").write_text("")
    assert "Siren" in load_species_lists(tmp_path, groups_dir).off
    path = groups_dir / "species_groups.json"
    path.write_text(json.dumps({"groups": [GROUPS_JSON["groups"][0]]}), encoding="utf-8")
    st = path.stat()
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns + 2_000_000_000))
    assert load_species_lists(tmp_path, groups_dir).off == {"Sciurus carolinensis", "Canis latrans"}


GROUP_NAMES = {"Sciurus carolinensis": "Eastern Gray Squirrel", "Cardinalis cardinalis": "Northern Cardinal"}
SQUIRREL_OFF = SpeciesLists(set(), set(), set(), {"Sciurus carolinensis"})


def pick_grouped(lists, allowed=None):
    preds = [[("Sciurus carolinensis", 0.9), ("Cardinalis cardinalis", 0.9)]]
    return [d.sci for d in pick_detections(rec(), preds, settings(), allowed, lists, GROUP_NAMES, duration_s=15.0)]


def test_pick_skips_classes_in_disabled_groups():
    assert pick_grouped(SQUIRREL_OFF) == ["Cardinalis cardinalis"]
    assert pick_grouped(SpeciesLists(set(), set(), set())) == ["Sciurus carolinensis", "Cardinalis cardinalis"]


@pytest.mark.parametrize("entry", ["Sciurus carolinensis", "Sciurus carolinensis_Eastern Gray Squirrel"])
def test_pick_include_list_overrides_disabled_group(entry):
    lists = SpeciesLists({entry, "Cardinalis cardinalis"}, set(), set(), {"Sciurus carolinensis"})
    assert pick_grouped(lists) == ["Sciurus carolinensis", "Cardinalis cardinalis"]


@pytest.mark.parametrize("entry", ["Sciurus carolinensis", "Sciurus carolinensis_Eastern Gray Squirrel"])
def test_pick_whitelist_overrides_disabled_group(entry):
    lists = SpeciesLists(set(), set(), {entry}, {"Sciurus carolinensis"})
    assert pick_grouped(lists) == ["Sciurus carolinensis", "Cardinalis cardinalis"]
    assert pick_grouped(lists, allowed={"Cardinalis cardinalis"}) == ["Sciurus carolinensis", "Cardinalis cardinalis"]


def test_pick_exclude_still_beats_enabled_group():
    lists = SpeciesLists(set(), {"Sciurus carolinensis"}, set())
    assert pick_grouped(lists) == ["Cardinalis cardinalis"]


def test_pick_enabled_group_still_needs_geomodel():
    assert pick_grouped(SpeciesLists(set(), set(), set()), allowed={"Cardinalis cardinalis"}) == \
        ["Cardinalis cardinalis"]


# ---- pick_detections

NAMES = {"Cardinalis cardinalis": "Northern Cardinal", "Cyanocitta cristata": "Blue Jay",
         "Corvus brachyrhynchos": "American Crow", HUMAN: "Human"}


def settings(**kw):
    base = dict(confidence=0.7, overlap=0.0, sensitivity=1.25, latitude=42.5, longitude=-71.25)
    base.update(kw)
    return Settings(**base)


def pick(preds, lists=None, allowed=None, **kw):
    s = settings(**{k: v for k, v in kw.items() if k != "duration_s"})
    return pick_detections(rec(), preds, s, allowed, lists or SpeciesLists(set(), set(), set()),
                           NAMES, duration_s=kw.get("duration_s", 15.0))


def test_pick_basic_fields():
    preds = [[("Cardinalis cardinalis", 0.123456), ("Cyanocitta cristata", 0.5)],
             [("Cardinalis cardinalis", 0.87654321)]]
    dets = pick(preds)
    assert len(dets) == 1
    d = dets[0]
    assert isinstance(d, Detection)
    assert (d.date, d.time) == ("2026-07-06", "09:59:43")
    assert d.sci == "Cardinalis cardinalis" and d.common == "Northern Cardinal"
    assert d.confidence == 0.8765
    assert (d.lat, d.lon, d.cutoff, d.sensitivity, d.overlap) == (42.5, -71.25, 0.7, 1.25, 0.0)
    assert d.week == 25  # 6 July: (7-1)*4 + 1
    assert (d.start_s, d.end_s) == (3.0, 6.0)
    assert d.recording.start == START


def test_pick_cutoff_inclusive():
    dets = pick([[("Cardinalis cardinalis", 0.7)], [("Cardinalis cardinalis", 0.6999)]])
    assert len(dets) == 1


def test_pick_skips_masked_and_human():
    preds = [None, [(HUMAN, 0.99), ("Cyanocitta cristata", 0.8)]]
    dets = pick(preds)
    assert [d.sci for d in dets] == ["Cyanocitta cristata"]
    assert dets[0].start_s == 3.0


def test_pick_window_times_with_overlap_and_clamp():
    preds = [[("Cyanocitta cristata", 0.9)] for _ in range(8)]
    dets = pick(preds, overlap=1.2, duration_s=15.0)
    assert dets[1].start_s == pytest.approx(1.8) and dets[1].time == "09:59:41"
    assert dets[-1].start_s == pytest.approx(12.6) and dets[-1].end_s == 15.0
    unknown = pick(preds, overlap=1.2, duration_s=0.0)
    assert unknown[-1].end_s == pytest.approx(15.6)


def test_pick_include_list():
    preds = [[("Cardinalis cardinalis", 0.9), ("Cyanocitta cristata", 0.9)]]
    by_sci = SpeciesLists({"Cyanocitta cristata"}, set(), set())
    by_full = SpeciesLists({"Cyanocitta cristata_Blue Jay"}, set(), set())
    assert [d.sci for d in pick(preds, by_sci)] == ["Cyanocitta cristata"]
    assert [d.sci for d in pick(preds, by_full)] == ["Cyanocitta cristata"]


def test_pick_exclude_list():
    preds = [[("Cardinalis cardinalis", 0.9), ("Cyanocitta cristata", 0.9)]]
    ex = SpeciesLists(set(), {"Cardinalis cardinalis_Northern Cardinal"}, set())
    assert [d.sci for d in pick(preds, ex)] == ["Cyanocitta cristata"]
    wrong_name = SpeciesLists(set(), {"Cardinalis cardinalis_Red Bird"}, set())
    assert len(pick(preds, wrong_name)) == 2


def test_pick_geomodel_and_whitelist():
    preds = [[("Cardinalis cardinalis", 0.9), ("Cyanocitta cristata", 0.9), ("Corvus brachyrhynchos", 0.9)]]
    allowed = {"Cardinalis cardinalis"}
    wl = SpeciesLists(set(), set(), {"Cyanocitta cristata_Blue Jay"})
    assert [d.sci for d in pick(preds, allowed=allowed)] == ["Cardinalis cardinalis"]
    assert [d.sci for d in pick(preds, wl, allowed=allowed)] == ["Cardinalis cardinalis", "Cyanocitta cristata"]
    assert len(pick(preds, allowed=None)) == 3


def test_pick_exclude_beats_whitelist():
    preds = [[("Cyanocitta cristata", 0.9)]]
    lists = SpeciesLists(set(), {"Cyanocitta cristata"}, {"Cyanocitta cristata"})
    assert pick(preds, lists) == []


def test_pick_name_falls_back_to_sci():
    d = pick_detections(rec(), [[("Unknown bird", 0.9)]], settings(), None, SpeciesLists(set(), set(), set()), {})
    assert d[0].common == "Unknown bird"


# ---- integration with the real classifier

CLASSIFIER_PRESENT = (MODEL_DIR / "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite").is_file() and (
    MODEL_DIR / "BirdNET+_V3.0_Global_12K_Labels.csv").is_file()


@pytest.mark.skipif(not CLASSIFIER_PRESENT, reason="classifier files not downloaded")
def test_wren_fixtures_with_real_classifier():
    from songbook.model import Classifier
    clf = Classifier(MODEL_DIR)
    depth = voice_depth(0.0, len(clf.labels))

    def masks(name):
        audio = read_audio(TESTDATA / name, clf.sample_rate)
        chunks = chunk_audio(audio, clf.sample_rate, clf.chunk_seconds, 0.0)
        preds = [clf.predict(c, 1.25) for _, c in chunks]
        return [s for s, _ in chunks], mask_voices(preds, clf.human_label, depth)

    starts, plain = masks("wren.wav")
    assert starts == [0, 3, 6, 9, 12]
    assert all(w is not None for w in plain)
    _, speech = masks("wren_speech.wav")
    assert [w is None for w in speech] == [False, False, True, True, True]
    info = RecordingInfo(TESTDATA / "wren.wav", START, None)
    dets = pick_detections(info, plain, Settings(), None, SpeciesLists(set(), set(), set()),
                           {}, duration_s=15.0)
    assert any(d.sci == "Thryothorus ludovicianus" and d.time == "09:59:43" for d in dets)


# ---- keeping only what a window needs

def test_keep_needed_keeps_voice_depth_or_everything_above_the_cutoff():
    ranked = [(f"Sp{i}", 0.95 - i * 0.05) for i in range(19)] + [(HUMAN, 0.0)]
    assert keep_needed(ranked, 10, 0.7) == ranked[:10]  # 6 above 0.7: the voice depth wins
    assert keep_needed(ranked, 3, 0.7) == ranked[:6]  # cutoff inclusive (0.70 kept)
    assert keep_needed(ranked, 50, 0.7) == ranked
    assert keep_needed([], 10, 0.7) == []


def test_keep_needed_gives_the_same_masks_and_detections():
    wins = [window(), window(human_rank=9), window(), window(human_rank=12), window()]
    trimmed = [keep_needed(w, 10, 0.85) for w in wins]
    assert all(len(w) == 10 for w in trimmed)
    full_masked = mask_voices(wins, HUMAN, 10)
    trim_masked = mask_voices(trimmed, HUMAN, 10)
    assert [w is None for w in full_masked] == [w is None for w in trim_masked]
    s = Settings(confidence=0.85)
    lists = SpeciesLists(set(), set(), set())
    full = pick_detections(rec(), full_masked, s, None, lists, {})
    assert full and full == pick_detections(rec(), trim_masked, s, None, lists, {})


# ---- merging a run of windows into one detection

CARDINAL = "Cardinalis cardinalis"
JAY = "Cyanocitta cristata"


def runs(preds, **kw):
    return merge_runs(pick(preds, **kw))


def test_merge_continuous_singer_at_overlap_is_one_detection():
    scores = [0.8, 0.85, 0.8, 0.9, 0.95, 0.9, 0.8, 0.8, 0.75, 0.8]
    got = runs([[(CARDINAL, s)] for s in scores], overlap=1.5)
    assert len(got) == 1
    r = got[0]
    assert (r.start_s, r.end_s) == (0.0, 15.0)
    best = r.detection
    assert best.confidence == 0.95
    assert (best.start_s, best.end_s) == (6.0, 9.0)
    assert best.time == "09:59:46"


def test_merge_call_straddling_a_boundary_is_one_detection():
    got = runs([[], [(CARDINAL, 0.8)], [(CARDINAL, 0.9)], [], []])
    assert len(got) == 1
    assert (got[0].start_s, got[0].end_s) == (3.0, 9.0)
    assert (got[0].detection.start_s, got[0].detection.confidence) == (6.0, 0.9)


def test_merge_keeps_runs_separated_by_a_gap():
    got = runs([[(CARDINAL, 0.8)], [], [(CARDINAL, 0.9)], [], []])
    assert [(r.start_s, r.detection.confidence) for r in got] == [(0.0, 0.8), (6.0, 0.9)]


def test_merge_never_joins_two_species():
    got = runs([[(CARDINAL, 0.8), (JAY, 0.9)], [(CARDINAL, 0.85), (JAY, 0.75)]])
    assert sorted((r.detection.sci, r.detection.confidence) for r in got) == [(CARDINAL, 0.85), (JAY, 0.9)]


def test_merge_ties_keep_the_first_window_and_masked_windows_split_runs():
    got = runs([[(CARDINAL, 0.8)], [(CARDINAL, 0.8)], None, [(CARDINAL, 0.8)]])
    assert [r.detection.start_s for r in got] == [0.0, 9.0]


def test_merge_empty():
    assert merge_runs([]) == []
