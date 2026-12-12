"""Keeps the disk healthy: purges old clips when it fills up and stops the incoming folder overflowing."""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sqlite3
import threading
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, NamedTuple, Optional, Protocol

from songbook.analyzer import RecordingInfo, parse_recording_name
from songbook.pipeline import finished_recordings

log = logging.getLogger("songbook.housekeeping")

STATE_FILE = ".songbook-state.json"
INTERVAL_S = 300.0
INCOMING_INTERVAL_S = 20.0  # 64 MB holds ~22 recordings: a stalled analyzer fills it in ~5.5 min
PURGE_BATCH = 25
PURGE_MARGIN = 2.0
INCOMING_CAPACITY = 64 * 1024 * 1024  # the incoming tmpfs (size=64M)
INCOMING_HIGH = 80.0
INCOMING_LOW = 60.0
STALE_OTHER_S = 3600.0
STALE_WAV_S = 6 * 3600.0

_CLIP = re.compile(r"^(?P<species>.+)-(?P<pct>\d{1,3})-(?P<date>\d{4}-\d{2}-\d{2})-songbook-(?:RTSP_\d+-)?"
                   r"(?P<time>\d{2}:\d{2}:\d{2})\.mp3$")


@dataclass(frozen=True)
class ClipInfo:
    """What a clip's file name says: species folder name, confidence percent, date and time."""

    species: str
    pct: int
    date: str
    time: str


ClipParser = Callable[[Path], Optional[ClipInfo]]


def parse_clip_name(name: str | Path) -> ClipInfo | None:
    """Parse a clip file name (from the right, as species names may contain '-'); None if it isn't one."""
    m = _CLIP.match(Path(name).name)
    if not m:
        return None
    return ClipInfo(m["species"], int(m["pct"]), m["date"], m["time"])


def _clips(clips_root: Path, parse: ClipParser) -> list[tuple[Path, ClipInfo]]:
    """Every parseable clip under clips/By_Date/<date>/<species>/; its date taken from the folder."""
    out = []
    try:
        days = [d for d in (Path(clips_root) / "By_Date").iterdir() if d.is_dir()]
    except OSError:
        return []
    for day in days:
        try:
            files = [f for species in day.iterdir() if species.is_dir() for f in species.iterdir()]
        except OSError:
            continue
        for f in files:
            if f.name.startswith("."):
                continue  # a clip still being written (store.py's .tmp-*)
            info = parse(f)
            if info is None or not f.is_file():
                continue
            out.append((f, ClipInfo(f.parent.name, info.pct, day.name, info.time)))
    return out


def purge_candidates(clips_root: Path, keep_per_species: int, protected: set[Path], *,
                     parse: ClipParser = parse_clip_name) -> list[Path]:
    """Clips that may be deleted, lowest confidence first then oldest; the best N per species and
    protected clips are never included, nor are files whose names don't parse."""
    by_species: dict[str, list[tuple[Path, ClipInfo]]] = {}
    for path, info in _clips(clips_root, parse):
        by_species.setdefault(info.species, []).append((path, info))
    candidates = []
    for items in by_species.values():
        items.sort(key=lambda item: (item[1].pct, item[1].date, item[1].time, item[0].name), reverse=True)
        candidates.extend(items[max(keep_per_species, 0):])
    candidates.sort(key=lambda item: (item[1].pct, item[1].date, item[1].time, item[0].name))
    return [path for path, _ in candidates if path not in protected]


class DiskUsage(Protocol):
    total: int | float
    used: int | float


class _Settings(Protocol):
    def current(self) -> Any: ...


class _Recorder(Protocol):
    def pause(self) -> None: ...

    def resume(self) -> None: ...


class _State(NamedTuple):
    dropped_recordings: int
    last_run: str | None


