"""Tests for songbook.cli and songbook.labels.write_labels: the labels and check commands."""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from songbook import cli
from songbook.labels import labels_need_writing, write_labels

STATION = Path(__file__).resolve().parent.parent
MODEL_DIR = STATION / "model"
CSV_NAME = "BirdNET+_V3.0_Global_12K_Labels.csv"
needs_csv = pytest.mark.skipif(not (MODEL_DIR / CSV_NAME).is_file(), reason="classifier labels CSV not downloaded")

SMALL_CSV = (
    "ix,birdnet_id,scientific_name,common_name,taxon_group,common_name_de,common_name_zh,common_name_zh-CN\n"
    "0,BN1,Turdus merula,Eurasian Blackbird,Aves,Amsel,烏鶇,乌鸫\n"
    '1,BN2,Homo sapiens,"Human, vocal",Mammalia,,,\n'
)


@pytest.fixture
def small_dir(tmp_path):
    d = tmp_path / "model"
    d.mkdir()
    (d / CSV_NAME).write_text(SMALL_CSV, encoding="utf-8")
    return d


def lines(path):
    return path.read_text(encoding="utf-8").splitlines()


def test_write_labels_small(small_dir):
    out = write_labels(small_dir, "de")
    assert out == small_dir / "labels.txt"
    assert lines(out) == ["Turdus merula_Amsel", "Homo sapiens_Human, vocal"]
    assert (small_dir / "labels.lang").read_text(encoding="utf-8").strip() == "de"
    assert not list(small_dir.glob("*.tmp*"))


def test_labels_need_writing(small_dir):
    assert labels_need_writing(small_dir, "en")
    write_labels(small_dir, "en")
    assert not labels_need_writing(small_dir, "en")
    assert labels_need_writing(small_dir, "de")
    csv = small_dir / CSV_NAME
    later = (small_dir / "labels.txt").stat().st_mtime + 10
    os.utime(csv, (later, later))
    assert labels_need_writing(small_dir, "en")
    write_labels(small_dir, "en")
    (small_dir / "labels.lang").unlink()
    assert labels_need_writing(small_dir, "en")


@needs_csv
@pytest.mark.parametrize("lang", ["en", "zh_CN"])
def test_write_labels_full_csv(tmp_path, lang):
    shutil.copy(MODEL_DIR / CSV_NAME, tmp_path / CSV_NAME)
    got = lines(write_labels(tmp_path, lang))
    assert len(got) == 11725
    assert all("_" in line and line.split("_", 1)[0] for line in got)
    assert got[0].split("_", 1)[1]
    blackbird = next(line for line in got if line.startswith("Turdus merula_"))
    if lang == "en":
        assert blackbird == "Turdus merula_Common Blackbird"
    else:
        assert blackbird == "Turdus merula_欧乌鸫"


def write_conf(tmp_path, data_dir, **extra):
    conf = tmp_path / "songbook.conf"
    body = [f"DATA_DIR={data_dir}"] + [f"{k}={v}" for k, v in extra.items()]
    conf.write_text("\n".join(body) + "\n", encoding="utf-8")
    return conf


def test_labels_command_uses_database_lang(tmp_path, small_dir, monkeypatch, capsys):
    monkeypatch.setenv("SONGBOOK_CONF", str(write_conf(tmp_path, tmp_path / "data", DATABASE_LANG="zh_CN")))
    monkeypatch.setattr(cli, "MODEL_DIR", small_dir)
    assert cli.main(["labels"]) == 0
    assert lines(small_dir / "labels.txt")[0] == "Turdus merula_乌鸫"
    assert "2 labels" in capsys.readouterr().out


