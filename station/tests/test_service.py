"""Tests for songbook.service: the restart-on-error worker supervisor."""
import logging
import signal
import socket
import sys
import threading
import time

import pytest

from songbook import service


class Steady:
    """Counts loop turns until stopped."""

    def __init__(self):
        self.starts = 0
        self.ticks = 0

    def run(self, stop):
        self.starts += 1
        while not stop.wait(0.005):
            self.ticks += 1


class FailsOnce(Steady):
    def run(self, stop):
        if self.starts == 0:
            self.starts += 1
            raise RuntimeError("boom")
        super().run(stop)


class AlwaysFails:
    def __init__(self):
        self.starts = 0

    def run(self, stop):
        self.starts += 1
        raise RuntimeError(f"boom {self.starts}")


def wait_for(cond, timeout=5.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.005)
    return False


def run_in_thread(workers, stop, **kw):
    result = {}
    t = threading.Thread(target=lambda: result.setdefault("code", service.supervise(workers, stop, **kw)),
                         daemon=True)
    t.start()
    return t, result


def test_worker_that_raises_once_is_restarted_and_others_keep_running(caplog):
    flaky, steady = FailsOnce(), Steady()
    stop = threading.Event()
    t, result = run_in_thread({"flaky": flaky, "steady": steady}, stop, restart_delay_s=0.05)
    assert wait_for(lambda: flaky.starts == 2 and flaky.ticks > 0)
    assert steady.starts == 1
    ticks = steady.ticks
    assert wait_for(lambda: steady.ticks > ticks)
    stop.set()
    t.join(5)
    assert result["code"] == 0
    assert any("flaky" in r.getMessage() and r.exc_info for r in caplog.records if r.levelno >= logging.ERROR)


def test_restart_waits_for_the_delay():
    flaky = FailsOnce()
    stop = threading.Event()
    t, _ = run_in_thread({"flaky": flaky}, stop, restart_delay_s=0.5)
    time.sleep(0.2)
    assert flaky.starts == 1
    assert wait_for(lambda: flaky.starts == 2)
    stop.set()
    t.join(5)


def test_five_failures_in_window_exit_1_and_stop_others():
    bad, steady = AlwaysFails(), Steady()
    stop = threading.Event()
    code = service.supervise({"bad": bad, "steady": steady}, stop, restart_delay_s=0.01, failure_window_s=60)
    assert code == 1
    assert bad.starts == 5
    assert stop.is_set()


def test_failures_outside_the_window_do_not_count():
    clock = [0.0]

    class SlowFails(AlwaysFails):
        def run(self, stop):
            clock[0] += 100  # each failure 100 s after the last
            if self.starts >= 7:
                stop.set()
                self.starts += 1
                return
            super().run(stop)

    bad = SlowFails()
    stop = threading.Event()
    code = service.supervise({"bad": bad}, stop, restart_delay_s=0.0, failure_window_s=350, clock=lambda: clock[0])
    assert code == 0
    assert bad.starts == 8


def test_worker_returning_early_is_restarted():
    class Quits:
        starts = 0

        def run(self, stop):
            self.starts += 1
            if self.starts > 1:
                stop.wait()

    w = Quits()
    stop = threading.Event()
    t, result = run_in_thread({"quits": w}, stop, restart_delay_s=0.01)
    assert wait_for(lambda: w.starts == 2)
    stop.set()
    t.join(5)
    assert result["code"] == 0


def test_main_stops_cleanly_on_sigint():
    class Interrupts(Steady):
        def run(self, stop):
            signal.raise_signal(signal.SIGINT)
            super().run(stop)

    before = signal.getsignal(signal.SIGINT)
    w = Interrupts()
    assert service.main(workers={"w": w}, restart_delay_s=0.01) == 0
    assert w.starts == 1
    assert signal.getsignal(signal.SIGINT) is before


def test_main_stops_when_the_signal_lands_while_the_stop_lock_is_held():
    class SignalledInWait(threading.Event):
        """Gets SIGTERM, twice, at the worst moment: the main thread is inside wait(), holding its lock."""

        def wait(self, timeout=None):
            if threading.current_thread() is threading.main_thread() and not self.is_set():
                with self._cond:
                    signal.raise_signal(signal.SIGTERM)
                    signal.raise_signal(signal.SIGTERM)
            return super().wait(timeout)

    w = Steady()
    assert service.main(workers={"w": w}, stop=SignalledInWait(), restart_delay_s=0.01) == 0
    assert w.starts == 1


def test_log_format_is_level_component_message():
    record = logging.LogRecord("songbook.recorder", logging.WARNING, __file__, 1, "child %s", ("x",), None)
    assert service.LogFormatter().format(record) == "WARNING recorder: child x"


# ---- systemd readiness (Type=notify)

def test_notify_ready_without_notify_socket_is_quiet(caplog):
    assert service.notify_ready({}) is False
    assert not caplog.records


@pytest.mark.skipif(not hasattr(socket, "AF_UNIX") or sys.platform == "win32",
                    reason="needs AF_UNIX datagram sockets")
def test_notify_ready_sends_ready_to_the_notify_socket(tmp_path):
    path = str(tmp_path / "notify.sock")
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as listener:
        listener.bind(path)
        listener.settimeout(5)
        assert service.notify_ready({"NOTIFY_SOCKET": path}) is True
        assert listener.recv(64) == b"READY=1"


def test_notify_ready_survives_an_unreachable_socket(tmp_path):
    assert service.notify_ready({"NOTIFY_SOCKET": str(tmp_path / "missing.sock")}) is False


def test_main_reports_ready_only_once_workers_run():
    stop = threading.Event()
    w = Steady()
    seen = []

    def notify():
        seen.append(w.starts)
        stop.set()

    assert service.main(workers={"w": w}, stop=stop, restart_delay_s=0.01, notify=notify) == 0
    assert len(seen) == 1


def test_main_does_not_report_ready_when_startup_fails(monkeypatch):
    def broken():
        raise RuntimeError("model missing")

    monkeypatch.setattr(service, "build_workers", broken)
    monkeypatch.setattr(service, "setup_logging", lambda: None)
    called = []
    assert service.main(notify=lambda: called.append(1)) == 1
    assert called == []
