"""Tests for songbook.recorder: commands and child supervision."""
import subprocess
import sys
import threading
import time
from dataclasses import replace
from pathlib import Path

import pytest

from songbook.config import Settings
from songbook.recorder import Recorder, recording_commands

INCOMING = Path("/data/incoming")


def flag(cmd, name):
    return cmd[cmd.index(name) + 1]


# ---- recording_commands

def test_microphone_command(tmp_path):
    s = Settings(channels=2, recording_length=15, rec_card="default")
    cmds = recording_commands(s, INCOMING, asound=tmp_path, alsa_configs=())
    assert len(cmds) == 1
    cmd = cmds[0]
    assert cmd[0] == "arecord"
    assert flag(cmd, "-D") == "default"
    assert flag(cmd, "-f") == "S16_LE"
    assert flag(cmd, "-c") == "2"
    assert flag(cmd, "-r") == "48000"
    assert flag(cmd, "-t") == "wav"
    assert flag(cmd, "--max-file-time") == "15"
    assert "--use-strftime" in cmd
    assert Path(cmd[-1]).parent == INCOMING
    assert cmd[-1].endswith("%Y-%m-%d-songbook-%H:%M:%S.wav")


def test_microphone_command_follows_settings():
    cmd = recording_commands(Settings(channels=1, recording_length=30, rec_card="hw:1,0"), INCOMING)[0]
    assert (flag(cmd, "-D"), flag(cmd, "-c"), flag(cmd, "--max-file-time")) == ("hw:1,0", "1", "30")


def sound_cards(root, *cards):
    """A fake /proc/asound: each card is (id, can_record)."""
    for n, (ident, records) in enumerate(cards):
        card = root / f"card{n}"
        card.mkdir(parents=True)
        (card / "id").write_text(ident + "\n")
        (card / ("pcm0c" if records else "pcm0p")).mkdir()
    return root


def test_default_skips_a_first_card_that_cannot_record(tmp_path):
    asound = sound_cards(tmp_path, ("Headphones", False), ("Microphone", True), ("vc4hdmi0", False))
    cmd = recording_commands(Settings(rec_card="default"), INCOMING, asound=asound, alsa_configs=())[0]
    assert flag(cmd, "-D") == "default:CARD=Microphone"


def test_default_stays_when_the_first_card_records(tmp_path):
    asound = sound_cards(tmp_path, ("Microphone", True), ("Headphones", False))
    cmd = recording_commands(Settings(rec_card="default"), INCOMING, asound=asound, alsa_configs=())[0]
    assert flag(cmd, "-D") == "default"


def test_default_stays_without_any_card_that_records(tmp_path):
    asound = sound_cards(tmp_path, ("Headphones", False))
    assert recording_commands(Settings(rec_card="default"), INCOMING, asound=asound, alsa_configs=())[0][3] == "default"


def test_an_alsa_config_file_decides_what_default_means(tmp_path):
    asound = sound_cards(tmp_path / "asound", ("Headphones", False), ("Microphone", True))
    conf = tmp_path / "asound.conf"
    conf.write_text("defaults.pcm.card 1\n")
    cmd = recording_commands(Settings(rec_card="default"), INCOMING, asound=asound, alsa_configs=(conf,))[0]
    assert flag(cmd, "-D") == "default"


def test_a_named_device_is_used_as_given(tmp_path):
    asound = sound_cards(tmp_path, ("Headphones", False), ("Microphone", True))
    cmd = recording_commands(Settings(rec_card="hw:2,0"), INCOMING, asound=asound, alsa_configs=())[0]
    assert flag(cmd, "-D") == "hw:2,0"


