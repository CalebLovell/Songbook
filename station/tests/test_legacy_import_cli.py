"""End-to-end test of `songbook import-legacy` on a fixture legacy home."""
import shutil
import sqlite3

import pytest

from songbook import cli
from songbook.config import settings_from_text

_SCHEMA = """
CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL,
    Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT,
    Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL);
"""
_SPECIES = [("Troglodytes aedon", "House Wren"), ("Dryobates villosus", "Hairy Woodpecker"),
            ("Cardinalis cardinalis", "Northern Cardinal")]


def _add(db, n, sci, com, day="2026-12-15"):
    con = sqlite3.connect(db)
    con.execute("INSERT INTO detections VALUES (?,?,?,?,0.9,1,2,0.7,50,1.25,0.5,?)",
                (day, f"05:{n:02d}:00", sci, com, f"{com.replace(' ', '_')}-{n}.mp3"))
    con.commit()
    con.close()


@pytest.fixture
def station(tmp_path, monkeypatch):
    home = tmp_path / "home"
    scripts = home / "BirdNET-Pi" / "scripts"
    scripts.mkdir(parents=True)
    db = scripts / "birds.db"
    setup = sqlite3.connect(db)
    setup.executescript(_SCHEMA)
    setup.close()
    for i in range(30):
        sci, com = _SPECIES[i % 3]
        _add(db, i, sci, com)
        if i % 5:  # some rows have no clip on disk
            folder = com.replace(" ", "_")
            clip = home / "BirdSongs/Extracted/By_Date/2026-12-15" / folder / f"{folder}-{i}.mp3"
            clip.parent.mkdir(parents=True, exist_ok=True)
            clip.write_bytes(b"mp3")
    (home / "BirdNET-Pi" / "whitelist_species_list.txt").write_text(
        "Canis lupus_Gray Wolf\nDryobates villosus_Hairy Woodpecker\n", encoding="utf-8")
    conf = tmp_path / "birdnet.conf"
    conf.write_text('SITE_NAME="Backyard"\nLATITUDE=40.1\nLONGITUDE=-75.2\nOVERLAP=1.5\n', encoding="utf-8")
    auth = tmp_path / "old-auth.conf"
    auth.write_text("hash\n", encoding="utf-8")
    dest = tmp_path / "etc" / "songbook.conf"
    dest.parent.mkdir()
    data = tmp_path / "data"
    dest.write_text(f"DATA_DIR={data}\n", encoding="utf-8")
    monkeypatch.setenv("SONGBOOK_CONF", str(dest))
    return home, conf, auth, dest, data, tmp_path


def _run(station, *extra):
    home, conf, auth, _dest, _data, tmp = station
    return cli.main(["import-legacy", "--legacy-home", str(home), "--conf", str(conf),
                     "--update-repo", "o/r", "--legacy-auth", str(auth),
                     "--auth", str(tmp / "new" / "auth.conf"), *extra])


def _names(db):
    con = sqlite3.connect(db)
    try:
        return {r[0] for r in con.execute("SELECT DISTINCT Sci_Name FROM detections")}
    finally:
        con.close()


def test_import_then_top_up(station, capsys):
    home, _conf, _auth, dest, data, tmp = station
    assert _run(station) == 0
    db = data / "songbook.db"
    con = sqlite3.connect(db)
    assert con.execute("SELECT COUNT(*) FROM detections").fetchone()[0] == 30
    con.close()
    sci = _names(db)
    assert "Dryobates villosus" not in sci and "Cardinalis cardinalis" in sci
    assert "Leuconotopicus villosus" in sci
    con = sqlite3.connect(db)
    assert con.execute("SELECT COUNT(*) FROM detections WHERE Sci_Name='Leuconotopicus villosus' "
                       "AND Com_Name='Hairy Woodpecker'").fetchone()[0] == 10
    con.close()
    settings = settings_from_text(dest.read_text(encoding="utf-8"))
    assert settings.overlap == 0.0 and settings.update_repo == "o/r" and settings.data_dir == data
    lists = (data / "lists" / "whitelist_species_list.txt").read_text(encoding="utf-8")
    assert "Canis lupus_Gray Wolf" in lists and "Dryobates villosus" not in lists
    assert (tmp / "new" / "auth.conf").read_text(encoding="utf-8") == "hash\n"
    clips = list((data / "clips" / "By_Date").rglob("*.mp3"))
    assert len(clips) == 24
    assert not (data / "songbook.db.part").exists()
    assert _run(station, "--top-up") == 0
    assert "added 0 rows" in capsys.readouterr().out


