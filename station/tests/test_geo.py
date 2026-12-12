"""Tests for songbook.geo."""
import logging
from datetime import date
from pathlib import Path

import pytest

from songbook.geo import GeoFilter, week48

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
CSV = MODEL_DIR / "BirdNET+_V3.0_Global_12K_Labels.csv"
needs_csv = pytest.mark.skipif(not CSV.is_file(), reason="classifier labels CSV not downloaded")

HOME = (39.3434, -84.4009)


@pytest.mark.parametrize("d, week", [
    (date(2026, 1, 1), 1), (date(2026, 1, 7), 1), (date(2026, 1, 8), 2), (date(2026, 1, 21), 3),
    (date(2026, 1, 22), 4), (date(2026, 1, 31), 4), (date(2026, 2, 28), 8), (date(2026, 12, 31), 48),
])
def test_week48(d, week):
    assert week48(d) == week


@pytest.fixture(scope="module")
def geo():
    return GeoFilter(MODEL_DIR)


@pytest.fixture(scope="module")
def labels():
    from songbook.labels import load_labels
    return load_labels(MODEL_DIR)


def test_unknown_location_is_no_filter_and_warns_once(geo, caplog):
    with caplog.at_level(logging.WARNING, logger="songbook.geo"):
        assert geo.allowed(0.0, 0.0, 1, 0.03, []) is None
        assert geo.allowed(0.0, 0.0, 2, 0.03, []) is None
    assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 1


@needs_csv
def test_home_week_one(geo, labels):
    allowed = geo.allowed(*HOME, 1, 0.03, labels)
    assert 200 <= len(allowed) <= 260
    assert "Cardinalis cardinalis" in allowed
    assert "Emberiza hortulana" not in allowed
    chainsaw = [r.sci for r in labels if r.common == "Chainsaw"]
    assert chainsaw and chainsaw[0] in allowed


@needs_csv
def test_allowed_is_cached_and_threshold_matters(geo, labels):
    a = geo.allowed(*HOME, 1, 0.03, labels)
    calls = []
    real = geo._occurrence
    geo._occurrence = lambda *args: calls.append(args) or real(*args)
    try:
        again = geo.allowed(*HOME, 1, 0.03, labels)
    finally:
        del geo._occurrence
    assert again == a and calls == []
    again.add("mutated")
    assert "mutated" not in geo.allowed(*HOME, 1, 0.03, labels)
    stricter = geo.allowed(*HOME, 1, 0.3, labels)
    assert stricter < a


def test_unmatched_class_rules(geo):
    from songbook.labels import LabelRow
    rows = [
        LabelRow("Fake animal", "Fake", "BN_NONE_1", "Aves"),
        LabelRow("Engine", "Engine", "BN_NONE_2", "Anthropogenic"),
        LabelRow("Thunder", "Thunder", "BN_NONE_3", "Geophony"),
        LabelRow("Song", "Music", "BN_NONE_4", "Music"),
    ]
    assert geo.allowed(*HOME, 5, 0.03, rows) == {"Engine", "Thunder", "Song"}
