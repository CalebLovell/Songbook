"""Saves detections: one database row each plus an mp3 clip around the call."""
from __future__ import annotations

import logging
import os
import sqlite3
import subprocess
import time
from pathlib import Path
from typing import Callable, Sequence

import soundfile as sf

from songbook.analyzer import Detection
from songbook.config import SettingsSource

log = logging.getLogger(__name__)

RETRY_DELAYS = (1, 2, 4, 8, 16)
BUSY_TIMEOUT_MS = 10_000
FFMPEG_TIMEOUT_S = 60
_WINDOW_S = 3.0

_SCHEMA = """
CREATE TABLE IF NOT EXISTS detections (
    Date DATE,
    Time TIME,
    Sci_Name VARCHAR(100) NOT NULL,
    Com_Name VARCHAR(100) NOT NULL,
    Confidence FLOAT,
    Lat FLOAT,
    Lon FLOAT,
    Cutoff FLOAT,
    Week INT,
    Sens FLOAT,
    Overlap FLOAT,
    File_Name VARCHAR(100) NOT NULL
);
CREATE INDEX IF NOT EXISTS detections_Com_Name ON detections (Com_Name);
CREATE INDEX IF NOT EXISTS detections_Sci_Name ON detections (Sci_Name);
CREATE INDEX IF NOT EXISTS detections_Date_Time ON detections (Date DESC, Time DESC);
"""

_INSERT = "INSERT INTO detections VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"


class StoreError(Exception):
    """Detections could not be saved; the caller should keep the recording."""


def _connect(db_path: Path, busy_timeout_ms: int) -> sqlite3.Connection:
    con = sqlite3.connect(str(db_path), timeout=busy_timeout_ms / 1000, isolation_level=None)
    con.execute(f"PRAGMA busy_timeout = {int(busy_timeout_ms)}")
    return con


def ensure_schema(db_path: Path, busy_timeout_ms: int = BUSY_TIMEOUT_MS) -> None:
    """Create the detections table and indexes if missing, in WAL mode; never alters existing data."""
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    con = _connect(db_path, busy_timeout_ms)
    try:
        con.execute("PRAGMA journal_mode = WAL")
        con.executescript(_SCHEMA)
    finally:
        con.close()


def safe_name(common: str) -> str:
    """Common name with apostrophes removed and spaces replaced by underscores."""
    return common.replace("'", "").replace(" ", "_")


def clip_name(d: Detection) -> str:
    """Clip file name for a detection (no folder)."""
    stream = f"RTSP_{d.recording.stream}-" if d.recording.stream is not None else ""
    pct = round(d.confidence * 100)
    return f"{safe_name(d.common)}-{pct}-{d.date}-songbook-{stream}{d.time}.mp3"


def _is_busy(exc: sqlite3.OperationalError) -> bool:
    msg = str(exc).lower()
    return "locked" in msg or "busy" in msg


class Store:
    """Writes detections to the database and their clips to disk."""

    def __init__(self, settings_source: SettingsSource, db_path: Path, clips_dir: Path,
                 ffmpeg: str = "ffmpeg", sleep: Callable[[float], None] = time.sleep,
                 retry_delays: Sequence[float] = RETRY_DELAYS, busy_timeout_ms: int = BUSY_TIMEOUT_MS) -> None:
        self._settings = settings_source
        self._db = Path(db_path)
        self._clips = Path(clips_dir)
        self._ffmpeg = ffmpeg
        self._sleep = sleep
        self._delays = tuple(retry_delays)
        self._busy_ms = busy_timeout_ms
        ensure_schema(self._db, busy_timeout_ms)

    def save(self, detections: list[Detection]) -> int:
        """Cut clips and insert one recording's rows in one transaction; rows saved, StoreError if it can't."""
        length = self._settings.current().extraction_length
        created: list[Path] = []
        keep: list[tuple[Detection, str]] = []
        try:
            for d in detections:
                name = clip_name(d)
                path = self._clip_path(d, name)
                if path.exists():
                    keep.append((d, name))
                elif self._cut(d, path, length):
                    created.append(path)
                    keep.append((d, name))
            if keep:
                self._insert(keep)
            return len(keep)
        except BaseException:
            for p in created:
                p.unlink(missing_ok=True)
            raise

    def _clip_path(self, d: Detection, name: str) -> Path:
        return self._clips / "By_Date" / d.date / safe_name(d.common) / name

    def _cut(self, d: Detection, path: Path, length: float) -> bool:
        """Cut a clip centred on the detection window; False (logged) if ffmpeg fails."""
        try:
            total = sf.info(str(d.recording.path)).duration
        except Exception as exc:
            log.error("cannot read %s for clip %s: %s", d.recording.path, path.name, exc)
            return False
        pad = max(0.0, (length - _WINDOW_S) / 2)
        start = max(0.0, d.start_s - pad)
        end = min(total, d.end_s + pad)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f".tmp-{os.getpid()}-{path.name}")
        cmd = [self._ffmpeg, "-nostdin", "-y", "-loglevel", "error", "-ss", f"{start:.3f}", "-to", f"{end:.3f}",
               "-i", str(d.recording.path), "-vn", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", str(tmp)]
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=FFMPEG_TIMEOUT_S)
            if proc.returncode != 0 or not tmp.is_file():
                tail = proc.stderr.decode("utf-8", "replace")[-500:]
                log.error("ffmpeg failed for %s (exit %s): %s", path.name, proc.returncode, tail)
                return False
            os.replace(tmp, path)
            return True
        except (OSError, subprocess.SubprocessError) as exc:
            log.error("ffmpeg could not run for %s: %s", path.name, exc)
            return False
        finally:
            tmp.unlink(missing_ok=True)

    def _insert(self, keep: list[tuple[Detection, str]]) -> None:
        values = [(d.date, d.time, d.sci, d.common, round(d.confidence, 4), d.lat, d.lon, d.cutoff, d.week,
                   d.sensitivity, d.overlap, name) for d, name in keep]
        delays = list(self._delays)
        while True:
            try:
                self._write(values)
                return
            except sqlite3.OperationalError as exc:
                if not _is_busy(exc):
                    raise StoreError(f"database error: {exc}") from exc
                if not delays:
                    raise StoreError(f"database stayed locked: {exc}") from exc
                self._sleep(delays.pop(0))
            except sqlite3.Error as exc:
                raise StoreError(f"database error: {exc}") from exc

    def _write(self, values: list[tuple]) -> None:
        con = _connect(self._db, self._busy_ms)
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                con.executemany(_INSERT, values)
                con.execute("COMMIT")
            except BaseException:
                try:
                    con.execute("ROLLBACK")
                except sqlite3.Error as exc:
                    log.warning("rollback failed: %s", exc)
                raise
        finally:
            con.close()
