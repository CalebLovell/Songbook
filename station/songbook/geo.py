"""BirdNET+ geomodel: which classes are plausible at a location and week."""
from __future__ import annotations

import logging
import threading
from datetime import date
from pathlib import Path

import numpy as np
from ai_edge_litert.interpreter import Interpreter

from songbook.labels import LabelRow

log = logging.getLogger("songbook.geo")

GEO_MODEL_FILE = "BirdNET+_Geomodel_V3.0.5_Global_14K_FP16.tflite"
GEO_LABELS_FILE = "BirdNET+_Geomodel_V3.0.5_Global_14K_Labels.txt"
NON_ANIMAL_GROUPS = frozenset({"Anthropogenic", "Geophony", "Music"})
_CACHE_SIZE = 8


def week48(d: date) -> int:
    """BirdNET's 48-week year: four weeks per month, the fourth running to the month's end."""
    return (d.month - 1) * 4 + min((d.day - 1) // 7 + 1, 4)


class GeoFilter:
    """Loaded geomodel; answers which classifier classes are allowed at a place and week."""

    def __init__(self, model_dir: Path) -> None:
        model_dir = Path(model_dir)
        with open(model_dir / GEO_LABELS_FILE, encoding="utf-8") as f:
            ids = [line.split("\t", 1)[0].strip() for line in f if line.strip()]
        self._index = {bid: i for i, bid in enumerate(ids)}
        self._interp = Interpreter(model_path=str(model_dir / GEO_MODEL_FILE), num_threads=1)
        self._interp.allocate_tensors()
        self._input = self._interp.get_input_details()[0]["index"]
        self._output = self._interp.get_output_details()[0]["index"]
        self._lock = threading.Lock()
        self._cache: dict[tuple[float, float, int, float], tuple[list[LabelRow], frozenset[str]]] = {}
        self._warned_unknown = False

    def _occurrence(self, lat: float, lon: float, week: int) -> np.ndarray:
        with self._lock:
            self._interp.set_tensor(self._input, np.array([[lat, lon, week]], dtype=np.float32))
            self._interp.invoke()
            return self._interp.get_tensor(self._output)[0].copy()

    def allowed(self, lat: float, lon: float, week: int, threshold: float,
                labels: list[LabelRow]) -> set[str] | None:
        """Scientific names allowed here this week; None (no filter) when the location is unknown."""
        if lat == 0 and lon == 0:
            if not self._warned_unknown:
                log.warning("Station location is unknown (0, 0); not filtering species by location")
                self._warned_unknown = True
            return None
        if not 1 <= week <= 48:
            raise ValueError(f"week must be 1-48, got {week}")
        key = (float(lat), float(lon), int(week), float(threshold))
        cached = self._cache.get(key)
        if cached is not None and cached[0] is labels:
            return set(cached[1])
        occurrence = self._occurrence(lat, lon, week)
        result = set()
        for row in labels:
            i = self._index.get(row.birdnet_id)
            if i is None:
                if row.group in NON_ANIMAL_GROUPS:
                    result.add(row.sci)
            elif occurrence[i] >= threshold:
                result.add(row.sci)
        if len(self._cache) >= _CACHE_SIZE:
            self._cache.pop(next(iter(self._cache)))
        self._cache[key] = (labels, frozenset(result))
        return result
