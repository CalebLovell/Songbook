"""Analysis steps for one recording: read, chunk, mask voices, pick detections."""
from __future__ import annotations

import functools
import json
import logging
import math
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Sequence

import numpy as np
import soundfile as sf
import soxr

from songbook.config import Settings
from songbook.geo import week48

log = logging.getLogger("songbook.analyzer")

Prediction = list[tuple[str, float]]

GROUPS_JSON = "species_groups.json"
GROUPS_FILE = "species_groups.txt"

_NAME = re.compile(r"^(\d{4}-\d{2}-\d{2})-songbook-(?:RTSP_(\d+)-)?(\d{2}:\d{2}:\d{2})\.wav$")
_MIN_VOICE_DEPTH = 10
TOUCH_S = 0.1  # windows this close (or overlapping) belong to one run


@dataclass(frozen=True)
class RecordingInfo:
    """A recording file, its start time (local) and stream number (None for the microphone)."""

    path: Path
    start: datetime
    stream: int | None


@dataclass(frozen=True)
class Detection:
    """One species detected in one 3 s window of a recording."""

    date: str
    time: str
    sci: str
    common: str
    confidence: float
    lat: float
    lon: float
    cutoff: float
    week: int
    sensitivity: float
    overlap: float
    start_s: float
    end_s: float
    recording: RecordingInfo


@dataclass(frozen=True)
class Run:
    """One species' touching or overlapping windows: the best window's detection and the run's extent."""

    detection: Detection
    start_s: float
    end_s: float


@dataclass(frozen=True)
class SpeciesLists:
    """Include, exclude and whitelist entries (`Sci_Common` or bare `Sci`), and `off`: the scientific
    names in species groups that are switched off."""

    include: set[str]
    exclude: set[str]
    whitelist: set[str]
    off: set[str] = field(default_factory=set)


@dataclass(frozen=True)
class SpeciesGroup:
    """A one-click group of non-bird classes (model/species_groups.json)."""

    key: str
    default: bool
    species: frozenset[str]


def parse_recording_name(path: Path) -> RecordingInfo:
    """Start time and stream number from a recording's file name; ValueError when it doesn't parse."""
    m = _NAME.match(Path(path).name)
    if not m:
        raise ValueError(f"not a recording file name: {Path(path).name}")
    day, stream, clock = m.groups()
    start = datetime.strptime(f"{day} {clock}", "%Y-%m-%d %H:%M:%S")
    return RecordingInfo(Path(path), start, int(stream) if stream else None)


def read_audio(path: Path, rate: int) -> np.ndarray:
    """Read a WAV, mix to mono and resample to `rate`; float32."""
    data, file_rate = sf.read(str(path), dtype="float32", always_2d=True)
    mono = data.mean(axis=1) if data.shape[1] > 1 else data[:, 0]
    if file_rate != rate and mono.size:
        mono = soxr.resample(mono, file_rate, rate, quality="VHQ")
    return np.ascontiguousarray(mono, dtype=np.float32)


def chunk_audio(signal: np.ndarray, rate: int, seconds: float, overlap: float,
                min_seconds: float = 1.5) -> list[tuple[float, np.ndarray]]:
    """(start second, window) pairs; a short last window is zero-padded and kept if >= min_seconds long."""
    size = int(round(seconds * rate))
    step = seconds - overlap
    if step <= 0:
        raise ValueError("overlap must be smaller than the window length")
    min_samples = int(round(min_seconds * rate))
    out: list[tuple[float, np.ndarray]] = []
    i = 0
    while True:
        begin = int(round(i * step * rate))
        remaining = len(signal) - begin
        if remaining < min_samples:
            break
        chunk = signal[begin:begin + size]
        if len(chunk) < size:
            chunk = np.pad(chunk, (0, size - len(chunk)))
        out.append((begin / rate, chunk))
        i += 1
    return out


def voice_depth(privacy_threshold: float, n_classes: int) -> int:
    """How many top ranks count as 'voice': the PRIVACY_THRESHOLD share of classes, never below 10."""
    return max(_MIN_VOICE_DEPTH, math.ceil(n_classes * privacy_threshold / 100.0))


def keep_needed(pred: Sequence[tuple[str, float]], top_n: int, confidence: float) -> Prediction:
    """The part of a ranked window the analysis uses: the top `top_n` ranks (the voice mask's depth),
    or more if more classes score at or above `confidence`."""
    n = 0
    while n < len(pred) and pred[n][1] >= confidence:
        n += 1
    return list(pred[:max(n, top_n)])


