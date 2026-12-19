"""Tests for songbook.geo."""
import gc
import json
import logging
import weakref
from datetime import date
from pathlib import Path

import numpy as np
import pytest

from songbook import geo as geo_mod
from songbook.geo import GEO_LABELS_FILE, GEO_MODEL_FILE, NON_ANIMAL_GROUPS, GeoFilter, week48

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
    again = geo.allowed(*HOME, 1, 0.03, labels)
    assert again == a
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


# ---- all 48 weeks worked out once, saved, and the geomodel freed

def old_allowed(lat, lon, week, threshold, labels):
    """The per-call computation GeoFilter.allowed used to do, as the reference."""
    ids = [line.split("\t", 1)[0].strip()
           for line in (MODEL_DIR / GEO_LABELS_FILE).read_text(encoding="utf-8").splitlines() if line.strip()]
    index = {bid: i for i, bid in enumerate(ids)}
    interp = geo_mod.Interpreter(model_path=str(MODEL_DIR / GEO_MODEL_FILE), num_threads=1)
    interp.allocate_tensors()
    interp.set_tensor(interp.get_input_details()[0]["index"], np.array([[lat, lon, week]], dtype=np.float32))
    interp.invoke()
    occurrence = interp.get_tensor(interp.get_output_details()[0]["index"])[0]
    result = set()
    for row in labels:
        i = index.get(row.birdnet_id)
        if i is None:
            if row.group in NON_ANIMAL_GROUPS:
                result.add(row.sci)
        elif occurrence[i] >= threshold:
            result.add(row.sci)
    return result


class Loads:
    """Stands in for the Interpreter class: counts geomodel loads and keeps weak references to them."""

    def __init__(self, monkeypatch, fail=False):
        self.real = geo_mod.Interpreter
        self.refs = []
        self.kwargs = []
        self.fail = fail
        monkeypatch.setattr(geo_mod, "Interpreter", self)

    def __call__(self, **kwargs):
        if self.fail:
            raise AssertionError("the geomodel should not be loaded")
        self.kwargs.append(kwargs)
        interp = self.real(**kwargs)
        self.refs.append(weakref.ref(interp))
        return interp


@pytest.fixture(scope="module")
def full_labels():
    from songbook.labels import load_labels
    return load_labels(MODEL_DIR) if CSV.is_file() else []


@needs_csv
@pytest.mark.parametrize("week, threshold", [(1, 0.03), (23, 0.03), (48, 0.1)])
def test_weeks_equal_the_old_per_call_computation(tmp_path, full_labels, week, threshold):
    expected = old_allowed(*HOME, week, threshold, full_labels)
    fresh = GeoFilter(MODEL_DIR, tmp_path / "location_weeks.json")
    assert fresh.allowed(*HOME, week, threshold, full_labels) == expected
    saved = GeoFilter(MODEL_DIR, tmp_path / "location_weeks.json")
    assert saved.allowed(*HOME, week, threshold, full_labels) == expected


@needs_csv
def test_saved_weeks_load_without_the_geomodel(tmp_path, full_labels, monkeypatch):
    cache = tmp_path / "location_weeks.json"
    first = GeoFilter(MODEL_DIR, cache)
    computed = [first.allowed(*HOME, w, 0.03, full_labels) for w in range(1, 49)]
    assert cache.is_file() and not list(tmp_path.glob("*.tmp"))
    Loads(monkeypatch, fail=True)
    again = GeoFilter(MODEL_DIR, cache)
    assert [again.allowed(*HOME, w, 0.03, full_labels) for w in range(1, 49)] == computed


def test_geomodel_loaded_once_for_all_weeks_then_freed(tmp_path, monkeypatch):
    loads = Loads(monkeypatch)
    geo = GeoFilter(MODEL_DIR, tmp_path / "location_weeks.json")
    for w in range(1, 49):
        geo.allowed(*HOME, w, 0.03, [])
    assert len(loads.refs) == 1
    gc.collect()
    assert loads.refs[0]() is None
    assert not [v for v in vars(geo).values() if isinstance(v, (loads.real, np.ndarray))]