def test_top_up_adds_new_rows_and_clips_under_renamed_folder(station):
    home, *_rest, data, _tmp = station
    assert _run(station) == 0
    db = home / "BirdNET-Pi/scripts/birds.db"
    _add(db, 59, "Troglodytes aedon", "House Wren", "2026-12-16")
    clip = home / "BirdSongs/Extracted/By_Date/2026-12-16/House_Wren/House_Wren-59.mp3"
    clip.parent.mkdir(parents=True)
    clip.write_bytes(b"x")
    assert _run(station, "--top-up") == 0
    new = list((data / "clips" / "By_Date" / "2026-12-16").rglob("*.mp3"))
    assert len(new) == 1 and new[0].parent.name == "Northern_House_Wren"


def test_import_finds_birds_db_under_station(station):
    """Stations installed after the station/ move keep birds.db in BirdNET-Pi/station/scripts."""
    home, *_rest, data, _tmp = station
    legacy = home / "BirdNET-Pi"
    (legacy / "station").mkdir()
    shutil.move(str(legacy / "scripts"), str(legacy / "station" / "scripts"))
    assert _run(station) == 0
    con = sqlite3.connect(data / "songbook.db")
    assert con.execute("SELECT COUNT(*) FROM detections").fetchone()[0] == 30
    con.close()


def test_missing_database_fails_with_one_line(station, capsys):
    (station[0] / "BirdNET-Pi/scripts/birds.db").unlink()
    assert _run(station) == 1
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1 and "birds.db" in err


def test_full_import_refuses_when_destination_has_detections(station, capsys):
    _home, _conf, _auth, dest, data, _tmp = station
    data.mkdir()
    con = sqlite3.connect(data / "songbook.db")
    con.executescript(_SCHEMA)
    con.close()
    _add(data / "songbook.db", 1, "Cardinalis cardinalis", "Northern Cardinal")
    before = (data / "songbook.db").read_bytes()
    conf_before = dest.read_text(encoding="utf-8")
    assert _run(station) == 1
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1 and "use --top-up" in err
    assert (data / "songbook.db").read_bytes() == before
    assert dest.read_text(encoding="utf-8") == conf_before and not (data / "lists").exists()


def test_full_import_replaces_empty_destination_and_clears_stale_wal(station):
    *_, data, _tmp = station
    data.mkdir()
    con = sqlite3.connect(data / "songbook.db")
    con.executescript(_SCHEMA)
    con.close()
    (data / "songbook.db-wal").write_bytes(b"stale")
    (data / "songbook.db-shm").write_bytes(b"stale")
    assert _run(station) == 0
    assert not (data / "songbook.db-wal").exists() and not (data / "songbook.db-shm").exists()
    con = sqlite3.connect(data / "songbook.db")
    assert con.execute("SELECT COUNT(*) FROM detections").fetchone()[0] == 30
    con.close()


def test_merge_adds_only_new_rows(station, tmp_path, capsys):
    import os
    *_, data, _tmp = station
    assert _run(station) == 0
    src = tmp_path / "card"
    src.mkdir()
    db = src / "songbook.db"
    con = sqlite3.connect(db)
    con.executescript(_SCHEMA)
    con.close()
    # 2 rows collide with the station's own (05:00 and 05:01 on 2026-12-15, same species), 4 are new
    _add(db, 0, "Troglodytes aedon", "Northern House Wren")
    _add(db, 1, "Leuconotopicus villosus", "Hairy Woodpecker")
    for n in range(40, 44):
        _add(db, n, "Cardinalis cardinalis", "Northern Cardinal", "2026-12-18")
    by_date = src / "clips" / "By_Date"
    for n in range(40, 44):
        clip = by_date / "2026-12-18" / "Northern_Cardinal" / f"Northern_Cardinal-{n}.mp3"
        clip.parent.mkdir(parents=True, exist_ok=True)
        clip.write_bytes(b"mp3")
    os.utime(db, (1_000_000, 1_000_000))
    before = db.read_bytes()
    capsys.readouterr()

    args = ["import-legacy", "--merge-db", str(db), "--merge-clips", str(by_date)]
    assert cli.main(args) == 0
    assert "added 4 rows; clips linked 4, skipped 0" in capsys.readouterr().out
    con = sqlite3.connect(data / "songbook.db")
    assert con.execute("SELECT COUNT(*) FROM detections").fetchone()[0] == 34
    con.close()
    assert len(list((data / "clips/By_Date/2026-12-18/Northern_Cardinal").glob("*.mp3"))) == 4

    assert cli.main(args) == 0
    assert "added 0 rows; clips linked 0, skipped 4" in capsys.readouterr().out
    assert db.read_bytes() == before and os.stat(db).st_mtime == 1_000_000


def test_merge_needs_both_paths(station, capsys):
    assert cli.main(["import-legacy", "--merge-db", "x.db"]) == 1
    assert "go together" in capsys.readouterr().err
