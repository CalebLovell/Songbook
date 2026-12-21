"""Typed, always-current view of the station's songbook.conf."""
from __future__ import annotations

import logging
import math
import os
import threading
from dataclasses import dataclass, field
from pathlib import Path
from types import MappingProxyType
from typing import Any, Callable, Mapping, Optional

log = logging.getLogger("songbook.config")

DEFAULT_CONFIG_PATH = Path("/etc/songbook/songbook.conf")
_ESCAPABLE = {"\\", '"', "$", "`"}


def _default_data_dir() -> Path:
    try:
        return Path("~/songbook-data").expanduser().absolute()
    except RuntimeError:  # no home directory known
        return Path("/var/lib/songbook-data")


def _empty_extra() -> Mapping[str, str]:
    return MappingProxyType({})


@dataclass(frozen=True)
class Settings:
    """Every known config key as a typed, read-only field (lowercase key names)."""

    site_name: str = "Songbook Station"
    latitude: float = 0.0
    longitude: float = 0.0
    location_source: str = "ip"
    location_place: str = ""
    model: str = "BirdNET+_V3.0_Global_12K_FP16_pruned"
    sf_thresh: float = 0.03
    location_filter: bool = True
    rare_species_check: bool = True
    confidence: float = 0.7
    sensitivity: float = 1.25
    overlap: float = 0.0
    privacy_threshold: float = 0.0
    recording_length: int = 15
    extraction_length: float = 6.0
    channels: int = 2
    rec_card: str = "default"
    rtsp_stream: tuple[str, ...] = ()
    database_lang: str = "en"
    full_disk: str = "purge"
    purge_threshold: float = 95.0
    purge_keep_per_species: int = 10
    data_dir: Path = field(default_factory=_default_data_dir)
    automatic_update: bool = True
    update_repo: str = "CalebLovell/Songbook"
    extra: Mapping[str, str] = field(default_factory=_empty_extra)


def default_config_path() -> Path:
    """Config file location: $SONGBOOK_CONF, else /etc/songbook/songbook.conf."""
    env = os.environ.get("SONGBOOK_CONF")
    return Path(env) if env else DEFAULT_CONFIG_PATH


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == '"' and value[-1] == '"':
        inner, out, i = value[1:-1], [], 0
        while i < len(inner):
            if inner[i] == "\\" and i + 1 < len(inner) and inner[i + 1] in _ESCAPABLE:
                out.append(inner[i + 1])
                i += 2
            else:
                out.append(inner[i])
                i += 1
        return "".join(out)
    return value


def parse_pairs(text: str) -> dict[str, str]:
    """Parse KEY=value lines (later duplicates win) into a dict."""
    pairs: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if key:
            pairs[key] = _unquote(value.strip())
    return pairs


class _Bad(ValueError):
    pass


def _number(raw: str, kind: type) -> Any:
    try:
        num = kind(raw)
    except ValueError:
        raise _Bad() from None
    if isinstance(num, float) and not math.isfinite(num):
        raise _Bad()
    return num


def _num(kind: type, low: Optional[float] = None, high: Optional[float] = None) -> Callable[[str, str, Any], Any]:
    def convert(key: str, raw: str, default: Any) -> Any:
        num = _number(raw, kind)
        clamped = num
        if low is not None and clamped < low:
            clamped = kind(low)
        if high is not None and clamped > high:
            clamped = kind(high)
        if clamped != num:
            log.warning("%s=%s is outside %s..%s; using %s", key, raw, low, high, clamped)
        return clamped
    return convert


def _choice(*allowed: str) -> Callable[[str, str, Any], Any]:
    def convert(key: str, raw: str, default: Any) -> Any:
        if raw not in allowed:
            raise _Bad()
        return raw
    return convert


def _text(key: str, raw: str, default: Any) -> str:
    return raw


def _bool(key: str, raw: str, default: Any) -> bool:
    if raw not in ("0", "1"):
        raise _Bad()
    return raw == "1"


def _path(key: str, raw: str, default: Any) -> Path:
    try:
        return Path(raw).expanduser().absolute()
    except RuntimeError:
        raise _Bad() from None


def _urls(key: str, raw: str, default: Any) -> tuple[str, ...]:
    return tuple(u.strip() for u in raw.split(",") if u.strip())