class Housekeeper:
    """Runs the disk checks once at start and then every five minutes; the incoming folder every 20 s."""

    def __init__(self, settings_source: _Settings, data_dir: Path, recorder: _Recorder, *,
                 disk_usage: Callable[[Path], DiskUsage] = shutil.disk_usage, now: Callable[[], float] = time.time,
                 parse_clip: ClipParser = parse_clip_name,
                 parse_recording: Callable[[Path], RecordingInfo] = parse_recording_name,
                 interval_s: float = INTERVAL_S, incoming_interval_s: float = INCOMING_INTERVAL_S,
                 incoming_capacity: int = INCOMING_CAPACITY, busy: Callable[[], set[Path]] = set,
                 clock: Callable[[], float] = time.monotonic) -> None:
        self._settings = settings_source
        self._data = Path(data_dir)
        self._recorder = recorder
        self._disk_usage = disk_usage
        self._now = now
        self._parse_clip = parse_clip
        self._parse_rec = parse_recording
        self._interval = interval_s
        self._incoming_interval = incoming_interval_s
        self._clock = clock
        self._capacity = incoming_capacity
        self._busy = busy
        self._paused = False

    @property
    def clips_dir(self) -> Path:
        return self._data / "clips"

    @property
    def incoming(self) -> Path:
        return self._data / "incoming"

    def run(self, stop: threading.Event) -> None:
        """Full pass now and every interval; the incoming overflow check in between, until `stop` is set."""
        next_full = self._clock()
        while not stop.is_set():
            if self._clock() >= next_full:
                self.run_once()
                next_full = self._clock() + self._interval
            else:
                self.check_incoming()
            stop.wait(max(0.0, min(self._incoming_interval, next_full - self._clock())))

    def check_incoming(self) -> None:
        """Only the incoming overflow check (the full pass does it too); saves the counter if it dropped any."""
        try:
            dropped = self._overflow()
        except Exception:
            log.exception("incoming check failed")
            return
        if dropped:
            try:
                self._save_state(dropped)
            except OSError as exc:
                log.error("could not write %s: %s", self._data / STATE_FILE, exc)

    def run_once(self) -> None:
        """One pass: full-disk handling, incoming overflow, stale files, then save the state file."""
        settings = self._settings.current()
        dropped = 0
        for step in (lambda: self._full_disk(settings), self._clean_stale, self._overflow):
            try:
                result = step()
            except Exception:
                log.exception("housekeeping step failed")
                continue
            if isinstance(result, int):
                dropped += result
        try:
            self._save_state(dropped)
        except OSError as exc:
            log.error("could not write %s: %s", self._data / STATE_FILE, exc)

    # ---- disk usage

    def _percent(self, path: Path) -> float | None:
        try:
            usage = self._disk_usage(path)
        except OSError as exc:
            log.warning("could not measure disk usage of %s: %s", path, exc)
            return None
        if not usage.total:
            return None
        return 100.0 * usage.used / usage.total

    def _full_disk(self, settings: Any) -> None:
        where = self.clips_dir if self.clips_dir.is_dir() else self._data
        usage = self._percent(where)
        if usage is None:
            return
        threshold = float(settings.purge_threshold)
        low = threshold - PURGE_MARGIN
        if usage >= threshold:
            if settings.full_disk == "keep":
                if not self._paused:
                    log.warning("disk is %.1f %% full (limit %.0f %%) and FULL_DISK=keep; pausing recording",
                                usage, threshold)
                    self._recorder.pause()
                    self._paused = True
                return
            usage = self._purge(settings, usage, low)
        # Purge mode, or under the limit (it may have been raised): nothing should hold recording back.
        if self._paused and (settings.full_disk != "keep" or usage < threshold):
            log.info("disk is %.1f %% full; resuming recording", usage)
            self._recorder.resume()
            self._paused = False

    def _purge(self, settings: Any, usage: float, low: float) -> float:
        candidates = purge_candidates(self.clips_dir, int(settings.purge_keep_per_species), self._protected(),
                                      parse=self._parse_clip)
        log.warning("disk is %.1f %% full; purging up to %d clips until under %.0f %%", usage, len(candidates), low)
        deleted, freed = 0, 0
        folders: set[Path] = set()
        while candidates and usage >= low:
            batch, candidates = candidates[:PURGE_BATCH], candidates[PURGE_BATCH:]
            for path in batch:
                try:
                    size = path.stat().st_size
                    path.unlink()
                except FileNotFoundError:
                    continue
                except OSError as exc:
                    log.error("could not delete clip %s: %s", path, exc)
                    continue
                deleted += 1
                freed += size
                folders.add(path.parent)
            measured = self._percent(self.clips_dir)
            if measured is None:
                break
            usage = measured
        self._remove_empty(folders)
        log.info("deleted %d clip%s, %.1f MB freed; disk now %.1f %% full",
                 deleted, "" if deleted == 1 else "s", freed / 1_000_000, usage)
        return usage

    @staticmethod
    def _remove_empty(folders: set[Path]) -> None:
        for species in folders:
            for folder in (species, species.parent):
                try:
                    folder.rmdir()
                except OSError:
                    pass  # not empty, or gone already

    def _protected(self) -> set[Path]:
        """Clips the web UI's reviews table marks confirmed (empty when there is no such table)."""
        db = self._data / "songbook.db"
        if not db.is_file():
            return set()
        try:
            con = sqlite3.connect(f"{db.resolve().as_uri()}?mode=ro", uri=True, timeout=5)
            try:
                rows = con.execute("SELECT Date, File_Name FROM reviews WHERE action = 'confirmed'").fetchall()
            finally:
                con.close()
        except sqlite3.Error:
            return set()
        out = set()
        for day, name in rows:
            info = self._parse_clip(Path(str(name)))
            if info is not None:
                out.add(self.clips_dir / "By_Date" / str(day) / info.species / str(name))
        return out

    # ---- incoming

    def _overflow(self) -> int:
        """Drop the oldest ready recordings while the WAVs in incoming fill most of its 64 MB; how many were
        dropped. Measured from the WAV sizes, so it works the same whether or not the tmpfs is mounted."""
        if not self.incoming.is_dir():
            return 0
        usage = self._incoming_fill()
        if usage <= INCOMING_HIGH:
            return 0
        length = self._settings.current().recording_length
        ready = finished_recordings(self.incoming, length, now=self._now, parse=self._parse_rec)
        keep = self._newest_per_source() | set(self._busy())
        dropped = 0
        for path in ready:
            if usage < INCOMING_LOW:
                break
            if path in keep:
                continue
            try:
                path.unlink()
            except FileNotFoundError:
                continue
            except OSError as exc:
                log.error("could not drop %s: %s", path.name, exc)
                continue
            dropped += 1
            log.warning("incoming is %.0f %% full: analysis has fallen behind; dropped %s", usage, path.name)
            usage = self._incoming_fill()
        return dropped

    def _incoming_fill(self) -> float:
        """Total size of the WAVs in incoming as a percentage of the incoming tmpfs size."""
        total = 0
        for path in self.incoming.glob("*"):
            if path.suffix.lower() != ".wav":
                continue
            try:
                total += path.stat().st_size
            except OSError:
                continue
        return 100.0 * total / self._capacity if self._capacity > 0 else 0.0

    def _newest_per_source(self) -> set[Path]:
        newest: dict[int | None, RecordingInfo] = {}
        for path in self.incoming.glob("*"):
            if path.suffix.lower() != ".wav":
                continue
            try:
                info = self._parse_rec(path)
            except ValueError:
                continue
            best = newest.get(info.stream)
            if best is None or (info.start, path.name) > (best.start, best.path.name):
                newest[info.stream] = info
        return {info.path for info in newest.values()}

    def _clean_stale(self) -> None:
        """Delete non-WAV files older than an hour and WAVs older than six hours (stuck)."""
        try:
            entries = list(self.incoming.iterdir())
        except OSError:
            return
        t = self._now()
        for path in entries:
            try:
                st = path.stat()
                if not path.is_file():
                    continue
                age = t - st.st_mtime
                wav = path.suffix.lower() == ".wav"
                if age > (STALE_WAV_S if wav else STALE_OTHER_S):
                    path.unlink()
                    log.warning("deleted stale %s from incoming (%.1f h old)", path.name, age / 3600)
            except FileNotFoundError:
                continue
            except OSError as exc:
                log.error("could not delete stale %s: %s", path.name, exc)

    # ---- state file

    def _save_state(self, dropped: int) -> None:
        state = read_state(self._data)
        total = state.dropped_recordings + dropped
        when = datetime.fromtimestamp(self._now()).isoformat(timespec="seconds")
        self._data.mkdir(parents=True, exist_ok=True)
        path = self._data / STATE_FILE
        tmp = path.with_name(f"{STATE_FILE}.{os.getpid()}.tmp")
        try:
            tmp.write_text(json.dumps({"dropped_recordings": total, "last_run": when}) + "\n", encoding="utf-8")
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def read_state(data_dir: Path) -> _State:
    """Dropped-recordings counter and last housekeeping run from the state file (zero/None if unreadable)."""
    try:
        raw = json.loads((Path(data_dir) / STATE_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return _State(0, None)
    if not isinstance(raw, dict):
        return _State(0, None)
    dropped = raw.get("dropped_recordings")
    last = raw.get("last_run")
    return _State(dropped if isinstance(dropped, int) and dropped >= 0 else 0,
                  last if isinstance(last, str) else None)