def test_stream_commands():
    s = Settings(channels=1, recording_length=15,
                 rtsp_stream=("rtsp://cam.local/live", "https://radio.example/stream.mp3"))
    cmds = recording_commands(s, INCOMING)
    assert len(cmds) == 2
    rtsp, http = cmds
    for n, cmd in enumerate(cmds, start=1):
        assert cmd[0] == "ffmpeg"
        assert flag(cmd, "-ar") == "48000"
        assert flag(cmd, "-ac") == "1"
        assert flag(cmd, "-c:a") == "pcm_s16le"
        assert flag(cmd, "-f") == "segment"
        assert flag(cmd, "-segment_time") == "15"
        assert flag(cmd, "-strftime") == "1"
        assert flag(cmd, "-reset_timestamps") == "1"
        assert Path(cmd[-1]).parent == INCOMING
        assert cmd[-1].endswith(f"%Y-%m-%d-songbook-RTSP_{n}-%H:%M:%S.wav")
    assert flag(rtsp, "-i") == "rtsp://cam.local/live"
    assert flag(rtsp, "-rtsp_transport") == "tcp"
    assert int(flag(rtsp, "-timeout")) <= 10_000_000
    assert flag(http, "-i") == "https://radio.example/stream.mp3"
    assert "-rtsp_transport" not in http
    assert int(flag(http, "-rw_timeout")) <= 10_000_000
    assert rtsp.index("-rtsp_transport") < rtsp.index("-i")


# ---- supervision

class FakeSource:
    def __init__(self, settings):
        self.settings = settings

    def current(self):
        return self.settings


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


def failing(settings, incoming):
    return [[sys.executable, "-c", "exit(1)"]]


def sleeping(settings, incoming):
    return [[sys.executable, "-c", "import time; time.sleep(60)"]]


def run_in_thread(rec):
    stop = threading.Event()
    t = threading.Thread(target=rec.run, args=(stop,), daemon=True)
    t.start()
    return stop, t


def wait_for(cond, timeout=10.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.01)
    return False


def test_failing_child_restarts_with_growing_delay(tmp_path):
    clock = FakeClock()
    delays = []
    stop = threading.Event()

    def sleep(event, seconds):
        delays.append(seconds)
        clock.t += seconds
        if len(delays) >= 7:
            stop.set()

    rec = Recorder(FakeSource(Settings()), tmp_path, command_factory=failing, clock=clock, sleep=sleep,
                   poll_s=0.01)
    t = threading.Thread(target=rec.run, args=(stop,), daemon=True)
    t.start()
    t.join(30)
    assert not t.is_alive()
    assert delays[:7] == [2, 4, 8, 16, 32, 60, 60]


def test_delay_resets_after_a_long_run(tmp_path):
    clock = FakeClock()
    delays = []
    stop = threading.Event()
    long_runs = iter([False, False, True, False])

    def popen(*args, **kw):
        proc = subprocess.Popen(*args, **kw)
        if next(long_runs, False):
            clock.t += 61  # this child "ran" for 61 s before failing
        return proc

    def sleep(event, seconds):
        delays.append(seconds)
        clock.t += seconds
        if len(delays) >= 4:
            stop.set()

    rec = Recorder(FakeSource(Settings()), tmp_path, command_factory=failing, clock=clock, sleep=sleep,
                   popen=popen, poll_s=0.01)
    t = threading.Thread(target=rec.run, args=(stop,), daemon=True)
    t.start()
    t.join(30)
    assert delays[:4] == [2, 4, 2, 4]


def test_a_microphone_plugged_in_later_restarts_children(tmp_path, monkeypatch):
    import songbook.recorder as recorder_mod
    device = ["default"]
    monkeypatch.setattr(recorder_mod, "capture_device", lambda rec_card: device[0])
    procs = []

    def popen(*args, **kw):
        proc = subprocess.Popen(*args, **kw)
        procs.append(proc)
        return proc

    rec = Recorder(FakeSource(Settings(rec_card="default")), tmp_path, command_factory=sleeping, popen=popen,
                   poll_s=0.01)
    stop, t = run_in_thread(rec)
    try:
        assert wait_for(lambda: len(procs) == 1)
        device[0] = "default:CARD=Microphone"
        assert wait_for(lambda: len(procs) == 2)
        assert procs[0].wait(10) is not None
        assert procs[1].poll() is None
    finally:
        stop.set()
        t.join(15)


