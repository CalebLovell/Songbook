"""Keeps audio flowing into the incoming folder as fixed-length WAV files (arecord or ffmpeg children)."""
from __future__ import annotations

import collections
import logging
import re
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Callable

from songbook.config import Settings, SettingsSource

log = logging.getLogger("songbook.recorder")

SAMPLE_RATE = 48000
FIRST_DELAY_S = 2.0
MAX_DELAY_S = 60.0
RESET_AFTER_S = 60.0
STOP_GRACE_S = 5.0
STALL_TIMEOUT_US = 10_000_000
_STDERR_LINES = 20

_URL_USERINFO = re.compile(r"(?i)\b([a-z][a-z0-9+.-]*://)[^/\s@]+@")

CommandFactory = Callable[[Settings, Path], "list[list[str]]"]

ASOUND = Path("/proc/asound")
ALSA_CONFIGS = (Path("/etc/asound.conf"), Path.home() / ".asoundrc")


def _can_record(card: Path) -> bool:
    return any(card.glob("pcm*c"))


def capture_device(rec_card: str, asound: Path = ASOUND, alsa_configs: tuple[Path, ...] = ALSA_CONFIGS) -> str:
    """The device arecord should open for REC_CARD. ALSA's "default" is the first sound card, which
    on a Pi is the headphone jack and can't record, so "default" becomes the first card that can,
    unless an ALSA config file says what default means."""
    if rec_card != "default" or any(c.exists() for c in alsa_configs):
        return rec_card
    cards = sorted(asound.glob("card[0-9]*"), key=lambda p: int(p.name[4:]))
    if not cards or _can_record(cards[0]):
        return rec_card
    for card in cards:
        if _can_record(card):
            try:
                return f"default:CARD={(card / 'id').read_text().strip()}"
            except OSError:
                return f"default:CARD={card.name[4:]}"
    return rec_card


def recording_commands(settings: Settings, incoming: Path, asound: Path = ASOUND,
                       alsa_configs: tuple[Path, ...] = ALSA_CONFIGS) -> list[list[str]]:
    """One arecord command for the microphone, or one ffmpeg command per stream URL."""
    incoming = Path(incoming)
    length = str(settings.recording_length)
    channels = str(settings.channels)
    if not settings.rtsp_stream:
        device = capture_device(settings.rec_card, asound, alsa_configs)
        return [["arecord", "-q", "-D", device, "-f", "S16_LE", "-c", channels, "-r", str(SAMPLE_RATE),
                 "-t", "wav", "--max-file-time", length, "--use-strftime",
                 str(incoming / "%Y-%m-%d-songbook-%H:%M:%S.wav")]]
    cmds = []
    for n, url in enumerate(settings.rtsp_stream, start=1):
        if url.lower().startswith("rtsp"):
            source = ["-rtsp_transport", "tcp", "-timeout", str(STALL_TIMEOUT_US)]
        else:
            source = ["-rw_timeout", str(STALL_TIMEOUT_US)]
        cmds.append(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", *source, "-i", url,
                     "-vn", "-ac", channels, "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le",
                     "-f", "segment", "-segment_time", length, "-segment_format", "wav",
                     "-strftime", "1", "-reset_timestamps", "1",
                     str(incoming / f"%Y-%m-%d-songbook-RTSP_{n}-%H:%M:%S.wav")])
    return cmds


def redact(text: str) -> str:
    """TEXT with the `user:pass@` of every URL replaced by `***@`, for logging."""
    return _URL_USERINFO.sub(r"\1***@", text)


def _recording_key(s: Settings) -> tuple[Any, ...]:
    """What recording depends on: the settings, and the microphone "default" resolves to, so one
    plugged in after the station started is picked up."""
    device = None if s.rtsp_stream else capture_device(s.rec_card)
    return (s.rtsp_stream, s.rec_card, device, s.channels, s.recording_length)


def _wait(event: threading.Event, seconds: float) -> None:
    event.wait(seconds)


