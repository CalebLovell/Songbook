"""model/species_groups.json stays in step with the labels CSV and tools/build_species_groups.py."""
import csv
import json
import importlib.util
from pathlib import Path

from songbook.analyzer import load_species_groups
from songbook.labels import LABELS_CSV

STATION = Path(__file__).resolve().parent.parent
MODEL_DIR = STATION / "model"


def _builder():
    spec = importlib.util.spec_from_file_location("build_species_groups", STATION / "tools" / "build_species_groups.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_groups_json_matches_the_builder():
    builder = _builder()
    committed = (MODEL_DIR / "species_groups.json").read_text(encoding="utf-8")
    assert committed == builder.render(builder.build(MODEL_DIR / LABELS_CSV)), \
        "species_groups.json is stale: run python tools/build_species_groups.py"


def test_web_ui_genera_match_the_builder():
    builder = _builder()
    # Compared as data: Biome formats the file with the rest of the web UI.
    committed = json.loads(builder.GENERA_OUTPUT.read_text(encoding="utf-8"))
    assert committed == builder.genera(builder.build(MODEL_DIR / LABELS_CSV)), \
        "species-group-genera.json is stale: run python tools/build_species_groups.py"


def test_every_non_human_class_is_in_exactly_one_group():
    with open(MODEL_DIR / LABELS_CSV, encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    groups = load_species_groups(MODEL_DIR)
    assert groups is not None
    members = [sci for g in groups for sci in g.species]
    expected = [r["scientific_name"] for r in rows if r["scientific_name"] != "Homo sapiens"]
    assert len(members) == len(set(members))
    assert sorted(members) == sorted(expected)
    assert "Homo sapiens" not in members


def test_group_keys_are_the_contract():
    groups = load_species_groups(MODEL_DIR)
    assert [g.key for g in groups] == [
        "birds", "wild_mammals", "domestic", "human_nature", "insects", "frogs_toads",
        "reptiles", "fish"]


def test_birds_and_wild_mammals_start_on_and_none_is_recommended():
    groups = load_species_groups(MODEL_DIR)
    assert [g.key for g in groups if g.default] == ["birds", "wild_mammals"]
    raw = json.loads((MODEL_DIR / "species_groups.json").read_text(encoding="utf-8"))
    assert not any(g["recommended"] for g in raw["groups"])


def test_pets_and_farm_animals_are_apart_from_wild_mammals():
    by_key = {g.key: set(g.species) for g in load_species_groups(MODEL_DIR)}
    assert {"Canis familiaris", "Felis catus", "Bos taurus", "Sus scrofa"} <= by_key["domestic"]
    assert {"Canis latrans", "Vulpes vulpes", "Procyon lotor", "Tamias striatus",
            "Odocoileus virginianus"} <= by_key["wild_mammals"]


def test_frogs_with_toads_and_fire_with_human_sounds():
    by_key = {g.key: set(g.species) for g in load_species_groups(MODEL_DIR)}
    assert {"Anaxyrus americanus", "Pseudacris crucifer", "Lithobates catesbeianus"} <= by_key["frogs_toads"]
    assert {"Fire", "Music"} <= by_key["human_nature"]
