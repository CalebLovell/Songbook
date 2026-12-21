"""BirdNET+ geomodel: which classes are plausible at a location and week."""
from __future__ import annotations

import gc
import json
import logging
import os
import threading
from datetime import date
from pathlib import Path

import numpy as np
from ai_edge_litert.interpreter import Interpreter, OpResolverType

from songbook.labels import LabelRow

log = logging.getLogger("songbook.geo")

GEO_MODEL_FILE = "BirdNET+_Geomodel_V3.0.5_Global_14K_FP16.tflite"
GEO_LABELS_FILE = "BirdNET+_Geomodel_V3.0.5_Global_14K_Labels.txt"
CACHE_FILE = "location_weeks.json"
NON_ANIMAL_GROUPS = frozenset({"Anthropogenic", "Geophony", "Music"})
WEEKS = 48
# Below this occurrence a species is unlikely here that week, and a detection needs RARE_CONFIDENCE.
RARE_BELOW = 0.3
_CACHE_SIZE = 8


def week48(d: date) -> int:
    """BirdNET's 48-week year: four weeks per month, the fourth running to the month's end."""
    return (d.month - 1) * 4 + min((d.day - 1) // 7 + 1, 4)


def _compute_weeks(model_path: Path, ids: list[str], lat: float, lon: float,
                   threshold: float) -> tuple[list[frozenset[str]], list[frozenset[str]]]:
    """For weeks 1-48: geomodel ids at or above `threshold`, and those at or above RARE_BELOW too (likely).
    The model is loaded here and freed on return."""
    # Without the default XNNPACK delegate: less memory, identical scores.
    interp = Interpreter(model_path=str(model_path), num_threads=1,
                         experimental_op_resolver_type=OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES)
    interp.allocate_tensors()
    inp = interp.get_input_details()[0]["index"]
    out = interp.get_output_details()[0]["index"]
    weeks, likely = [], []
    for week in range(1, WEEKS + 1):
        interp.set_tensor(inp, np.array([[lat, lon, week]], dtype=np.float32))
        interp.invoke()
        occurrence = interp.get_tensor(out)[0]
        weeks.append(frozenset(ids[i] for i in np.flatnonzero(occurrence >= threshold)))
        likely.append(frozenset(ids[i] for i in np.flatnonzero(occurrence >= max(threshold, RARE_BELOW))))
    del interp, occurrence
    gc.collect()
    return weeks, likely


class GeoFilter:
    """Answers which classifier classes are allowed at a place and week. For each new (lat, lon, threshold)
    the geomodel is loaded once to work out all 48 weeks, then freed; with `cache_file` those weeks are saved
    there and reused after a restart without loading the model."""

    def __init__(self, model_dir: Path, cache_file: Path | None = None) -> None:
        self._model_dir = Path(model_dir)
        self._cache_file = Path(cache_file) if cache_file is not None else None
        self._lock = threading.Lock()
        self._place: tuple[float, float, float] | None = None
        self._known: frozenset[str] = frozenset()  # every id the geomodel has
        self._weeks: list[frozenset[str]] = []  # ids allowed at self._place, week 1 first
        self._likely: list[frozenset[str]] = []  # ids at or above RARE_BELOW there, week 1 first
        self._cache: dict[int, tuple[list[LabelRow], frozenset[str], frozenset[str]]] = {}
        self._warned_unknown = False

    def prepare(self, lat: float, lon: float, threshold: float) -> None:
        """Work out (or load) the weeks for this place now; nothing for an unknown location."""
        if not (lat == 0 and lon == 0):
            with self._lock:
                self._use(float(lat), float(lon), float(threshold))

    def allowed(self, lat: float, lon: float, week: int, threshold: float,
                labels: list[LabelRow]) -> set[str] | None:
        """Scientific names allowed here this week; None (no filter) when the location is unknown."""
        found = self._lookup(lat, lon, week, threshold, labels)
        return None if found is None else set(found[0])

    def unlikely(self, lat: float, lon: float, week: int, threshold: float,
                 labels: list[LabelRow]) -> set[str]:
        """Allowed scientific names the geomodel scores below RARE_BELOW here this week: a detection of one
        needs RARE_CONFIDENCE. Empty when the location is unknown; sounds the geomodel lacks are never unlikely."""
        found = self._lookup(lat, lon, week, threshold, labels)
        return set() if found is None else set(found[1])

    def _lookup(self, lat: float, lon: float, week: int, threshold: float,
                labels: list[LabelRow]) -> tuple[frozenset[str], frozenset[str]] | None:
        if lat == 0 and lon == 0:
            if not self._warned_unknown:
                log.warning("Station location is unknown (0, 0); not filtering species by location")
                self._warned_unknown = True
            return None
        if not 1 <= week <= WEEKS:
            raise ValueError(f"week must be 1-48, got {week}")
        with self._lock:
            self._use(float(lat), float(lon), float(threshold))
            cached = self._cache.get(int(week))
            if cached is not None and cached[0] is labels:
                return cached[1], cached[2]
            ids, likely = self._weeks[week - 1], self._likely[week - 1]
            result, rare = set(), set()
            for row in labels:
                if row.birdnet_id not in self._known:
                    if row.group in NON_ANIMAL_GROUPS:
                        result.add(row.sci)
                elif row.birdnet_id in ids:
                    result.add(row.sci)
                    if row.birdnet_id not in likely:
                        rare.add(row.sci)
            if len(self._cache) >= _CACHE_SIZE:
                self._cache.pop(next(iter(self._cache)))
            entry = (labels, frozenset(result), frozenset(rare))
            self._cache[int(week)] = entry
            return entry[1], entry[2]

    def _use(self, lat: float, lon: float, threshold: float) -> None:
        """Make self._weeks hold the weeks for this place: from the cache file, else from the geomodel."""
        if self._place == (lat, lon, threshold):
            return
        with open(self._model_dir / GEO_LABELS_FILE, encoding="utf-8") as f:
            ids = [line.split("\t", 1)[0].strip() for line in f if line.strip()]
        key = {"lat": lat, "lon": lon, "threshold": threshold, "rare_below": RARE_BELOW,
               "model": self._signature()}
        found = self._read_cache(key)
        if found is None:
            log.info("working out the species for %s, %s at threshold %s for all 48 weeks", lat, lon, threshold)
            found = _compute_weeks(self._model_dir / GEO_MODEL_FILE, ids, lat, lon, threshold)
            self._write_cache(key, *found)
        self._known = frozenset(ids)
        self._weeks, self._likely = found
        self._cache.clear()
        self._place = (lat, lon, threshold)

    def _signature(self) -> list[list[int]]:
        """[size, mtime_ns] of the geomodel and its labels: a new model file invalidates the saved weeks."""
        sig = []
        for name in (GEO_MODEL_FILE, GEO_LABELS_FILE):
            st = (self._model_dir / name).stat()
            sig.append([st.st_size, st.st_mtime_ns])
        return sig

    def _read_cache(self, key: dict) -> tuple[list[frozenset[str]], list[frozenset[str]]] | None:
        if self._cache_file is None:
            return None
        try:
            data = json.loads(self._cache_file.read_text(encoding="utf-8"))
            if data["key"] != key:
                return None
            weeks = [frozenset(str(i) for i in week) for week in data["weeks"]]
            likely = [frozenset(str(i) for i in week) for week in data["likely"]]
        except FileNotFoundError:
            return None
        except (OSError, ValueError, KeyError, TypeError) as exc:
            log.warning("ignoring %s (%s); working the weeks out again", self._cache_file, exc)
            return None
        return (weeks, likely) if len(weeks) == WEEKS and len(likely) == WEEKS else None

    def _write_cache(self, key: dict, weeks: list[frozenset[str]], likely: list[frozenset[str]]) -> None:
        if self._cache_file is None:
            return
        tmp = self._cache_file.with_name(self._cache_file.name + ".tmp")
        try:
            tmp.write_text(json.dumps({"key": key, "weeks": [sorted(w) for w in weeks],
                                       "likely": [sorted(w) for w in likely]}), encoding="utf-8")
            os.replace(tmp, self._cache_file)
        except OSError as exc:
            log.warning("could not save %s: %s", self._cache_file, exc)