class _Child:
    """One supervised child process: restarted with growing delay whenever it exits."""

    def __init__(self, cmd: list[str], popen: Callable[..., subprocess.Popen], clock: Callable[[], float],
                 sleep: Callable[[threading.Event, float], None], grace_s: float) -> None:
        self._cmd = cmd
        self._popen = popen
        self._clock = clock
        self._sleep = sleep
        self._grace = grace_s
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._thread = threading.Thread(target=self._loop, name=f"recorder-{cmd[0]}", daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        delay = 0.0
        while not self._stop.is_set():
            started = self._clock()
            code, tail = self._run_once()
            ran = self._clock() - started
            if self._stop.is_set():
                break
            delay = FIRST_DELAY_S if delay == 0 or ran >= RESET_AFTER_S else min(delay * 2, MAX_DELAY_S)
            log.warning("%s exited with code %s after %.0f s; restarting in %.0f s. Last output: %s",
                        self._cmd[0], code, ran, delay, redact(tail) or "(none)")
            self._sleep(self._stop, delay)

    def _run_once(self) -> tuple[int | None, str]:
        lines: collections.deque[str] = collections.deque(maxlen=_STDERR_LINES)
        with self._lock:
            if self._stop.is_set():
                return None, ""
            try:
                proc = self._popen(self._cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.PIPE)
            except OSError as exc:
                return None, redact(str(exc))
            self._proc = proc
        reader = threading.Thread(target=self._drain, args=(proc, lines), daemon=True)
        reader.start()
        code = proc.wait()
        reader.join(1)
        with self._lock:
            self._proc = None
        return code, " | ".join(lines)

    @staticmethod
    def _drain(proc: subprocess.Popen, lines: collections.deque[str]) -> None:
        if proc.stderr is None:
            return
        with proc.stderr:
            for raw in proc.stderr:
                text = raw.decode("utf-8", "replace").strip()
                if text:
                    lines.append(text)

    def stop(self) -> None:
        """Terminate the child (kill after the grace period) and stop restarting it."""
        self._stop.set()
        with self._lock:
            proc = self._proc
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(self._grace)
            except subprocess.TimeoutExpired:
                log.warning("%s did not stop within %.0f s; killing it", self._cmd[0], self._grace)
                proc.kill()
                proc.wait()
        self._thread.join(self._grace + 5)


class Recorder:
    """Runs and supervises the recording children for the current settings."""

    def __init__(self, settings_source: SettingsSource, incoming: Path,
                 command_factory: CommandFactory = recording_commands,
                 popen: Callable[..., subprocess.Popen] = subprocess.Popen,
                 clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[threading.Event, float], None] = _wait,
                 poll_s: float = 1.0, grace_s: float = STOP_GRACE_S) -> None:
        self._settings = settings_source
        self._incoming = Path(incoming)
        self._factory = command_factory
        self._popen = popen
        self._clock = clock
        self._sleep = sleep
        self._poll = poll_s
        self._grace = grace_s
        self._lock = threading.Lock()
        self._paused = False
        self._children: list[_Child] = []
        self._key: tuple[Any, ...] | None = None

    def run(self, stop: threading.Event) -> None:
        """Record until `stop` is set, restarting children on failure or when recording settings change."""
        delay = 0.0
        try:
            while not stop.is_set():
                try:
                    self._step()
                except Exception as exc:
                    delay = FIRST_DELAY_S if delay == 0 else min(delay * 2, MAX_DELAY_S)
                    if delay == FIRST_DELAY_S:
                        log.exception("could not start recording: %s; retrying in %.0f s", redact(str(exc)), delay)
                    else:
                        log.warning("could not start recording again: %s; retrying in %.0f s", redact(str(exc)), delay)
                    self._sleep(stop, delay)
                    continue
                delay = 0.0
                stop.wait(self._poll)
        finally:
            with self._lock:
                self._stop_children()

    def pause(self) -> None:
        """Stop the children and keep them stopped until resume()."""
        with self._lock:
            self._paused = True
            self._stop_children()
        log.info("recording paused")

    def resume(self) -> None:
        """Let recording start again (on the next poll)."""
        with self._lock:
            self._paused = False
        log.info("recording resumed")

    def _step(self) -> None:
        settings = self._settings.current()
        key = _recording_key(settings)
        with self._lock:
            if self._paused:
                return
            if self._children and key != self._key:
                log.info("recording settings or microphone changed; restarting recording")
                self._stop_children()
            if not self._children:
                self._key = key
                self._incoming.mkdir(parents=True, exist_ok=True)
                for cmd in self._factory(settings, self._incoming):
                    log.info("starting %s", redact(" ".join(cmd)))
                    self._children.append(_Child(cmd, self._popen, self._clock, self._sleep, self._grace))

    def _stop_children(self) -> None:
        children, self._children = self._children, []
        for child in children:
            child.stop()
