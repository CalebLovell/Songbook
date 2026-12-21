from pathlib import Path

from songbook.config import settings_from_text
from songbook.legacy_import import legacy_settings

LEGACY = (
    'SITE_NAME="Lovell Brothers North Station"\n'
    'LATITUDE=39.1031\n'
    'LONGITUDE=-84.5120\n'
    'CONFIDENCE=0.7\n'
    'SENSITIVITY=1.25\n'
    'OVERLAP=1.2\n'
    'PRIVACY_THRESHOLD=0\n'
    'REC_CARD=default\n'
    'CHANNELS=2\n'
    'RTSP_STREAM=\n'
    'DATABASE_LANG=en\n'
    'FULL_DISK=purge\n'
    'PURGE_THRESHOLD=95\n'
    'MODEL=BirdNET_GLOBAL_6K_V2.4_Model_FP16\n'
    'SF_THRESH=0.03\n'
)


def build(text=LEGACY):
    return legacy_settings(text, data_dir=Path("/d"), update_repo="o/r")


def test_carries_station_values():
    s = settings_from_text(build())
    assert (s.latitude, s.longitude) == (39.1031, -84.5120)
    assert s.confidence == 0.7 and s.sensitivity == 1.25
    assert s.site_name == "Lovell Brothers North Station"
    assert s.location_source == "user"


def test_overlap_always_zero_and_v3_model():
    text = build()
    assert "OVERLAP=0.0" in text and "MODEL=BirdNET+_V3.0_Global_12K_FP16_pruned" in text


def test_updates_follow_new_repo():
    text = build()
    assert "AUTOMATIC_UPDATE=1" in text and "UPDATE_REPO=o/r" in text and "DATA_DIR=/d" in text


def test_carries_audio_and_disk_settings():
    text = LEGACY.replace("CHANNELS=2", "CHANNELS=1").replace("PURGE_THRESHOLD=95", "PURGE_THRESHOLD=80")
    s = settings_from_text(build(text))
    assert s.channels == 1 and s.purge_threshold == 80.0


def test_missing_keys_take_defaults_and_quotes_survive():
    s = settings_from_text(build('SITE_NAME="A \\"B\\" Yard"\n'))
    assert s.site_name == 'A "B" Yard' and s.confidence == 0.7