def test_location_or_threshold_change_recomputes_and_saves(tmp_path, monkeypatch):
    cache = tmp_path / "location_weeks.json"
    loads = Loads(monkeypatch)
    geo = GeoFilter(MODEL_DIR, cache)
    geo.allowed(*HOME, 1, 0.03, [])
    geo.allowed(*HOME, 2, 0.03, [])
    assert len(loads.refs) == 1
    geo.allowed(*HOME, 1, 0.1, [])
    assert len(loads.refs) == 2
    assert json.loads(cache.read_text(encoding="utf-8"))["key"]["threshold"] == 0.1
    geo.allowed(51.5, -0.1, 1, 0.1, [])
    assert len(loads.refs) == 3
    assert json.loads(cache.read_text(encoding="utf-8"))["key"]["lat"] == 51.5
    GeoFilter(MODEL_DIR, cache).allowed(*HOME, 1, 0.1, [])  # saved for London, not here
    assert len(loads.refs) == 4


@pytest.mark.parametrize("text", ["", "{not json", "[]", '{"key": 1}', '{"key": null, "weeks": []}'])
def test_corrupt_cache_is_recomputed(tmp_path, monkeypatch, text):
    cache = tmp_path / "location_weeks.json"
    cache.write_text(text, encoding="utf-8")
    loads = Loads(monkeypatch)
    GeoFilter(MODEL_DIR, cache).allowed(*HOME, 1, 0.03, [])
    assert len(loads.refs) == 1
    assert len(json.loads(cache.read_text(encoding="utf-8"))["weeks"]) == 48


def test_cache_for_another_model_file_is_recomputed(tmp_path, monkeypatch):
    cache = tmp_path / "location_weeks.json"
    GeoFilter(MODEL_DIR, cache).allowed(*HOME, 1, 0.03, [])
    data = json.loads(cache.read_text(encoding="utf-8"))
    data["key"]["model"] = [[1, 2], [3, 4]]
    data["weeks"] = [[] for _ in range(48)]
    cache.write_text(json.dumps(data), encoding="utf-8")
    loads = Loads(monkeypatch)
    GeoFilter(MODEL_DIR, cache).allowed(*HOME, 1, 0.03, [])
    assert len(loads.refs) == 1


def test_unknown_location_never_loads_the_geomodel(tmp_path, monkeypatch):
    Loads(monkeypatch, fail=True)
    geo = GeoFilter(MODEL_DIR, tmp_path / "location_weeks.json")
    assert geo.allowed(0.0, 0.0, 5, 0.03, []) is None
    assert not (tmp_path / "location_weeks.json").exists()


def test_unwritable_cache_still_filters(tmp_path):
    geo = GeoFilter(MODEL_DIR, tmp_path / "missing-dir" / "location_weeks.json")
    from songbook.labels import LabelRow
    rows = [LabelRow("Engine", "Engine", "BN_NONE_2", "Anthropogenic")]
    assert geo.allowed(*HOME, 5, 0.03, rows) == {"Engine"}


def test_geomodel_runs_without_xnnpack(tmp_path, monkeypatch):
    loads = Loads(monkeypatch)
    GeoFilter(MODEL_DIR, tmp_path / "location_weeks.json").allowed(*HOME, 1, 0.03, [])
    assert loads.kwargs[0]["experimental_op_resolver_type"] == geo_mod.OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES


@needs_csv
def test_unlikely_is_the_allowed_species_scored_below_rare_below(tmp_path, full_labels):
    geo = GeoFilter(MODEL_DIR, tmp_path / "location_weeks.json")
    allowed = geo.allowed(*HOME, 48, 0.03, full_labels)
    unlikely = geo.unlikely(*HOME, 48, 0.03, full_labels)
    stricter = old_allowed(*HOME, 48, geo_mod.RARE_BELOW, full_labels)
    assert unlikely == allowed - stricter
    assert unlikely and "Cardinalis cardinalis" not in unlikely
    again = GeoFilter(MODEL_DIR, tmp_path / "location_weeks.json")  # from the saved file
    assert again.unlikely(*HOME, 48, 0.03, full_labels) == unlikely


def test_unknown_location_has_no_unlikely_species(tmp_path):
    assert GeoFilter(MODEL_DIR, tmp_path / "w.json").unlikely(0.0, 0.0, 5, 0.03, []) == set()