def test_labels_command_without_csv_fails_cleanly(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("SONGBOOK_CONF", str(write_conf(tmp_path, tmp_path / "data")))
    monkeypatch.setattr(cli, "MODEL_DIR", tmp_path / "empty")
    assert cli.main(["labels"]) == 1
    assert "labels" in capsys.readouterr().err


def test_check_with_empty_data_dir(tmp_path, monkeypatch, capsys):
    data = tmp_path / "data"
    monkeypatch.setenv("SONGBOOK_CONF", str(write_conf(tmp_path, data)))
    monkeypatch.setattr(cli, "MODEL_DIR", tmp_path / "no-model")
    assert cli.main(["check"]) == 0
    out = capsys.readouterr().out
    assert str(tmp_path / "songbook.conf") in out
    assert "missing" in out
    assert "dropped recordings: 0" in out.lower()
    assert not data.exists()  # check only looks


def test_check_reports_data(tmp_path, small_dir, monkeypatch, capsys):
    data = tmp_path / "data"
    (data / "incoming").mkdir(parents=True)
    (data / "incoming" / "a.wav").write_bytes(b"x" * 10)
    (data / "clips").mkdir()
    con = sqlite3.connect(data / "songbook.db")
    con.execute("CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Lat, Lon, Cutoff, Week, Sens, "
                "Overlap, File_Name)")
    con.execute("INSERT INTO detections VALUES ('2026-12-12','06:31:18','Cyanocitta cristata','Blue Jay',0.83,0,0,"
                "0.7,45,1.25,0,'x.mp3')")
    con.commit()
    con.close()
    (data / ".songbook-state.json").write_text(json.dumps({"dropped_recordings": 3, "last_run": "2026-12-12T06:00:00"}))
    (small_dir / cli.CLASSIFIER_FILE).write_bytes(b"not the model")
    monkeypatch.setenv("SONGBOOK_CONF", str(write_conf(tmp_path, data, SITE_NAME="Back yard")))
    monkeypatch.setattr(cli, "MODEL_DIR", small_dir)
    assert cli.main(["check"]) == 0
    out = capsys.readouterr().out
    assert "Back yard" in out
    assert "1 rows" in out or "1 row" in out
    assert "2026-12-12 06:31:18 Blue Jay" in out
    assert "a.wav" in out
    assert "dropped recordings: 3" in out.lower()
    for name in cli.DOWNLOADED_MD5:
        line = next(line for line in out.splitlines() if name in line)
        assert "mismatch" in line.lower(), line


def test_check_reports_missing_downloads(tmp_path, small_dir, monkeypatch, capsys):
    (small_dir / CSV_NAME).unlink()
    monkeypatch.setenv("SONGBOOK_CONF", str(write_conf(tmp_path, tmp_path / "data")))
    monkeypatch.setattr(cli, "MODEL_DIR", small_dir)
    assert cli.main(["check"]) == 0
    out = capsys.readouterr().out
    for name in cli.DOWNLOADED_MD5:
        line = next(line for line in out.splitlines() if name in line)
        assert "missing" in line.lower(), line


def test_labels_command_closes_its_file(tmp_path, small_dir, monkeypatch):
    opened = []

    def tracking_open(*args, **kwargs):
        f = open(*args, **kwargs)
        opened.append(f)
        return f

    monkeypatch.setenv("SONGBOOK_CONF", str(write_conf(tmp_path, tmp_path / "data")))
    monkeypatch.setattr(cli, "MODEL_DIR", small_dir)
    monkeypatch.setattr(cli, "open", tracking_open, raising=False)
    assert cli.main(["labels"]) == 0
    assert opened and all(f.closed for f in opened)
    del opened[:]


def test_md5_ok_for_matching_file(tmp_path, monkeypatch):
    f = tmp_path / "x"
    f.write_bytes(b"abc")
    assert cli.md5_file(f) == "900150983cd24fb0d6963f7d28e17f72"


def test_usage_without_arguments(capsys):
    assert cli.main([]) == 0
    out = capsys.readouterr().out
    assert "usage" in out and "run" in out and "check" in out and "labels" in out


def test_usage_with_help(capsys):
    with pytest.raises(SystemExit) as exc:
        cli.main(["--help"])
    assert exc.value.code == 0
    assert "check" in capsys.readouterr().out


def test_python_dash_m_help():
    proc = subprocess.run([sys.executable, "-m", "songbook", "--help"], cwd=STATION, capture_output=True, text=True,
                          timeout=60)
    assert proc.returncode == 0
    assert "labels" in proc.stdout
