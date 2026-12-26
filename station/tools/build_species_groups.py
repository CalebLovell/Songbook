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
# The web UI picks a species' icon from its genus, so every page can without asking the station.
GENERA_OUTPUT = MODEL_DIR.parent.parent / "web-ui" / "src" / "lib" / "species-group-genera.json"

NEVER = {"Homo sapiens"}

# Pets and farm animals (wild boar too: the same species as the farm pig). Every other mammal is wild.
DOMESTIC = {
    "Bos taurus", "Canis familiaris", "Capra hircus", "Equus asinus", "Equus caballus", "Felis catus",
    "Ovis aries", "Sus scrofa",
}

# Order is the order the Filters page shows them in: the first half (rounded up) down its left
# column, the rest down its right. Keep the count even so the columns match. `default` is whether a station that never
# chose records the group: birds and wild mammals start on.
GROUPS = [
    {
        "key": "birds",
        "label": "Birds",
        "description": "Songbirds, owls, woodpeckers, ducks, etc.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "wild_mammals",
        "label": "Wild mammals",
        "description": "Squirrels, chipmunks, coyotes, foxes, deer, etc.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "domestic",
        "label": "Domestic mammals",
        "description": "Dogs, cats, cattle, horses, goats, etc.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "human_nature",
        "label": "Humans and nature",
        "description": "Sirens, engines, trains, gunshots, music, fire, etc.",
        "recommended": False,
        "unit": "sounds",
        "default": False,
    },
    {
        "key": "insects",
        "label": "Insects",
        "description": "Crickets, katydids, cicadas, bees, etc.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "frogs_toads",
        "label": "Frogs and toads",
        "description": "Spring peepers, bullfrogs, tree frogs, American toads, etc.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "reptiles",
        "label": "Reptiles",
        "description": "Rattlesnakes, geckos, alligators, tortoises, etc.",
        "recommended": False,
        "default": False,
    },
    {
        "key": "fish",
        "label": "Fish",
        "description": "Catfish, carp, eels, snappers, groupers, etc.",
        "recommended": False,
        "default": False,
    },
]


def group_of(sci: str, taxon: str, common: str = "") -> str | None:
    """The group key a class belongs to; None for humans."""
    if sci in NEVER:
        return None
    if taxon == "Aves":
        return "birds"
    if taxon == "Mammalia":
        return "domestic" if sci in DOMESTIC else "wild_mammals"
    if taxon == "Amphibia":
        return "frogs_toads"
    if taxon in ("Insecta", "Arachnida"):
        return "insects"
    if taxon == "Reptilia":
        return "reptiles"
    if taxon == "Actinopterygii":
        return "fish"
    if taxon in ("Anthropogenic", "Music", "Geophony"):
        return "human_nature"
    raise ValueError(f"No species group for taxon group {taxon!r} ({sci})")


# Descriptions name a few members and end in "etc.", or name every member when they fit. A group of
# sounds says "unit": "sounds" so its count doesn't read as species.
def build(labels_csv: Path = LABELS_CSV) -> dict:
    members: dict[str, list[str]] = {g["key"]: [] for g in GROUPS}
    with open(labels_csv, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            key = group_of(row["scientific_name"], row["taxon_group"], row["common_name"])
            if key:
                members[key].append(row["scientific_name"])
    return {"groups": [{**g, "species": sorted(members[g["key"]])} for g in GROUPS]}


def genera(data: dict) -> dict[str, list[str]]:
    """Each non-bird group's genera (whole names for sounds, which have none)."""
    return {
        g["key"]: sorted({name if g.get("unit") == "sounds" else name.split()[0] for name in g["species"]})
        for g in data["groups"] if g["key"] != "birds"
    }


def render(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    OUTPUT.write_text(render(build()), encoding="utf-8")
    GENERA_OUTPUT.write_text(render(genera(build())), encoding="utf-8")
    counts = {g["key"]: len(g["species"]) for g in build()["groups"]}
    print(f"wrote {OUTPUT.name}: {counts}", file=sys.stderr)
