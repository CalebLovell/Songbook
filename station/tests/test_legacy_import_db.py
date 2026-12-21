"""Tests for copying, renaming and topping up a legacy birds.db."""
import sqlite3
from pathlib import Path

import pytest

from songbook.legacy_import import copy_database, rename_species, top_up

_SCHEMA = """
CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL,
    Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT,
    Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL);
CREATE INDEX detections_Date_Time ON detections (Date DESC, Time DESC);
CREATE INDEX detections_extra ON detections (File_Name);
CREATE TABLE reviews (Date TEXT, Time TEXT, Com_Name TEXT, File_Name TEXT, action TEXT,
    PRIMARY KEY (Date, Time, Com_Name, File_Name));
"""


def add_row(db: Path, date: str, time: str, sci="Troglodytes aedon", com="House Wren"):
    con = sqlite3.connect(db)
    con.execute("INSERT INTO detections VALUES (?,?,?,?,0.9,1,2,0.7,50,1.25,0,?)",
                (date, time, sci, com, f"{com}-{date}-{time}.mp3"))
    con.commit()
    con.close()


@pytest.fixture
def legacy_db(tmp_path):
    db = tmp_path / "birds.db"
    con = sqlite3.connect(db)
    con.executescript(_SCHEMA)
    con.execute("INSERT INTO reviews VALUES ('2026-12-15','05:00:00','House Wren','a.mp3','keep')")
    con.commit()
    con.close()
    add_row(db, "2026-12-15", "05:00:00")
    add_row(db, "2026-12-15", "06:00:00", "Dryobates villosus", "Hairy Woodpecker")
    add_row(db, "2026-12-16", "06:00:00", "Dryobates villosus", "Hairy Woodpecker")
    return db


def tables(db: Path) -> set[str]:
    con = sqlite3.connect(db)
    try:
        return {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    finally:
        con.close()


def rows(db: Path, sci: str) -> int:
    con = sqlite3.connect(db)
    try:
        return con.execute("SELECT COUNT(*) FROM detections WHERE Sci_Name=?", (sci,)).fetchone()[0]
    finally:
        con.close()


def test_copy_keeps_every_table_and_row(legacy_db, tmp_path):
    n = copy_database(legacy_db, tmp_path / "songbook.db")
    assert n == 3 and tables(tmp_path / "songbook.db") >= {"detections", "reviews"}


def test_source_opened_read_only(legacy_db, tmp_path):
    before = legacy_db.stat().st_mtime_ns
    copy_database(legacy_db, tmp_path / "s.db")
    assert legacy_db.stat().st_mtime_ns == before


def test_rename_rewrites_sci_and_common(legacy_db, tmp_path):
    db = tmp_path / "s.db"
    copy_database(legacy_db, db)
    changes = rename_species(db, {"Dryobates villosus": "Leuconotopicus villosus"},
                             {"Leuconotopicus villosus": "Hairy Woodpecker"})
    assert rows(db, "Leuconotopicus villosus") == 2 and changes == {}
    assert rows(db, "Dryobates villosus") == 0


def test_rename_changes_common_name_when_v3_differs(legacy_db, tmp_path):
    db = tmp_path / "s.db"
    copy_database(legacy_db, db)
    changes = rename_species(db, {}, {"Troglodytes aedon": "Northern House Wren"})
    assert changes == {"House Wren": "Northern House Wren"}
    con = sqlite3.connect(db)
    assert con.execute("SELECT Com_Name FROM reviews").fetchone()[0] == "Northern House Wren"
    assert con.execute("SELECT COUNT(*) FROM detections WHERE Com_Name='Hairy Woodpecker'").fetchone()[0] == 2
    con.close()


def test_top_up_adds_only_newer_rows(legacy_db, tmp_path):
    dst = tmp_path / "s.db"
    copy_database(legacy_db, dst)
    add_row(legacy_db, "2026-12-17", "05:00:00", "Dryobates villosus", "Hairy Woodpecker")
    n = top_up(legacy_db, dst, {"Dryobates villosus": "Leuconotopicus villosus"},
               {"Leuconotopicus villosus": "Hairy Woodpecker"})
    assert n == 1 and rows(dst, "Leuconotopicus villosus") == 1
    assert top_up(legacy_db, dst, {}, {}) == 0


def _with_web_tables(db: Path) -> None:
    con = sqlite3.connect(db)
    con.executescript("""
    CREATE TABLE species_prefs (sci_name TEXT PRIMARY KEY, com_name TEXT, favorite INT, muted INT,
        notify_mode TEXT, updated_at TEXT);
    CREATE TABLE notes (id INTEGER PRIMARY KEY, date TEXT, sci_name TEXT, file_name TEXT, body TEXT);
    CREATE TABLE detection_reviews (id INTEGER PRIMARY KEY, file_name TEXT, sci_name TEXT,
        com_name TEXT, status TEXT);
    INSERT INTO species_prefs VALUES ('Dryobates villosus','Hairy Wdpkr',1,0,'a','2026-01-01');
    INSERT INTO species_prefs VALUES ('Leuconotopicus villosus','Hairy',0,1,'b','2026-02-01');
    INSERT INTO species_prefs VALUES ('Troglodytes aedon','house wren',0,0,'c','2026-01-01');
    INSERT INTO notes VALUES (1,'2026-12-15','Dryobates villosus','a.mp3','hi');
    INSERT INTO detection_reviews VALUES (1,'a.mp3','Dryobates villosus','Hairy Woodpecker','ok');
    """)
    con.commit()
    con.close()


def test_rename_covers_lowercase_web_ui_tables_and_merges_prefs(legacy_db, tmp_path):
    db = tmp_path / "s.db"
    copy_database(legacy_db, db)
    _with_web_tables(db)
    rename_species(db, {"Dryobates villosus": "Leuconotopicus villosus"},
                   {"Leuconotopicus villosus": "Hairy Woodpecker", "Troglodytes aedon": "House Wren"})
    con = sqlite3.connect(db)
    assert con.execute("SELECT sci_name, com_name, favorite, muted, notify_mode FROM species_prefs "
                       "ORDER BY sci_name").fetchall() == [
        ("Leuconotopicus villosus", "Hairy Woodpecker", 1, 1, "b"),
        ("Troglodytes aedon", "House Wren", 0, 0, "c")]
    assert con.execute("SELECT sci_name FROM notes").fetchone()[0] == "Leuconotopicus villosus"
    assert con.execute("SELECT sci_name, com_name FROM detection_reviews").fetchone() == (
        "Leuconotopicus villosus", "Hairy Woodpecker")
    con.close()


def test_top_up_keeps_same_second_row_with_other_file(legacy_db, tmp_path):
    dst = tmp_path / "s.db"
    copy_database(legacy_db, dst)
    con = sqlite3.connect(legacy_db)
    con.execute("INSERT INTO detections VALUES ('2026-12-16','06:00:00','Troglodytes aedon','House Wren',"
                "0.8,1,2,0.7,50,1.25,0,'other.mp3')")
    con.commit()
    con.close()
    assert top_up(legacy_db, dst, {}, {}) == 1
    assert top_up(legacy_db, dst, {}, {}) == 0
