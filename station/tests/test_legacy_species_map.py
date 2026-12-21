"""Tests for the V2.4 -> V3 species name table."""
from pathlib import Path

from songbook.labels import load_labels
from songbook.legacy_import import load_species_map

MODEL = Path(__file__).resolve().parent.parent / "model"
V3_REDPOLL = "Acanthis flammea"


def test_known_renames():
    m = load_species_map(MODEL)
    assert m["Dryobates villosus"] == "Leuconotopicus villosus"
    assert m["Accipiter cooperii"] == "Astur cooperii"
    assert m["Troglodytes hiemalis"] == "Nannus hiemalis"


def test_redpolls_lump_into_v3_redpoll():
    m = load_species_map(MODEL)
    for old in ("Acanthis hornemanni", "Acanthis cabaret", "Acanthis flammea"):
        assert m.get(old, old) == V3_REDPOLL


def test_every_target_is_a_v3_class():
    names = {r.sci for r in load_labels(MODEL)}
    assert set(load_species_map(MODEL).values()) <= names


def test_same_scientific_name_is_not_listed():
    assert "Cardinalis cardinalis" not in load_species_map(MODEL)
