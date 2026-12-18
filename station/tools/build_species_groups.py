"""Write model/species_groups.json: which non-bird classes belong to each one-click species group.

Birds are never in a group; they are always recorded. Humans are never in a group either:
voices are masked, never saved. Run after the labels CSV changes:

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

# Squirrels and chipmunks (every Sciuridae genus in the labels), wild dogs that howl, and deer.
BACKYARD_GENERA = {
    "Ammospermophilus", "Callosciurus", "Callospermophilus", "Cynomys", "Dremomys", "Eutamias",
    "Funambulus", "Funisciurus", "Glaucomys", "Ictidomys", "Marmota", "Microsciurus", "Neotamias",
    "Otospermophilus", "Paraxerus", "Petaurista", "Poliocitellus", "Ratufa", "Sciurotamias", "Sciurus",
    "Spermophilus", "Tamias", "Tamiasciurus", "Urocitellus", "Xerospermophilus",
    "Alces", "Axis", "Capreolus", "Cervus", "Dama", "Elaphurus", "Hydropotes", "Mazama", "Muntiacus",
    "Odocoileus", "Rangifer", "Rusa",
}
BACKYARD_SPECIES = {"Canis latrans", "Canis lupus", "Canis lupaster"}

# Order is the order the species filter page shows them in. `default` is whether a station
# that never chose records the group: every group stays on until the V3 field test is reviewed.
GROUPS = [
    {
        "key": "backyard",
        "label": "Backyard animals",
        "description": "Squirrels, chipmunks, coyotes, wolves and deer: calls you'll hear among the birds "
                       "and can learn to tell apart.",
        "recommended": True,
        "default": True,
    },
    {
        "key": "mammals",
        "label": "Other mammals",
        "description": "Every other mammal, pets and farm animals included.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "amphibians",
        "label": "Frogs and toads",
        "description": "Spring peepers, chorus frogs, bullfrogs and the rest.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "insects",
        "label": "Insects",
        "description": "Crickets, katydids, cicadas and bees.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "other_animals",
        "label": "Reptiles and fish",
        "description": "The few reptiles and fish the model knows.",
        "recommended": False,
        "default": True,
    },
    {
        "key": "sounds",
        "label": "Human and nature sounds",
        "description": "Sirens, engines, gunshots, fireworks, music, rain and wind.",
        "recommended": False,
        "default": True,
    },
]


def group_of(sci: str, taxon: str) -> str | None:
    """The group key a class belongs to; None for birds and humans."""
    if taxon == "Aves" or sci in NEVER:
        return None
    if taxon == "Mammalia":
        if sci in BACKYARD_SPECIES or sci.split(" ")[0] in BACKYARD_GENERA:
            return "backyard"
        return "mammals"
    if taxon == "Amphibia":
        return "amphibians"
    if taxon in ("Insecta", "Arachnida"):
        return "insects"
    if taxon in ("Reptilia", "Actinopterygii"):
        return "other_animals"
    if taxon in ("Anthropogenic", "Geophony", "Music"):
        return "sounds"
    raise ValueError(f"No species group for taxon group {taxon!r} ({sci})")


def build(labels_csv: Path = LABELS_CSV) -> dict:
    members: dict[str, list[str]] = {g["key"]: [] for g in GROUPS}
    with open(labels_csv, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            key = group_of(row["scientific_name"], row["taxon_group"])
            if key:
                members[key].append(row["scientific_name"])
    return {"groups": [{**g, "species": sorted(members[g["key"]])} for g in GROUPS]}


def render(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    OUTPUT.write_text(render(build()), encoding="utf-8")
    counts = {g["key"]: len(g["species"]) for g in build()["groups"]}
    print(f"wrote {OUTPUT.name}: {counts}", file=sys.stderr)
