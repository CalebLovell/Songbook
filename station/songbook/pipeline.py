"""The continuous analysis loop: find finished recordings, analyse them, store detections, remove them."""
from __future__ import annotations

import dataclasses
import logging
import stat
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Callable, Protocol, Sequence

from songbook.analyzer import (
    TOUCH_S,
    Detection,
    RecordingInfo,
    Run,
    chunk_audio,
    keep_needed,
    load_species_lists,
    mask_voices,
    merge_runs,
    parse_recording_name,
    pick_detections,
    read_audio,
    voice_depth,
)
from songbook.config import Settings
from songbook.geo import week48
from songbook.labels import LabelRow, load_labels, localized_names
from songbook.store import StoreError

log = logging.getLogger("songbook.pipeline")

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
QUIET_EXTRA_S = 5
MAX_ATTEMPTS = 5
CATCH_UP_QUEUE = 2  # this many waiting recordings (the next one included) means falling behind
CONTINUE_S = 1.0  # a recording starting this close to the last one's end continues it

Parser = Callable[[Path], RecordingInfo]


class _Classifier(Protocol):
    labels: list[str]
    sample_rate: int
    chunk_seconds: int
    human_label: str

    def predict(self, chunk, sensitivity: float) -> Sequence[tuple[str, float]]: ...


class _Geo(Protocol):
    def allowed(self, lat: float, lon: float, week: int, threshold: float,
                labels: list[LabelRow]) -> set[str] | None: ...


class _Store(Protocol):
    def save(self, detections: list[Detection]) -> int: ...


class _Settings(Protocol):
    def current(self) -> Settings: ...


def _wav_files(incoming: Path) -> list[tuple[Path, float]]:
    """(path, mtime) of every regular .wav file in the folder; empty if the folder is missing."""
    try:
        entries = list(Path(incoming).iterdir())
    except (FileNotFoundError, NotADirectoryError):
        return []
    out = []
    for p in entries:
        if p.suffix.lower() != ".wav":
            continue
        try:
            st = p.stat()
        except OSError:
            continue
        if stat.S_ISREG(st.st_mode):
            out.append((p, st.st_mtime))
    return out


def finished_recordings(incoming: Path, recording_length: float = 15, *, now: Callable[[], float] = time.time,
                        parse: Parser = parse_recording_name) -> list[Path]:
    """Recordings safe to read, oldest first: a later file from the same source exists, or it has been
    unchanged for RECORDING_LENGTH + 5 s. Unparseable .wav names are returned (first) once quiet."""
    quiet_s = recording_length + QUIET_EXTRA_S
    t = now()
    sources: dict[int | None, list[tuple[RecordingInfo, bool]]] = {}
    unparsed: list[Path] = []
    for path, mtime in _wav_files(incoming):
        quiet = t - mtime >= quiet_s
        try:
            info = parse(path)
        except ValueError:
            if quiet:
                unparsed.append(path)
            continue
        sources.setdefault(info.stream, []).append((info, quiet))
    ready: list[RecordingInfo] = []
    for items in sources.values():
        items.sort(key=lambda item: (item[0].start, item[0].path.name))
        ready.extend(info for info, _ in items[:-1])
        last, quiet = items[-1]
        if quiet:
            ready.append(last)
    ready.sort(key=lambda info: (info.start, info.path.name))
    return sorted(unparsed) + [info.path for info in ready]