def test_settings_change_restarts_children(tmp_path):
    source = FakeSource(Settings(rec_card="default"))
    seen = []
    procs = []

    def factory(settings, incoming):
        seen.append(settings.rec_card)
        return sleeping(settings, incoming)

    def popen(*args, **kw):
        proc = subprocess.Popen(*args, **kw)
        procs.append(proc)
        return proc

    rec = Recorder(source, tmp_path, command_factory=factory, popen=popen, poll_s=0.01)
    stop, t = run_in_thread(rec)
    try:
        assert wait_for(lambda: len(procs) == 1)
        source.settings = replace(source.settings, confidence=0.5)  # not a recording setting
        time.sleep(0.2)
        assert len(procs) == 1 and procs[0].poll() is None
        source.settings = replace(source.settings, rec_card="hw:1,0")
        assert wait_for(lambda: len(procs) == 2)
        assert procs[0].wait(10) is not None
        assert seen == ["default", "hw:1,0"]
        assert procs[1].poll() is None
    finally:
        stop.set()
        t.join(15)
    assert not t.is_alive()
    assert all(p.poll() is not None for p in procs)


@pytest.mark.parametrize("field,value", [("rtsp_stream", ("rtsp://x/1",)), ("channels", 1),
                                         ("recording_length", 30)])
def test_each_recording_setting_restarts(tmp_path, field, value):
    source = FakeSource(Settings())
    procs = []

    def popen(*args, **kw):
        procs.append(subprocess.Popen(*args, **kw))
        return procs[-1]

    rec = Recorder(source, tmp_path, command_factory=sleeping, popen=popen, poll_s=0.01)
    stop, t = run_in_thread(rec)
    try:
        assert wait_for(lambda: len(procs) == 1)
        source.settings = replace(source.settings, **{field: value})
        assert wait_for(lambda: len(procs) == 2)
    finally:
        stop.set()
        t.join(15)


def test_pause_and_resume(tmp_path):
    procs = []

    def popen(*args, **kw):
        procs.append(subprocess.Popen(*args, **kw))
        return procs[-1]

    rec = Recorder(FakeSource(Settings()), tmp_path, command_factory=sleeping, popen=popen, poll_s=0.01)
    stop, t = run_in_thread(rec)
    try:
        assert wait_for(lambda: len(procs) == 1)
        rec.pause()
        assert procs[0].poll() is not None  # stopped before pause() returns
        time.sleep(0.2)
        assert len(procs) == 1
        rec.resume()
        assert wait_for(lambda: len(procs) == 2)
    finally:
        stop.set()
        t.join(15)
    assert not t.is_alive()
    assert all(p.poll() is not None for p in procs)


def test_stop_terminates_children_promptly(tmp_path):
    procs = []

    def popen(*args, **kw):
        procs.append(subprocess.Popen(*args, **kw))
        return procs[-1]

    rec = Recorder(FakeSource(Settings()), tmp_path, command_factory=sleeping, popen=popen, poll_s=0.01)
    stop, t = run_in_thread(rec)
    assert wait_for(lambda: len(procs) == 1)
    began = time.monotonic()
    stop.set()
    t.join(15)
    assert not t.is_alive()
    assert time.monotonic() - began < 5
    assert procs[0].poll() is not None


def test_loop_survives_a_failing_step(tmp_path):
    calls = []
    procs = []

    def factory(settings, incoming):
        calls.append(1)
        if len(calls) == 1:
            raise OSError("incoming folder not writable")
        return sleeping(settings, incoming)

    def popen(*args, **kw):
        procs.append(subprocess.Popen(*args, **kw))
        return procs[-1]

    rec = Recorder(FakeSource(Settings()), tmp_path, command_factory=factory, popen=popen, poll_s=0.01)
    stop, t = run_in_thread(rec)
    try:
        assert wait_for(lambda: len(procs) == 1)
    finally:
        stop.set()
        t.join(15)
    assert not t.is_alive()


