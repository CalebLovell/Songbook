"""Tests for songbook.config."""
import logging
import os
from pathlib import Path

import pytest

from songbook.config import Settings, SettingsSource, default_config_path, load_settings


def write(path: Path, text: str) -> Path:
    path.write_text(text, encoding="utf-8")
    return path


def test_empty_file_gives_defaults(tmp_path):
    s = load_settings(write(tmp_path / "c.conf", ""))
    assert s.site_name == "Songbook Station"
    assert s.latitude == 0 and s.longitude == 0
    assert s.location_source == "ip" and s.location_place == ""
    assert s.model == "BirdNET+_V3.0_Global_12K_FP16_pruned"
    assert s.sf_thresh == 0.03 and s.confidence == 0.7 and s.sensitivity == 1.25
    assert s.overlap == 0.0 and s.privacy_threshold == 0
    assert s.recording_length == 15 and s.extraction_length == 6.0 and s.channels == 2
    assert s.rec_card == "default" and s.rtsp_stream == () and s.database_lang == "en"
    assert s.full_disk == "purge" and s.purge_threshold == 95 and s.purge_keep_per_species == 10
    assert s.data_dir == Path("~/songbook-data").expanduser()
    assert s.data_dir.is_absolute()
    assert s.automatic_update is True and s.update_repo == "CalebLovell/Songbook"
    assert dict(s.extra) == {}


def test_missing_file_gives_defaults_and_one_warning(tmp_path, caplog):
    with caplog.at_level(logging.WARNING):
        s = load_settings(tmp_path / "nope.conf")
    assert s == load_settings(write(tmp_path / "e.conf", ""))
    assert len(caplog.records) == 1


def test_quoted_site_name_and_escapes(tmp_path):
    s = load_settings(write(tmp_path / "c.conf", 'SITE_NAME="My Yard"\nREC_CARD="a\\"b\\\\c\\$d\\`e"\n'))
    assert s.site_name == "My Yard"
    assert s.rec_card == 'a"b\\c$d`e'


def test_parsing_rules(tmp_path):
    s = load_settings(write(tmp_path / "c.conf", ("# SITE_NAME=x\n\n  CONFIDENCE = 0.5 \n"
                                                  "noequals\nCONFIDENCE=0.6\nFOO=bar\n")))
    assert s.confidence == 0.6
    assert s.site_name == "Songbook Station"
    assert dict(s.extra) == {"FOO": "bar"}
    with pytest.raises(TypeError):
        s.extra["X"] = "y"  # type: ignore[index]


def test_invalid_confidence_falls_back_with_warning(tmp_path, caplog):
    with caplog.at_level(logging.WARNING):
        s = load_settings(write(tmp_path / "c.conf", "CONFIDENCE=abc\n"))
    assert s.confidence == 0.7
    assert any("CONFIDENCE" in r.getMessage() and "abc" in r.getMessage() for r in caplog.records)


def test_clamping(tmp_path, caplog):
    text = "CONFIDENCE=5\nSENSITIVITY=0\nCHANNELS=7\nEXTRACTION_LENGTH=1\nOVERLAP=9\n"
    with caplog.at_level(logging.WARNING):
        s = load_settings(write(tmp_path / "c.conf", text))
    assert s.confidence == 0.99 and s.sensitivity == 0.5 and s.channels == 2
    assert s.extraction_length == 3 and s.overlap == 1.5
    assert len(caplog.records) == 5


def test_rtsp_and_extraction(tmp_path):
    s = load_settings(write(tmp_path / "c.conf", "RTSP_STREAM=rtsp://a, ,rtsp://b\nEXTRACTION_LENGTH=\n"))
    assert s.rtsp_stream == ("rtsp://a", "rtsp://b")
    assert s.extraction_length == 6.0


def test_enums_bools_and_empty_values(tmp_path, caplog):
    text = ("FULL_DISK=maybe\nAUTOMATIC_UPDATE=0\nSITE_NAME=\nLOCATION_PLACE=\n"
            "DATA_DIR=/srv/x\nPURGE_KEEP_PER_SPECIES=2.5\n")
    with caplog.at_level(logging.WARNING):
        s = load_settings(write(tmp_path / "c.conf", text))
    assert s.full_disk == "purge" and s.automatic_update is False
    assert s.site_name == "Songbook Station" and s.location_place == ""
    assert s.data_dir == Path("/srv/x").absolute() and s.purge_keep_per_species == 10


