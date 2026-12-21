"""Classifier class labels and their localized common names."""
from __future__ import annotations

import csv
import functools
import logging
import os
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger("songbook.labels")

LABELS_CSV = "BirdNET+_V3.0_Global_12K_Labels.csv"
_LANG_COLUMN = {"zh_CN": "zh-CN", "zh_TW": "zh"}


@dataclass(frozen=True)
class LabelRow:
    """One classifier class: scientific name, English common name, BirdNET id and taxon group."""

    sci: str
    common: str
    birdnet_id: str
    group: str


def _csv_path(model_dir: Path) -> Path:
    return Path(model_dir).resolve() / LABELS_CSV


@functools.lru_cache(maxsize=None)
def _load_rows(path: Path) -> tuple[LabelRow, ...]:
    with open(path, encoding="utf-8", newline="") as f:
        return tuple(
            LabelRow(r["scientific_name"], r["common_name"], r["birdnet_id"], r["taxon_group"])
            for r in csv.DictReader(f)
        )


@functools.lru_cache(maxsize=None)
def _load_names(path: Path, lang: str) -> tuple[tuple[str, str], ...]:
    column = "common_name_" + _LANG_COLUMN.get(lang, lang)
    with open(path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        if column not in (reader.fieldnames or ()):
            log.warning("No %s column in %s; using English common names", column, path.name)
            column = "common_name"
        return tuple((r["scientific_name"], r[column] or r["common_name"]) for r in reader)


def load_labels(model_dir: Path) -> list[LabelRow]:
    """All classifier classes, in model output order."""
    return list(_load_rows(_csv_path(model_dir)))


def localized_names(model_dir: Path, lang: str) -> dict[str, str]:
    """Scientific name -> common name in `lang` (English where the language has no name)."""
    return dict(_load_names(_csv_path(model_dir), lang))


LABELS_TXT = "labels.txt"
LABELS_LANG = "labels.lang"


def labels_need_writing(model_dir: Path, lang: str) -> bool:
    """True when labels.txt is missing, older than the labels CSV, or was written for another language."""
    model_dir = Path(model_dir)
    try:
        written = (model_dir / LABELS_TXT).stat().st_mtime
        recorded = (model_dir / LABELS_LANG).read_text(encoding="utf-8").strip()
    except OSError:
        return True
    try:
        source = (model_dir / LABELS_CSV).stat().st_mtime
    except OSError:
        source = 0.0
    return recorded != lang or source > written


def _write_atomic(path: Path, text: str) -> None:
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def write_labels(model_dir: Path, lang: str) -> Path:
    """Write <model_dir>/labels.txt (`Sci_Common`, common name in `lang`, model order) and record `lang`."""
    model_dir = Path(model_dir)
    rows = load_labels(model_dir)
    names = localized_names(model_dir, lang)
    path = model_dir / LABELS_TXT
    _write_atomic(path, "".join(f"{r.sci}_{names.get(r.sci) or r.common}\n" for r in rows))
    _write_atomic(model_dir / LABELS_LANG, lang + "\n")
    return path
