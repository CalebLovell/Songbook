"""Write model/species_groups.json: which non-bird classes belong to each one-click species group.

Every class but humans is in exactly one group, birds included. Humans never are: voices are
masked, never saved. Run after the labels CSV changes:

    python tools/build_species_groups.py
"""
from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
LABELS_CSV = MODEL_DIR / "BirdNET+_V3.0_Global_12K_Labels.csv"
OUTPUT = MODEL_DIR / "species_groups.json"

NEVER = {"Homo sapiens"}

# Pets and farm animals (wild boar too: the same species as the farm pig). Every other mammal is wild.
DOMESTIC = {
    "Bos taurus", "Canis familiaris", "Capra hircus", "Equus asinus", "Equus caballus", "Felis catus",
    "Ovis aries", "Sus scrofa",
}

# Order is the order the species filter page shows them in: the first half (rounded up) down its left
# column, the rest down its right. Keep the count even so the columns match. `default` is whether a station that never
# chose records the group: birds and wild mammals start on.
GROUPS = [
    {
        "key": "birds",
        "label": "Birds",
        "description": "Every bird the model knows.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "wild_mammals",
        "label": "Wild mammals",
        "description": "Squirrels, chipmunks, coyotes, foxes, raccoons and deer: wild calls you'll hear "
                       "among the birds and can learn to tell apart.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "domestic",
        "label": "Domestic mammals",
        "description": "Dogs, cats, cattle, horses, goats, sheep and pigs.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "human_sounds",
        "label": "Human sounds",
        "description": "Sirens, engines, aircraft, trains, gunshots, fireworks, power tools and music.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "nature_sounds",
        "label": "Nature sounds",
        "description": "Crackling fire, the one natural sound the model knows.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "insects",
        "label": "Insects",
        "description": "Crickets, katydids, cicadas and bees.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "frogs",
        "label": "Frogs",
        "description": "Spring peepers, chorus frogs, bullfrogs, tree frogs and coquis.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "toads",
        "label": "Toads",
        "description": "American and Fowler's toads, spadefoots and the rest.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "reptiles",
        "label": "Reptiles",
        "description": "Rattlesnakes, geckos, alligators and tortoises.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "fish",
        "label": "Fish",
        "description": "Drums, croakers, toadfish and others that call underwater.",
        "recommended": False,
        "default": False,
    },
]


def is_toad(common: str) -> bool:
    """Toads by their English name: true toads, midwife and fire-bellied toads, spadefoots."""
    name = common.lower()
    return "toad" in name or "spadefoot" in name


def group_of(sci: str, taxon: str, common: str = "") -> str | None:
    """The group key a class belongs to; None for humans."""
    if sci in NEVER:
        return None
    if taxon == "Aves":
        return "birds"
    if taxon == "Mammalia":
        return "domestic" if sci in DOMESTIC else "wild_mammals"
    if taxon == "Amphibia":
        return "toads" if is_toad(common) else "frogs"
    if taxon in ("Insecta", "Arachnida"):
        return "insects"
    if taxon == "Reptilia":
        return "reptiles"
    if taxon == "Actinopterygii":
        return "fish"
    if taxon in ("Anthropogenic", "Music"):
        return "human_sounds"
    if taxon == "Geophony":
        return "nature_sounds"
    raise ValueError(f"No species group for taxon group {taxon!r} ({sci})")


def build(labels_csv: Path = LABELS_CSV) -> dict:
    members: dict[str, list[str]] = {g["key"]: [] for g in GROUPS}
    with open(labels_csv, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            key = group_of(row["scientific_name"], row["taxon_group"], row["common_name"])
            if key:
                members[key].append(row["scientific_name"])
    return {"groups": [{**g, "species": sorted(members[g["key"]])} for g in GROUPS]}


def render(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    OUTPUT.write_text(render(build()), encoding="utf-8")
    counts = {g["key"]: len(g["species"]) for g in build()["groups"]}
    print(f"wrote {OUTPUT.name}: {counts}", file=sys.stderr)