class Analyzer:
    """Analyses each finished recording in `incoming`, hands detections to the store and removes the file."""

    def __init__(self, settings_source: _Settings, classifier: _Classifier, geo: _Geo | None, store: _Store,
                 incoming: Path, lists_dir: Path, *, model_dir: Path = MODEL_DIR,
                 parse: Parser = parse_recording_name, now: Callable[[], float] = time.time,
                 clock: Callable[[], float] = time.monotonic, poll_s: float = 1.0,
                 max_attempts: int = MAX_ATTEMPTS) -> None:
        self._settings = settings_source
        self._clf = classifier
        self._geo = geo
        self._store = store
        self.incoming = Path(incoming)
        self._lists_dir = Path(lists_dir)
        self._model_dir = Path(model_dir)
        self._parse = parse
        self._now = now
        self._clock = clock
        self._poll = poll_s
        self._max_attempts = max_attempts
        self._names: dict[str, dict[str, str]] = {}
        self._label_rows: list[LabelRow] | None = None
        self._attempts: dict[Path, int] = {}
        self._retry_at: dict[Path, float] = {}
        self._undeletable: set[Path] = set()
        self._seen: set[str] = set()
        self._last_arrival: float | None = None
        self._warned_stuck = False
        self._catching_up = False
        # per stream: the last processed recording's end time and the species still singing at its end
        self._tails: dict[int | None, tuple[datetime, set[str]]] = {}
        self.current: Path | None = None

    def run(self, stop: threading.Event) -> None:
        """Process recordings until `stop` is set; one bad file never ends the loop."""
        log.info("analysing recordings in %s", self.incoming)
        while not stop.is_set():
            try:
                self.poll_once(stop)
            except Exception:
                log.exception("analysis loop error")
            stop.wait(self._poll)

    def poll_once(self, stop: threading.Event | None = None) -> None:
        """Process every ready recording once: new ones oldest first, then due retries. While recordings
        queue, they are analysed at overlap 0 (every second still covered, about half the windows)."""
        settings = self._settings.current()
        length = settings.recording_length
        present = self._watch_arrivals(length)
        ready = finished_recordings(self.incoming, length, now=self._now, parse=self._parse)
        t = self._clock()
        fresh = [p for p in ready if p not in self._attempts and p not in self._undeletable]
        retry = [p for p in ready if p in self._attempts and self._retry_at[p] <= t]
        todo = fresh + retry
        for i, path in enumerate(todo):
            if stop is not None and stop.is_set():
                return
            self._attempt(path, length, self._overlap_for(len(todo) - i, settings.overlap))
        for book in (self._attempts, self._retry_at):
            for p in [p for p in book if p.name not in present]:
                del book[p]
        self._undeletable &= {p for p in self._undeletable if p.name in present}

    def process(self, path: Path, info: RecordingInfo | None = None, overlap: float | None = None) -> int:
        """Analyse one recording, save its detections and delete it; rows saved. `overlap` overrides
        OVERLAP. Raises (keeping the file) when the store fails; bad names and empty files are deleted.
        `current` holds the path while this runs."""
        self.current = Path(path)
        try:
            return self._process(Path(path), info, overlap)
        finally:
            self.current = None

    def _process(self, path: Path, info: RecordingInfo | None, overlap: float | None = None) -> int:
        began = time.monotonic()
        if info is None:
            try:
                info = self._parse(path)
            except ValueError:
                log.warning("%s is not a recording name; deleting it", path.name)
                self._delete(path)
                return 0
        try:
            size = path.stat().st_size
        except FileNotFoundError:
            log.warning("%s disappeared before analysis", path.name)
            return 0
        if size == 0:
            log.warning("%s is empty; deleting it", path.name)
            self._delete(path)
            return 0
        settings = self._settings.current()
        if overlap is not None:
            settings = dataclasses.replace(settings, overlap=overlap)
        clf = self._clf
        audio = read_audio(path, clf.sample_rate)
        chunks = chunk_audio(audio, clf.sample_rate, clf.chunk_seconds, settings.overlap)
        depth = voice_depth(settings.privacy_threshold, len(clf.labels))
        # Each window keeps only its top ranks (voice mask) and the classes at or above CONFIDENCE.
        preds = [keep_needed(clf.predict(chunk, settings.sensitivity), depth, settings.confidence)
                 for _, chunk in chunks]
        kept = mask_voices(preds, clf.human_label, depth)
        duration = len(audio) / clf.sample_rate
        runs = merge_runs(pick_detections(info, kept, settings, self._allowed(settings, info.start.date()),
                                          load_species_lists(self._lists_dir, self._model_dir),
                                          self._names_for(settings.database_lang), duration_s=duration))
        carried = self._carried(info)
        detections = [r.detection for r in runs if not (r.start_s <= TOUCH_S and r.detection.sci in carried)]
        saved = self._store.save(detections)
        if detections and not saved:
            raise StoreError(f"none of the {len(detections)} detections in {path.name} could be saved")
        self._remember_tail(info, duration, runs)
        self._delete(path)
        log.info("%s: %d windows, %d detections, %d continued, %d saved, %d voice windows masked, overlap %g, "
                 "%.1f s", path.name, len(chunks), len(detections), len(runs) - len(detections), saved,
                 sum(w is None for w in kept), settings.overlap, time.monotonic() - began)
        return saved

    def _carried(self, info: RecordingInfo) -> set[str]:
        """Species singing at the end of this stream's last recording, if that one ended where this starts."""
        tail = self._tails.get(info.stream)
        if tail is None or abs((info.start - tail[0]).total_seconds()) > CONTINUE_S:
            return set()
        return tail[1]

    def _remember_tail(self, info: RecordingInfo, duration: float, runs: list[Run]) -> None:
        singing = {r.detection.sci for r in runs if r.end_s >= duration - TOUCH_S}
        self._tails[info.stream] = (info.start + timedelta(seconds=duration), singing)

    def _overlap_for(self, waiting: int, configured: float) -> float | None:
        """0 while `waiting` (the next recording included) shows a queue, else None (use OVERLAP)."""
        behind = waiting >= CATCH_UP_QUEUE and configured > 0
        if behind and not self._catching_up:
            log.info("%d recordings waiting; catching up at overlap 0", waiting)
        elif not behind and self._catching_up:
            log.info("caught up; back to overlap %g", configured)
        self._catching_up = behind
        return 0.0 if behind else None

    def _attempt(self, path: Path, length: float, overlap: float | None = None) -> None:
        try:
            self.process(path, overlap=overlap)
        except Exception as exc:
            n = self._attempts.get(path, 0) + 1
            if isinstance(exc, StoreError):
                log.warning("could not save %s (attempt %d of %d): %s", path.name, n, self._max_attempts, exc)
            else:
                log.exception("could not analyse %s (attempt %d of %d)", path.name, n, self._max_attempts)
            if n >= self._max_attempts:
                log.error("giving up on %s after %d attempts; deleting it", path.name, n)
                self._attempts.pop(path, None)
                self._retry_at.pop(path, None)
                self._delete(path)
            else:
                self._attempts[path] = n
                self._retry_at[path] = self._clock() + length
        else:
            self._attempts.pop(path, None)
            self._retry_at.pop(path, None)

    def _watch_arrivals(self, length: float) -> set[str]:
        """Note new recordings; warn once per stall when none has arrived for RECORDING_LENGTH × 4 + 60 s."""
        names = {p.name for p, _ in _wav_files(self.incoming)}
        t = self._clock()
        if self._last_arrival is None or names - self._seen:
            self._last_arrival = t
            self._warned_stuck = False
        self._seen = names
        idle = t - self._last_arrival
        if idle > length * 4 + 60 and not self._warned_stuck:
            log.warning("no new recording for %.0f s; the recorder may be stuck", idle)
            self._warned_stuck = True
        return names

    def _allowed(self, settings: Settings, day: date) -> set[str] | None:
        if self._geo is None:
            return None
        if self._label_rows is None:
            self._label_rows = load_labels(self._model_dir)
        return self._geo.allowed(settings.latitude, settings.longitude, week48(day), settings.sf_thresh,
                                 self._label_rows)

    def _names_for(self, lang: str) -> dict[str, str]:
        if lang not in self._names:
            self._names[lang] = localized_names(self._model_dir, lang)
        return self._names[lang]

    def _delete(self, path: Path) -> None:
        try:
            path.unlink(missing_ok=True)
        except OSError as exc:
            log.error("could not delete %s: %s; skipping it from now on", path.name, exc)
            self._undeletable.add(path)
