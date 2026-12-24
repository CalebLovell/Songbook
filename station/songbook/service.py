"""The one Songbook process: recorder, analyzer and housekeeping on threads, restarted when they fail."""
from __future__ import annotations

import collections
import logging
import os
import signal
import socket
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable, Mapping, Optional, Protocol, Sequence

log = logging.getLogger("songbook.service")

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
RESTART_DELAY_S = 10.0
FAILURE_WINDOW_S = 600.0
MAX_FAILURES = 5
STOP_TIMEOUT_S = 15.0


class Worker(Protocol):
    def run(self, stop: threading.Event) -> None: ...


class LogFormatter(logging.Formatter):
    """`LEVEL component: message`, the component being the logger name without `songbook.`."""

    def format(self, record: logging.LogRecord) -> str:
        name = record.name
        component = name[len("songbook."):] if name.startswith("songbook.") else name
        text = f"{record.levelname} {component}: {record.getMessage()}"
        if record.exc_info:
            text += "\n" + self.formatException(record.exc_info)
        return text


def setup_logging(level: int = logging.INFO) -> None:
    """Log one line per event to stdout (journald captures it)."""
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(LogFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)


def notify_ready(env: Mapping[str, str] = os.environ) -> bool:
    """Tell systemd (Type=notify) the station is up: READY=1 to $NOTIFY_SOCKET. False, quietly, without one."""
    address = env.get("NOTIFY_SOCKET", "")
    if not address or not hasattr(socket, "AF_UNIX"):
        return False
    if address.startswith("@"):
        address = "\0" + address[1:]  # abstract namespace
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sock:
            sock.connect(address)
            sock.sendall(b"READY=1")
    except OSError as exc:
        log.warning("could not notify systemd at %s: %s", env.get("NOTIFY_SOCKET"), exc)
        return False
    return True


def supervise(workers: Mapping[str, Worker], stop: threading.Event, *, restart_delay_s: float = RESTART_DELAY_S,
              failure_window_s: float = FAILURE_WINDOW_S, max_failures: int = MAX_FAILURES,
              clock: Callable[[], float] = time.monotonic, stop_timeout_s: float = STOP_TIMEOUT_S,
              on_started: Optional[Callable[[], Any]] = None, signals: Sequence[int] = ()) -> int:
    """Run each worker on its own thread until `stop` is set or a signal number turns up in `signals`,
    restarting one that raises (or returns early) after a delay; `on_started` is called once every thread
    is running. Returns 1 when a worker fails `max_failures` times within the window, else 0."""
    fatal = threading.Event()

    def keep_running(name: str, worker: Worker) -> None:
        failures: collections.deque[float] = collections.deque()
        while not stop.is_set():
            try:
                worker.run(stop)
            except Exception:
                log.exception("%s failed", name)
            else:
                if stop.is_set():
                    return
                log.error("%s stopped on its own", name)
            t = clock()
            failures.append(t)
            while failures and t - failures[0] >= failure_window_s:
                failures.popleft()
            if len(failures) >= max_failures:
                log.critical("%s failed %d times within %.0f s; exiting", name, len(failures), failure_window_s)
                fatal.set()
                stop.set()
                return
            log.info("restarting %s in %.0f s", name, restart_delay_s)
            stop.wait(restart_delay_s)

    threads = [threading.Thread(target=keep_running, args=(name, w), name=name, daemon=True)
               for name, w in workers.items()]
    for t in threads:
        t.start()
    if on_started is not None:
        on_started()
    while not stop.wait(0.2):
        if signals:
            log.info("received %s; stopping", signal.Signals(signals[0]).name)
            stop.set()
    deadline = time.monotonic() + stop_timeout_s
    for t in threads:
        t.join(max(0.0, deadline - time.monotonic()))
        if t.is_alive():
            log.warning("%s did not stop within %.0f s", t.name, stop_timeout_s)
    return 1 if fatal.is_set() else 0


def build_workers(model_dir: Path = MODEL_DIR) -> dict[str, Worker]:
    """Prepare folders, database and labels, load the models and create the three workers."""
    from songbook.config import SettingsSource, default_config_path
    from songbook.geo import CACHE_FILE, GeoFilter
    from songbook.housekeeping import Housekeeper
    from songbook.labels import labels_need_writing, write_labels
    from songbook.model import Classifier
    from songbook.pipeline import Analyzer
    from songbook.recorder import Recorder
    from songbook.store import Store, ensure_schema

    config_path = default_config_path()
    source = SettingsSource(config_path)
    settings = source.current()
    data = settings.data_dir
    log.info("config %s, data in %s", config_path, data)
    for folder in (data / "incoming", data / "clips" / "By_Date", data / "lists"):
        folder.mkdir(parents=True, exist_ok=True)
    db = data / "songbook.db"
    ensure_schema(db)
    if labels_need_writing(model_dir, settings.database_lang):
        log.info("writing %s", write_labels(model_dir, settings.database_lang))
    # Location lists first, so the geomodel is loaded (if at all) and freed before the classifier loads.
    geo = GeoFilter(model_dir, data / CACHE_FILE)
    geo.prepare(settings.latitude, settings.longitude, settings.sf_thresh)
    classifier = Classifier(model_dir)
    log.info("models loaded: %d classes", len(classifier.labels))
    store = Store(source, db, data / "clips")
    recorder = Recorder(source, data / "incoming")
    analyzer = Analyzer(source, classifier, geo, store, data / "incoming", data / "lists", model_dir=model_dir)
    housekeeper = Housekeeper(source, data, recorder, busy=lambda: {p} if (p := analyzer.current) else set())
    return {"recorder": recorder, "analyzer": analyzer, "housekeeping": housekeeper}


def main(workers: Optional[Mapping[str, Worker]] = None, *, stop: Optional[threading.Event] = None,
         restart_delay_s: float = RESTART_DELAY_S, failure_window_s: float = FAILURE_WINDOW_S,
         max_failures: int = MAX_FAILURES, notify: Optional[Callable[[], Any]] = None) -> int:
    """Run the station until SIGTERM/SIGINT (exit 0) or a worker keeps failing (exit 1). Once the workers
    run, `notify` (default: READY=1 to systemd) reports the service ready."""
    stop = stop or threading.Event()
    if workers is None:
        setup_logging()
        try:
            workers = build_workers()
        except Exception:
            log.exception("could not start")
            return 1

    # The handler interrupts this same thread, usually while it holds the lock inside stop.wait(), so
    # calling stop.set() there can hang for good. It only takes a note; supervise() does the stopping.
    received: list[int] = []

    def on_signal(signum: int, _frame: object) -> None:
        received.append(signum)

    previous: dict[int, object] = {}
    if threading.current_thread() is threading.main_thread():
        for sig in (signal.SIGTERM, signal.SIGINT):
            previous[sig] = signal.signal(sig, on_signal)
    try:
        code = supervise(workers, stop, restart_delay_s=restart_delay_s, failure_window_s=failure_window_s,
                         max_failures=max_failures, on_started=notify or notify_ready, signals=received)
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)  # type: ignore[arg-type]
    log.info("stopped (exit %d)", code)
    return code