def mask_voices(preds: list[Prediction], human_label: str, top_n: int) -> list[Prediction | None]:
    """Replace voice windows and their neighbours with None; `preds` are highest score first."""
    voice = [any(name == human_label for name, _ in p[:top_n]) for p in preds]
    out: list[Prediction | None] = []
    for i, p in enumerate(preds):
        near = voice[i] or (i > 0 and voice[i - 1]) or (i + 1 < len(voice) and voice[i + 1])
        out.append(None if near else p)
    return out


def _read_list(path: Path) -> set[str] | None:
    """Non-blank stripped lines; None when the file is missing."""
    try:
        text = path.read_text(encoding="utf-8")
    except (FileNotFoundError, NotADirectoryError):
        return None
    return {line.strip() for line in text.splitlines() if line.strip()}


@functools.lru_cache(maxsize=4)
def _parse_groups(path: Path, mtime_ns: int) -> tuple[SpeciesGroup, ...]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return tuple(SpeciesGroup(str(g["key"]), bool(g["default"]), frozenset(g["species"])) for g in data["groups"])


_warned_groups: set[Path] = set()


def load_species_groups(model_dir: Path) -> tuple[SpeciesGroup, ...] | None:
    """The species groups, re-read when the file changes; None (warned once) when missing or unreadable."""
    path = Path(model_dir) / GROUPS_JSON
    try:
        return _parse_groups(path, path.stat().st_mtime_ns)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        if path not in _warned_groups:
            _warned_groups.add(path)
            log.warning("cannot read %s (%s); not filtering by species group", path, exc)
        return None


def _groups_off(lists_dir: Path, model_dir: Path | None) -> set[str]:
    """Scientific names in disabled groups. A missing species_groups.txt means each group's default."""
    groups = load_species_groups(model_dir) if model_dir is not None else None
    if not groups:
        return set()
    enabled = _read_list(lists_dir / GROUPS_FILE)
    return {sci for g in groups if not (g.default if enabled is None else g.key in enabled) for sci in g.species}


def load_species_lists(lists_dir: Path, model_dir: Path | None = None) -> SpeciesLists:
    """Read the include, exclude and whitelist files (a missing file is an empty list) and, given the
    model folder, species_groups.txt."""
    d = Path(lists_dir)
    return SpeciesLists(_read_list(d / "include_species_list.txt") or set(),
                        _read_list(d / "exclude_species_list.txt") or set(),
                        _read_list(d / "whitelist_species_list.txt") or set(), _groups_off(d, model_dir))


def pick_detections(recording: RecordingInfo, preds: list[Prediction | None], settings: Settings,
                    allowed: set[str] | None, lists: SpeciesLists, names: dict[str, str],
                    duration_s: float = 0.0) -> list[Detection]:
    """Detections from the kept windows; `duration_s` (0 = unknown) caps each window's end."""
    step = 3.0 - settings.overlap
    out: list[Detection] = []
    for i, window in enumerate(preds):
        if window is None:
            continue
        start_s = round(i * step, 6)
        end_s = start_s + 3.0
        if duration_s > 0:
            end_s = min(end_s, duration_s)
        when = recording.start + timedelta(seconds=math.floor(start_s))
        week = week48(when.date())
        for sci, score in window:
            if score < settings.confidence:
                continue
            if sci == "Homo sapiens":
                continue
            common = names.get(sci, sci)
            keys = {sci, f"{sci}_{common}"}
            if lists.include and not keys & lists.include:
                continue
            if keys & lists.exclude:
                continue
            if sci in lists.off and not keys & (lists.include | lists.whitelist):
                continue
            if allowed is not None and sci not in allowed and not keys & lists.whitelist:
                continue
            out.append(Detection(
                date=when.strftime("%Y-%m-%d"), time=when.strftime("%H:%M:%S"), sci=sci, common=common,
                confidence=round(score, 4), lat=settings.latitude, lon=settings.longitude,
                cutoff=settings.confidence, week=week, sensitivity=settings.sensitivity,
                overlap=settings.overlap, start_s=start_s, end_s=end_s, recording=recording))
    return out


def merge_runs(detections: list[Detection]) -> list[Run]:
    """One Run per species per bout: windows of the same species that touch or overlap merge, keeping the
    highest-scoring window (the first on a tie). Ordered by run start."""
    out: list[Run] = []
    open_runs: dict[str, Run] = {}
    for d in sorted(detections, key=lambda d: d.start_s):
        run = open_runs.get(d.sci)
        if run is not None and d.start_s <= run.end_s + TOUCH_S:
            best = d if d.confidence > run.detection.confidence else run.detection
            open_runs[d.sci] = Run(best, run.start_s, max(run.end_s, d.end_s))
        else:
            if run is not None:
                out.append(run)
            open_runs[d.sci] = Run(d, d.start_s, d.end_s)
    out.extend(open_runs.values())
    return sorted(out, key=lambda r: r.start_s)