def _extraction(key: str, raw: str, default: Any) -> float:
    if not raw:
        return 6.0
    return _num(float, 3)(key, raw, default)


# key -> (converter, may be empty)
_SPEC: dict[str, tuple[Callable[[str, str, Any], Any], bool]] = {
    "SITE_NAME": (_text, False),
    "LATITUDE": (_num(float, -90, 90), False),
    "LONGITUDE": (_num(float, -180, 180), False),
    "LOCATION_SOURCE": (_choice("ip", "user"), False),
    "LOCATION_PLACE": (_text, True),
    "MODEL": (_text, False),
    "SF_THRESH": (_num(float, 0, 1), False),
    "LOCATION_FILTER": (_bool, False),
    "RARE_SPECIES_CHECK": (_bool, False),
    "CONFIDENCE": (_num(float, 0.01, 0.99), False),
    "SENSITIVITY": (_num(float, 0.5, 1.5), False),
    "OVERLAP": (_num(float, 0, 1.5), False),
    "PRIVACY_THRESHOLD": (_num(float, 0, 3), False),
    "RECORDING_LENGTH": (_num(int, 1), False),
    "EXTRACTION_LENGTH": (_extraction, True),
    "CHANNELS": (_num(int, 1, 2), False),
    "REC_CARD": (_text, False),
    "RTSP_STREAM": (_urls, True),
    "DATABASE_LANG": (_text, False),
    "FULL_DISK": (_choice("purge", "keep"), False),
    "PURGE_THRESHOLD": (_num(float, 0, 100), False),
    "PURGE_KEEP_PER_SPECIES": (_num(int, 0), False),
    "DATA_DIR": (_path, False),
    "AUTOMATIC_UPDATE": (_bool, False),
    "UPDATE_REPO": (_text, False),
}


def settings_from_text(text: str) -> Settings:
    """Build Settings from config text; bad or missing values fall back to defaults."""
    pairs = parse_pairs(text)
    defaults = Settings()
    values: dict[str, Any] = {}
    for key, (convert, may_be_empty) in _SPEC.items():
        name = key.lower()
        default = getattr(defaults, name)
        raw = pairs.get(key)
        if raw is None or (raw == "" and not may_be_empty):
            if raw == "":
                log.warning("%s is empty; using default %r", key, default)
            continue
        try:
            values[name] = convert(key, raw, default)
        except _Bad:
            log.warning("%s=%r is not valid; using default %r", key, raw, default)
    extra = {k: v for k, v in pairs.items() if k not in _SPEC}
    return Settings(**values, extra=MappingProxyType(extra))


def load_settings(path: Path) -> Settings:
    """Read the config file at path; a missing file gives defaults and one warning."""
    try:
        text = Path(path).read_text(encoding="utf-8", errors="replace")
    except FileNotFoundError:
        log.warning("config file %s not found; using defaults", path)
        return Settings()
    return settings_from_text(text)


class SettingsSource:
    """Hands out the current settings, re-reading the file when it changes."""

    def __init__(self, path: Path) -> None:
        self._path = Path(path)
        self._lock = threading.Lock()
        self._settings: Optional[Settings] = None
        self._signature: Optional[tuple[int, ...]] = None

    def current(self) -> Settings:
        """Return the latest settings; keep the previous ones if a re-read fails."""
        with self._lock:
            try:
                st = self._path.stat()
            except OSError:
                self._signature = None  # whatever appears next must be re-read
                if self._settings is None:
                    self._settings = load_settings(self._path)
                return self._settings
            signature = (st.st_mtime_ns, st.st_size, st.st_ino, st.st_ctime_ns)
            if self._settings is not None and signature == self._signature:
                return self._settings
            try:
                text = self._path.read_text(encoding="utf-8", errors="replace")
            except (OSError, RuntimeError) as exc:
                log.warning("could not read %s (%s); keeping previous settings", self._path, exc)
                if self._settings is None:
                    return Settings()  # not cached: the next call retries
                return self._settings
            if st.st_size == 0 and self._settings is not None:
                self._signature = None  # forget it so the next real file is re-read
                return self._settings  # likely caught mid-write: retry next call
            self._settings = settings_from_text(text)
            self._signature = signature
            return self._settings
