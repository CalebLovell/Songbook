"""Build station/tests/testdata/wren_speech.wav from wren.wav and speech.wav.

wren.wav: a Carolina Wren clip from the owner's own station (2026-07-06 09:59:43),
placed at 3-9 s of 15 s of silence, 48 kHz stereo 16-bit.
speech.wav: a sentence made with Windows text-to-speech for these tests.
The speech is mixed into 9-15 s, so the wren window (3-6 s) stays clean.
"""
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr

DATA = Path(__file__).resolve().parents[1] / "tests" / "testdata"
GAIN = 0.5


def main() -> None:
    wren, rate = sf.read(DATA / "wren.wav", always_2d=True)
    speech, speech_rate = sf.read(DATA / "speech.wav", always_2d=True)
    speech = soxr.resample(speech.mean(axis=1), speech_rate, rate)
    start = 9 * rate
    length = min(len(speech), len(wren) - start)
    mixed = wren.copy()
    mixed[start:start + length] += GAIN * speech[:length, None]
    sf.write(DATA / "wren_speech.wav", np.clip(mixed, -1, 1), rate, subtype="PCM_16")


if __name__ == "__main__":
    main()
