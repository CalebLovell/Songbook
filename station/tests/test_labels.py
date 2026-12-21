"""Tests for songbook.labels."""
import logging
from pathlib import Path

import pytest

from songbook.labels import LabelRow, load_labels, localized_names

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
CSV_NAME = "BirdNET+_V3.0_Global_12K_Labels.csv"
needs_csv = pytest.mark.skipif(not (MODEL_DIR / CSV_NAME).is_file(), reason="classifier labels CSV not downloaded")

SMALL_CSV = (
    "ix,birdnet_id,scientific_name,common_name,taxon_group,common_name_de,common_name_zh,common_name_zh-CN\n"
    "0,BN1,Turdus merula,Eurasian Blackbird,Aves,Amsel,烏鶇,乌鸫\n"
    '1,BN2,Homo sapiens,"Human, vocal",Mammalia,,,\n'
    "2,BN3,Chainsaw,Chainsaw,Anthropogenic,Kettensäge,,\n"
)


@pytest.fixture
def small_dir(tmp_path):
    (tmp_path / CSV_NAME).write_text(SMALL_CSV, encoding="utf-8")
    return tmp_path


def test_load_labels_small_in_order(small_dir):
    rows = load_labels(small_dir)
    assert rows == [
        LabelRow("Turdus merula", "Eurasian Blackbird", "BN1", "Aves"),
        LabelRow("Homo sapiens", "Human, vocal", "BN2", "Mammalia"),
        LabelRow("Chainsaw", "Chainsaw", "BN3", "Anthropogenic"),
    ]


def test_localized_names_column_and_fallback(small_dir):
    assert localized_names(small_dir, "de") == {
        "Turdus merula": "Amsel", "Homo sapiens": "Human, vocal", "Chainsaw": "Kettensäge"}
    assert localized_names(small_dir, "zh_CN")["Turdus merula"] == "乌鸫"
    assert localized_names(small_dir, "zh_TW")["Turdus merula"] == "烏鶇"
    assert localized_names(small_dir, "en")["Turdus merula"] == "Eurasian Blackbird"


def test_localized_names_unknown_language_warns_once(small_dir, caplog):
    with caplog.at_level(logging.WARNING, logger="songbook.labels"):
        names = localized_names(small_dir, "xx")
    assert names == {"Turdus merula": "Eurasian Blackbird", "Homo sapiens": "Human, vocal", "Chainsaw": "Chainsaw"}
    assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 1


@needs_csv
def test_real_labels_count_and_human():
    rows = load_labels(MODEL_DIR)
    assert len(rows) == 11725
    assert "Homo sapiens" in [r.sci for r in rows]
    assert all(r.sci and r.common and r.birdnet_id for r in rows)


@needs_csv
def test_real_zh_cn_uses_zh_hyphen_cn_column():
    import csv
    with open(MODEL_DIR / CSV_NAME, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        expected = {}
        for row in reader:
            expected[row["scientific_name"]] = row["common_name_zh-CN"] or row["common_name"]
    names = localized_names(MODEL_DIR, "zh_CN")
    assert names == expected
    assert names != localized_names(MODEL_DIR, "zh_TW")