def test_failing_step_backs_off_and_logs_one_traceback(tmp_path, caplog):
    clock = FakeClock()
    delays = []
    stop = threading.Event()
    calls = []
    source = FakeSource(Settings())
    procs = []

    def factory(settings, incoming):
        calls.append(settings.rec_card)
        if len(calls) in (3, 5):
            return sleeping(settings, incoming)
        raise OSError("incoming folder not writable")

    def popen(*args, **kw):
        procs.append(subprocess.Popen(*args, **kw))
        return procs[-1]

    def sleep(event, seconds):
        delays.append(seconds)
        clock.t += seconds

    caplog.set_level("WARNING", logger="songbook.recorder")
    rec = Recorder(source, tmp_path, command_factory=factory, popen=popen, clock=clock, sleep=sleep, poll_s=0.01)
    t = threading.Thread(target=rec.run, args=(stop,), daemon=True)
    t.start()
    try:
        assert wait_for(lambda: len(procs) == 1)
        assert delays == [2, 4]
        source.settings = replace(source.settings, rec_card="hw:1,0")  # next start fails once more
        assert wait_for(lambda: len(procs) == 2)
    finally:
        stop.set()
        t.join(15)
    assert delays == [2, 4, 2]  # backoff resets after a successful start
    failures = [r for r in caplog.records if "recording" in r.getMessage() and "start" in r.getMessage()]
    assert [r.exc_info is not None for r in failures] == [True, False, True]
    assert all("\n" not in r.getMessage() for r in failures)


def test_failing_step_backoff_caps_at_60(tmp_path):
    clock = FakeClock()
    delays = []
    stop = threading.Event()

    def factory(settings, incoming):
        raise OSError("nope")

    def sleep(event, seconds):
        delays.append(seconds)
        clock.t += seconds
        if len(delays) >= 7:
            stop.set()

    rec = Recorder(FakeSource(Settings()), tmp_path, command_factory=factory, clock=clock, sleep=sleep,
                   poll_s=0.01)
    t = threading.Thread(target=rec.run, args=(stop,), daemon=True)
    t.start()
    t.join(15)
    assert not t.is_alive()
    assert delays == [2, 4, 8, 16, 32, 60, 60]


# ---- credentials stay out of the journal

def test_redact_hides_url_credentials():
    from songbook.recorder import redact
    text = "ffmpeg -i rtsp://admin:s3cret@cam.local:554/live https://u:p%40ss@radio.example/x.mp3 /data/x.wav"
    out = redact(text)
    assert "s3cret" not in out and "admin" not in out and "p%40ss" not in out
    assert "rtsp://***@cam.local:554/live" in out
    assert "https://***@radio.example/x.mp3" in out
    assert redact("rtsp://cam.local/live and plain text") == "rtsp://cam.local/live and plain text"


def test_start_and_exit_logs_hide_stream_credentials(tmp_path, caplog):
    url = "rtsp://admin:s3cret@cam.local/live"
    script = f"import sys; sys.stderr.write('{url}: 401 Unauthorized\\n'); sys.exit(1)"

    def factory(settings, incoming):
        return [[sys.executable, "-c", script, "-i", url]]

    caplog.set_level("INFO", logger="songbook.recorder")
    stop = threading.Event()
    delays = []

    def sleep(event, seconds):
        delays.append(seconds)
        stop.set()

    rec = Recorder(FakeSource(Settings()), tmp_path, command_factory=factory, sleep=sleep, poll_s=0.01)
    t = threading.Thread(target=rec.run, args=(stop,), daemon=True)
    t.start()
    assert wait_for(lambda: delays)
    stop.set()
    t.join(10)
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert "starting" in text and "401 Unauthorized" in text
    assert "s3cret" not in text and "admin:" not in text
