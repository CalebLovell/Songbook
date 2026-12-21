"""Write model/legacy_species_map.json: V2.4 scientific name -> V3 scientific name, renamed classes only.

Legacy stations recorded under the V2.4 model's names. For each V2.4 class V3 lacks by scientific name,
match its English name against V3's, then a hand-written lump table. Run with the V2.4 English labels
(`git show main:station/model/l18n/labels_en.json`):

    python tools/build_legacy_species_map.py --v24 labels_en.json --out model/legacy_species_map.json
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
LABELS_CSV = MODEL_DIR / "BirdNET+_V3.0_Global_12K_Labels.csv"

# V2.4 classes V3 folds into one class: the three redpolls are V3's single "Redpoll".
LUMPS = {
    "Acanthis hornemanni": "Acanthis flammea",
    "Acanthis cabaret": "Acanthis flammea",
}


def build(v24: dict[str, str], v3_rows: list[tuple[str, str]]) -> tuple[dict[str, str], list[str]]:
    """Return (renames, unmapped V2.4 scientific names)."""
    v3_sci = {sci for sci, _ in v3_rows}
    by_english: dict[str, str] = {}
    for sci, english in v3_rows:
        by_english.setdefault(english.casefold(), sci)
    renames: dict[str, str] = {}
    unmapped: list[str] = []
    for sci, english in sorted(v24.items()):
        if sci in v3_sci:
            continue
        target = by_english.get(english.casefold()) or LUMPS.get(sci)
        if target and target in v3_sci:
            renames[sci] = target
        else:
            unmapped.append(sci)
    return renames, unmapped


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--v24", required=True, type=Path, help="V2.4 labels_en.json (scientific name -> English)")
    ap.add_argument("--out", type=Path, default=MODEL_DIR / "legacy_species_map.json")
    args = ap.parse_args(argv)
    v24 = json.loads(args.v24.read_text(encoding="utf-8"))
    with open(LABELS_CSV, encoding="utf-8-sig", newline="") as f:
        v3_rows = [(r["scientific_name"], r["common_name_en"] or r["common_name"]) for r in csv.DictReader(f)]
    renames, unmapped = build(v24, v3_rows)
    args.out.write_text(json.dumps(renames, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(f"{len(renames)} renamed, {len(unmapped)} unmapped")
    for sci in unmapped:
        print(f"  unmapped: {sci} ({v24[sci]})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
