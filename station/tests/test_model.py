"""Tests for songbook.model (skip when the downloaded classifier files are absent)."""
from pathlib import Path

import numpy as np
import pytest

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
TFLITE = MODEL_DIR / "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite"
CSV = MODEL_DIR / "BirdNET+_V3.0_Global_12K_Labels.csv"
WREN = Path(__file__).resolve().parent / "testdata" / "wren.wav"

pytestmark = pytest.mark.skipif(not (TFLITE.is_file() and CSV.is_file()), reason="classifier files not downloaded")


@pytest.fixture(scope="module")
def clf():
    from songbook.model import Classifier
    return Classifier(MODEL_DIR)


def test_attributes(clf):
    assert clf.sample_rate == 32000
    assert clf.chunk_seconds == 3
    assert clf.human_label == "Homo sapiens"
    assert len(clf.labels) == 11725
    assert "Homo sapiens" in clf.labels


def test_predict_silence_sorted_and_bounded(clf):
    result = clf.predict(np.zeros(96000, dtype=np.float32), 1.25)
    assert len(result) == 11725
    scores = [s for _, s in result]
    assert scores == sorted(scores, reverse=True)
    assert all(0.0 <= s <= 1.0 for s in scores)
    assert {name for name, _ in result} == set(clf.labels)


def test_sensitivity_one_equals_raw_scores(clf):
    rng = np.random.default_rng(1)
    chunk = (rng.standard_normal(96000) * 0.05).astype(np.float32)
    raw = clf.scores(chunk)
    assert raw.shape == (11725,)
    adjusted = dict(clf.predict(chunk, 1.0))
    np.testing.assert_allclose([adjusted[n] for n in clf.labels], raw, atol=1e-5)


def test_sensitivity_above_one_lifts_weak_scores(clf):
    rng = np.random.default_rng(2)
    chunk = (rng.standard_normal(96000) * 0.05).astype(np.float32)
    raw = clf.scores(chunk)
    adjusted = dict(clf.predict(chunk, 1.5))
    i = int(np.argmin(np.abs(raw - 0.1)))
    assert adjusted[clf.labels[i]] > raw[i]


def test_carolina_wren_top_in_3_to_6_s(clf):
    import soundfile as sf
    import soxr
    audio, rate = sf.read(WREN, dtype="float32", always_2d=True)
    mono = audio.mean(axis=1)
    mono = soxr.resample(mono, rate, 32000).astype(np.float32)
    window = mono[3 * 32000:6 * 32000]
    top_name, top_score = clf.predict(window, 1.0)[0]
    assert top_name == "Thryothorus ludovicianus"
    assert top_score > 0.5


def test_predict_is_sliced_without_listing_every_class(clf):
    from songbook.analyzer import keep_needed
    rng = np.random.default_rng(3)
    chunk = (rng.standard_normal(96000) * 0.05).astype(np.float32)
    ranked = clf.predict(chunk, 1.25)
    assert not isinstance(ranked, list)
    top = ranked[:10]
    assert top == list(ranked)[:10]
    assert keep_needed(ranked, 10, 0.99) == top


def test_runs_without_xnnpack(monkeypatch):
    from songbook import model
    seen = []
    real = model.Interpreter
    monkeypatch.setattr(model, "Interpreter", lambda **kw: seen.append(kw) or real(**kw))
    model.Classifier(MODEL_DIR)
    assert seen[0]["num_threads"] == 3
    assert seen[0]["experimental_op_resolver_type"] == model.OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES
