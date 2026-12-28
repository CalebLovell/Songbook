#!/usr/bin/env python3
"""Real, freely licensed recordings for the demo station's clips.

For each species, finds research-grade iNaturalist observations with a sound
under CC0 or CC BY, downloads a few, and cuts each into the six-second clips a
station would have made: BirdNET (the same model the station runs, from
station/model) scans the recording in 3-second windows, and the windows where
it hears that species most surely become detections, padded 1.5 s each side
like a station's own clips. Any clip with a human voice in it
is dropped: BirdNET's own human class must stay near zero, and YAMNet
(demo/voice-check) must not hear speech louder than it hears birds. (YAMNet
alone calls an owl's hoot speech, so it only gets a say when no bird
outscores the voice.) So is any clip where BirdNET clearly hears another
species: Learn plays these as the answer to "Which bird is this?", and a sure
detection can be a faint dove under a loud catbird.

What was used is pinned in demo/clips.json -- observation, recordist,
licence and the window -- so a rebuild downloads the same recordings and cuts
the same clips, and the credits CC BY requires are on record. Species already
pinned are left alone; delete a species from clips.json (or pass --refresh) to
pick again.

The audio itself is cached under demo/.cache/ and never committed.

Usage:
    python demo/clips.py                 # fill in species with no clips yet
    python demo/clips.py --species "Barred Owl"
    python demo/clips.py --refresh       # pick every species again
    python demo/clips.py --audit         # drop pinned clips with another species in them, and refill
    python demo/clips.py --restore       # only recut what's pinned (a fresh checkout)
"""

import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

DEMO = Path(__file__).resolve().parent
ROOT = DEMO.parent
CACHE = DEMO / '.cache'
SOURCES = CACHE / 'sources'
CLIPS = CACHE / 'clips'
PINS = DEMO / 'clips.json'
MODEL_DIR = ROOT / 'station' / 'model'
VOICE_CHECK = DEMO / 'voice-check'

API = 'https://api.inaturalist.org/v1/observations'
USER_AGENT = 'songbook-demo-clips/1.0'
LICENSES = ('cc0', 'cc-by')

RATE = 32000  # BirdNET+ V3.0's
WINDOW = 3.0
HOP = 1.5
PAD = 1.5  # a station's default 6-second clip
SENSITIVITY = 1.25  # a station's default

CLIPS_PER_SPECIES = 6
CLIPS_PER_RECORDING = 2
RECORDINGS_TRIED = 25
MIN_SCORE = 0.5
VOICE_LIMIT = 0.05  # stricter than the station's 0.1: these go on a public site
OTHER_LIMIT = 0.3  # any other species, in any window of the clip
HUMAN_LIMIT = 0.05  # BirdNET's human class, in any window of the clip
# YAMNet classes: speech-like human sounds (not humming, singing, groans or
# whoops, which birds and owls set off), and the bird ones from Bird to Hoot.
SPEECH_CLASSES = [*range(0, 5), 6, 9, 10, 12, *range(13, 19)]
BIRD_CLASSES = list(range(106, 116))
MAX_DOWNLOAD = 40 * 1024 * 1024


def slug(name: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')


def ffmpeg() -> str:
    try:
        import imageio_ffmpeg
    except ImportError:
        sys.exit('Needs imageio-ffmpeg: python -m pip install -r demo/requirements.txt')
    return imageio_ffmpeg.get_ffmpeg_exe()


def get_json(url: str) -> dict:
    request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 + attempt * 3)
    raise RuntimeError('unreachable')


def download(url: str, target: Path) -> bool:
    if target.exists():
        return True
    target.parent.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
    partial = target.with_suffix(target.suffix + '.part')
    try:
        with urllib.request.urlopen(request, timeout=120) as response, open(partial, 'wb') as out:
            size = 0
            while chunk := response.read(1 << 16):
                size += len(chunk)
                if size > MAX_DOWNLOAD:
                    raise OSError('too large')
                out.write(chunk)
    except OSError as error:
        print(f'    skipped {url}: {error}')
        partial.unlink(missing_ok=True)
        return False
    partial.replace(target)
    time.sleep(1)  # iNaturalist asks for no more than about one request a second
    return True


def decode(path: Path) -> np.ndarray:
    """Mono float32 at BirdNET's 32 kHz."""
    result = subprocess.run(
        [ffmpeg(), '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
        capture_output=True,
    )
    if result.returncode != 0:
        return np.zeros(0, dtype='float32')
    return np.frombuffer(result.stdout, dtype='float32')


def encode_mp3(audio: np.ndarray, target: Path):
    target.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [ffmpeg(), '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-',
         '-codec:a', 'libmp3lame', '-q:a', '3', str(target)],
        input=audio.astype('float32').tobytes(), check=True,
    )


class BirdNet:
    def __init__(self):
        sys.path.insert(0, str(ROOT / 'station'))
        from songbook.model import Classifier
        self.classifier = Classifier(MODEL_DIR, threads=os.cpu_count() or 2)
        self.labels = self.classifier.labels
        self.human = self.classifier.human_label

    def scores(self, audio: np.ndarray, sci: str) -> list[tuple[float, float]]:
        """(start seconds, score) for every 3-second window."""
        size, hop = int(WINDOW * RATE), int(HOP * RATE)
        out = []
        for start in range(0, max(len(audio) - size, 0) + 1, hop):
            ranking = self.classifier.predict(audio[start:start + size], SENSITIVITY)
            out.append((start / RATE, next(score for name, score in ranking if name == sci)))
        return out

    def loudest_other(self, clip: np.ndarray, sci: str) -> tuple[str, float]:
        """The species, other than sci, that BirdNET hears most surely in any window."""
        size, hop = int(WINDOW * RATE), int(HOP * RATE)
        best = ('', 0.0)
        for start in range(0, max(len(clip) - size, 0) + 1, hop):
            ranking = self.classifier.predict(clip[start:start + size], SENSITIVITY)
            name, score = next(pair for pair in ranking if pair[0] != sci)
            if score > best[1]:
                best = (name, float(score))
        return best


class VoiceCheck:
    def __init__(self):
        sys.path.insert(0, str(VOICE_CHECK))
        import voice_check
        import soxr
        self.module = voice_check
        self.soxr = soxr
        self.interpreter = voice_check.load_model()

    def score(self, audio: np.ndarray) -> tuple[float, float]:
        """(speech, bird): YAMNet's highest score for each, anywhere in the clip."""
        audio = self.soxr.resample(audio, RATE, self.module.SAMPLE_RATE)
        frame, hop = self.module.FRAME, self.module.HOP
        input_index = self.interpreter.get_input_details()[0]['index']
        output_index = self.interpreter.get_output_details()[0]['index']
        best = None
        for start in range(0, max(len(audio) - frame, 1), hop):
            chunk = audio[start:start + frame]
            self.interpreter.set_tensor(input_index, np.pad(chunk, (0, frame - len(chunk))).astype('float32'))
            self.interpreter.invoke()
            scores = self.interpreter.get_tensor(output_index).reshape(-1)
            best = scores if best is None else np.maximum(best, scores)
        return float(best[SPEECH_CLASSES].max()), float(best[BIRD_CLASSES].max())


def best_windows(scores: list[tuple[float, float]], limit: int) -> list[tuple[float, float]]:
    """The highest-scoring windows that don't overlap each other's clip."""
    chosen: list[tuple[float, float]] = []
    for start, score in sorted(scores, key=lambda pair: -pair[1]):
        if score < MIN_SCORE or len(chosen) >= limit:
            break
        if all(abs(start - other) >= WINDOW + 2 * PAD for other, _ in chosen):
            chosen.append((start, score))
    return chosen


def cut(audio: np.ndarray, start: float) -> np.ndarray:
    first = max(0, int((start - PAD) * RATE))
    last = min(len(audio), int((start + WINDOW + PAD) * RATE))
    clip = audio[first:last].copy()
    # Recordists' levels vary wildly; bring each clip to a similar loudness
    # without clipping, the way one station's microphone would sound.
    rms = float(np.sqrt(np.mean(clip ** 2))) or 1.0
    clip *= min(0.08 / rms, 0.89 / (float(np.max(np.abs(clip))) or 1.0))
    fade = int(0.02 * RATE)
    clip[:fade] *= np.linspace(0, 1, fade)
    clip[-fade:] *= np.linspace(1, 0, fade)
    return clip


def candidates(sci: str) -> list[dict]:
    query = urllib.parse.urlencode({
        'taxon_name': sci,
        'sounds': 'true',
        'sound_license': ','.join(LICENSES),
        'quality_grade': 'research',
        'order_by': 'votes',
        'per_page': 60,
    })
    found = []
    for observation in get_json(f'{API}?{query}')['results']:
        # iNaturalist may file the bird under a newer name (Cooper's Hawk is
        # Astur there), and taxon_name follows it; only keep species-level
        # matches, not observations left at genus.
        if observation.get('taxon', {}).get('rank') not in ('species', 'subspecies'):
            continue
        user = observation.get('user') or {}
        for sound in observation.get('sounds') or []:
            if sound.get('license_code') not in LICENSES or not sound.get('file_url'):
                continue
            found.append({
                'observation': observation['id'],
                'sound': sound['id'],
                'url': sound['file_url'],
                'license': sound['license_code'],
                'recordist': user.get('name') or user.get('login'),
                'login': user.get('login'),
                'place': observation.get('place_guess'),
            })
    time.sleep(1)
    return found


def source_path(entry: dict) -> Path:
    suffix = Path(urllib.parse.urlparse(entry['url']).path).suffix or '.audio'
    return SOURCES / f"{entry['sound']}{suffix}"


def clip_path(common: str, entry: dict, start: float) -> Path:
    return CLIPS / slug(common) / f"{entry['sound']}-{round(start * 10)}.mp3"


def pick(common: str, sci: str, birdnet: BirdNet, voice: VoiceCheck, kept: list[dict]) -> list[dict]:
    """The kept clips, topped up to CLIPS_PER_SPECIES from recordings not among them."""
    picked = list(kept)
    used = {entry['sound'] for entry in kept}
    recordists: dict[str, int] = {}
    tried = 0
    for entry in candidates(sci):
        if len(picked) >= CLIPS_PER_SPECIES or tried >= RECORDINGS_TRIED:
            break
        if entry['sound'] in used:
            continue
        # Spread the clips across recordists, so one person's mic isn't all of them.
        if recordists.get(entry['login'], 0) >= CLIPS_PER_RECORDING:
            continue
        tried += 1
        source = source_path(entry)
        if not download(entry['url'], source):
            continue
        audio = decode(source)
        if len(audio) < RATE * WINDOW:
            continue
        audio = audio[: RATE * 180]  # the first three minutes is plenty
        for start, score in best_windows(birdnet.scores(audio, sci), CLIPS_PER_RECORDING):
            clip = cut(audio, start)
            human = max(score for _, score in birdnet.scores(clip, birdnet.human))
            speech, bird = voice.score(clip)
            if human > HUMAN_LIMIT or (speech > VOICE_LIMIT and speech >= bird):
                print(f'    voice in {entry["sound"]} at {start:.1f}s '
                      f'(BirdNET {human:.2f}, YAMNet speech {speech:.2f} / bird {bird:.2f}); dropped')
                continue
            other, other_score = birdnet.loudest_other(clip, sci)
            if other_score > OTHER_LIMIT:
                print(f'    {other} ({other_score:.2f}) in {entry["sound"]} at {start:.1f}s; dropped')
                continue
            target = clip_path(common, entry, start)
            encode_mp3(clip, target)
            picked.append({
                **{key: entry[key] for key in ('observation', 'sound', 'url', 'license', 'recordist', 'place')},
                'start': start,
                'score': round(score, 3),
                'clip': target.relative_to(CACHE).as_posix(),
            })
            recordists[entry['login']] = recordists.get(entry['login'], 0) + 1
            if len(picked) >= CLIPS_PER_SPECIES:
                break
    return picked


def restore(common: str, entries: list[dict]) -> int:
    """Recut pinned clips that aren't in the cache (a fresh checkout)."""
    missing = [entry for entry in entries if not (CACHE / entry['clip']).exists()]
    for entry in missing:
        source = source_path(entry)
        if not download(entry['url'], source):
            continue
        encode_mp3(cut(decode(source), entry['start']), CACHE / entry['clip'])
    return len(missing)


def without_others(common: str, sci: str, entries: list[dict], birdnet: BirdNet) -> list[dict]:
    """The pinned clips in which no other species is clearly heard."""
    kept = []
    for entry in entries:
        other, score = birdnet.loudest_other(decode(CACHE / entry['clip']), sci)
        if score > OTHER_LIMIT:
            print(f'    {common}: {other} ({score:.2f}) in {entry["clip"]}; dropped')
        else:
            kept.append(entry)
    return kept


def roster(db: Path) -> list[tuple[str, str]]:
    con = sqlite3.connect(db)
    rows = con.execute('SELECT DISTINCT Com_Name, Sci_Name FROM detections ORDER BY Com_Name').fetchall()
    con.close()
    return rows


def load_pins() -> dict:
    if PINS.exists():
        return json.loads(PINS.read_text(encoding='utf-8'))
    return {}


def save_pins(pins: dict):
    ordered = {name: pins[name] for name in sorted(pins)}
    PINS.write_text(json.dumps(ordered, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
    write_credits(ordered)


LICENSE_NAMES = {
    'cc0': ('CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'),
    'cc-by': ('CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'),
}


def write_credits(pins: dict):
    """demo/CREDITS.md: every recording the demo's clips are cut from, with
    its recordist and licence, as CC BY asks."""
    lines = [
        '# Demo recording credits',
        '',
        "The demo station's clips are short excerpts, trimmed and level-adjusted, of",
        'these recordings from [iNaturalist](https://www.inaturalist.org). Each is',
        'under the licence shown; thank you to every recordist.',
        '',
    ]
    for common, entries in pins.items():
        lines += [f'## {common}', '']
        seen = set()
        for entry in entries:
            if entry['observation'] in seen:
                continue
            seen.add(entry['observation'])
            name, url = LICENSE_NAMES[entry['license']]
            lines.append(
                f"- {entry['recordist']}, [observation {entry['observation']}]"
                f"(https://www.inaturalist.org/observations/{entry['observation']}), [{name}]({url})"
            )
        lines.append('')
    (DEMO / 'CREDITS.md').write_text('\n'.join(lines), encoding='utf-8', newline='\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--db', default=str(DEMO / '.data' / 'songbook.db'),
                        help="The demo's songbook.db, for its species")
    parser.add_argument('--species', action='append', help='Only this species (common name); repeatable')
    parser.add_argument('--refresh', action='store_true', help='Pick clips again even for pinned species')
    parser.add_argument('--audit', action='store_true',
                        help='Drop pinned clips with another species in them, then find replacements')
    parser.add_argument('--restore', action='store_true',
                        help='Only recut the pinned clips; needs no database. Fails if any is missing')
    args = parser.parse_args()

    if args.restore:
        pins = load_pins()
        for common, entries in pins.items():
            restore(common, entries)
        missing = [entry['clip'] for entries in pins.values() for entry in entries
                   if not (CACHE / entry['clip']).exists()]
        if missing:
            sys.exit(f'Could not restore {len(missing)} clips: {", ".join(missing)}')
        print(f'{sum(map(len, pins.values()))} pinned clips ready')
        return

    species = roster(Path(args.db))
    if args.species:
        species = [pair for pair in species if pair[0] in args.species]
    pins = load_pins()
    birdnet = voice = None
    for common, sci in species:
        if common in pins and not args.refresh:
            if restored := restore(common, pins[common]):
                print(f'{common}: recut {restored} pinned clips')
            if not args.audit:
                continue
        if birdnet is None:
            birdnet, voice = BirdNet(), VoiceCheck()
        if sci not in birdnet.labels:
            print(f'{common}: not in the BirdNET labels; left to synthesized calls')
            continue
        print(f'{common} ({sci})')
        kept = []
        if args.audit and not args.refresh:
            kept = without_others(common, sci, pins.get(common, []), birdnet)
            if len(kept) == len(pins.get(common, [])):
                continue
        picked = pick(common, sci, birdnet, voice, kept)
        print(f'  {len(picked)} clips')
        if picked:
            pins[common] = picked
            save_pins(pins)  # after every species, so an interrupted run keeps its work
    without = [common for common, _ in species if common not in pins]
    if without:
        print(f'No clips yet (synthesized calls stand in): {", ".join(without)}')


if __name__ == '__main__':
    main()