def test_settings_frozen(tmp_path):
    s = load_settings(write(tmp_path / "c.conf", ""))
    with pytest.raises(Exception):
        s.confidence = 0.1  # type: ignore[misc]
    assert isinstance(s, Settings)


def test_source_rereads_on_change(tmp_path):
    p = write(tmp_path / "c.conf", "CONFIDENCE=0.7\n")
    src = SettingsSource(p)
    first = src.current()
    assert first.confidence == 0.7
    assert src.current() is first
    write(p, "CONFIDENCE=0.5\n")
    os.utime(p, ns=(1, 1))  # force a different mtime even on coarse clocks
    assert src.current().confidence == 0.5


def test_source_keeps_previous_when_file_empty_or_gone(tmp_path):
    p = write(tmp_path / "c.conf", "CONFIDENCE=0.5\n")
    src = SettingsSource(p)
    assert src.current().confidence == 0.5
    write(p, "")
    assert src.current().confidence == 0.5
    p.unlink()
    assert src.current().confidence == 0.5
    write(p, "CONFIDENCE=0.9\n")
    assert src.current().confidence == 0.9


def test_source_rereads_replacement_with_identical_stat(tmp_path):
    p = write(tmp_path / "c.conf", "CONFIDENCE=0.5\n")
    mtime_ns = p.stat().st_mtime_ns
    src = SettingsSource(p)
    assert src.current().confidence == 0.5
    p.unlink()
    assert src.current().confidence == 0.5
    write(p, "CONFIDENCE=0.9\n")
    os.utime(p, ns=(mtime_ns, mtime_ns))  # same size and mtime as the original
    assert src.current().confidence == 0.9


def test_source_missing_file_at_start_then_appears(tmp_path, caplog):
    p = tmp_path / "c.conf"
    src = SettingsSource(p)
    with caplog.at_level(logging.WARNING):
        assert src.current().confidence == 0.7
        src.current()
    assert len(caplog.records) == 1
    write(p, "CONFIDENCE=0.4\n")
    assert src.current().confidence == 0.4


def test_default_config_path(monkeypatch):
    monkeypatch.delenv("SONGBOOK_CONF", raising=False)
    assert default_config_path() == Path("/etc/songbook/songbook.conf")
    monkeypatch.setenv("SONGBOOK_CONF", "/tmp/x.conf")
    assert default_config_path() == Path("/tmp/x.conf")


def _raise_permission(self, *a, **k):
    raise PermissionError("denied")


def test_source_keeps_previous_when_read_fails(tmp_path, monkeypatch, caplog):
    p = write(tmp_path / "c.conf", "CONFIDENCE=0.5\n")
    src = SettingsSource(p)
    assert src.current().confidence == 0.5
    write(p, "CONFIDENCE=0.6\n# padding\n")
    monkeypatch.setattr(Path, "read_text", _raise_permission)
    with caplog.at_level(logging.WARNING):
        assert src.current().confidence == 0.5
    assert caplog.records
    monkeypatch.undo()
    assert src.current().confidence == 0.6  # retried, signature not cached


def test_source_first_read_failure_gives_defaults_then_retries(tmp_path, monkeypatch):
    p = write(tmp_path / "c.conf", "CONFIDENCE=0.5\n")
    src = SettingsSource(p)
    monkeypatch.setattr(Path, "read_text", _raise_permission)
    assert src.current().confidence == 0.7
    monkeypatch.undo()
    assert src.current().confidence == 0.5


def test_expanduser_failure_is_a_bad_value(tmp_path, monkeypatch):
    def boom(self):
        raise RuntimeError("no home")
    monkeypatch.setattr(Path, "expanduser", boom)
    s = load_settings(write(tmp_path / "c.conf", "DATA_DIR=~/x\n"))
    assert s.site_name == "Songbook Station"


def test_overlap_is_capped_at_1_5(tmp_path):
    assert load_settings(write(tmp_path / "a.conf", "OVERLAP=1.5\n")).overlap == 1.5
    assert load_settings(write(tmp_path / "b.conf", "OVERLAP=1.6\n")).overlap == 1.5
    assert load_settings(write(tmp_path / "c.conf", "OVERLAP=2.9\n")).overlap == 1.5
