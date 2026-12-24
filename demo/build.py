#!/usr/bin/env python3
"""Builds the demo station's data: demo/.data/, laid out like a station's
data folder.

Two years of detections before today and AHEAD_DAYS after it, on the real
calendar, built on station/dev/seed_test_data.py:

  * July 6 to September 30, 2026 are one real backyard station's detections
    (the seeder's fixture), on the dates they were recorded;
  * every other day is extrapolated from them by the seeder's model;
  * NIGHT_SPECIES are added on top, at night or at dusk in their seasons.

Each day is drawn from its own seed, so a rebuild never changes a day.

songbook.db keeps every row in detections_all. The web UI reads detections, a
view that leaves out anything later than the current minute, so Today fills
in as the day goes and nothing has to run on a schedule.

Clips: the pool (demo/clips.json's recordings, or the seeder's synthesized
calls for a species with none) is copied to clips/pool/<species>/; the
web UI picks each detection's clip from it by file name.

The species the location model expects here are worked out for the year, as a
station does when it starts (location_weeks.json), so the Species page has its
weekly list.

Usage:
    python demo/build.py
    python demo/build.py --years 3 --ahead 365
"""

import argparse
import functools
import json
import random
import shutil
import sqlite3
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

DEMO = Path(__file__).resolve().parent
ROOT = DEMO.parent
DATA = DEMO / '.data'
CACHE = DEMO / '.cache'
DB = DATA / 'songbook.db'
CLIPS = DATA / 'clips'
CONF_TEMPLATE = DEMO / 'songbook.conf'
CLIP_PINS = DEMO / 'clips.json'
MODEL_DIR = ROOT / 'station' / 'model'

sys.path[:0] = [str(ROOT / 'station' / 'dev'), str(ROOT / 'station')]
import seed_test_data as seed  # noqa: E402
from songbook.labels import localized_names, write_labels  # noqa: E402

YEARS = 2
# Days generated past today. The detections view hides each one until its
# time comes, so the demo keeps going this long without a rebuild.
AHEAD_DAYS = 400
SEED = 7
# The weather walk starts here, before any window the demo could ask for,
# so a day's weather never depends on how far back the build reaches.
EPOCH = date(2020, 1, 1)


def read_conf_value(key: str) -> str:
    for line in CONF_TEMPLATE.read_text(encoding='utf-8').splitlines():
        if line.startswith(f'{key}='):
            return line.split('=', 1)[1].strip('"')
    raise KeyError(key)


LAT = float(read_conf_value('LATITUDE'))
LON = float(read_conf_value('LONGITUDE'))


class NightSpecies(seed.AddedSpecies):
    """An added species heard at night ('night') or around dusk and dawn ('dusk')."""

    def __init__(self, common, sci, presence, peak_per_day, when):
        super().__init__(common, sci, presence, peak_per_day)
        self.when = when


# Only species with a painting in web-ui, so every bird in the demo has one.
NIGHT_SPECIES = [
    # Hoots all year, loudest when pairs court in midwinter.
    NightSpecies('Great Horned Owl', 'Bubo virginianus', seed.year_round(15, 0.7), 2.5, 'night'),
    # Whinnies and trills all year, most in fall and early spring.
    NightSpecies('Eastern Screech-Owl', 'Megascops asio',
                 seed.both(seed.year_round(290, 0.5), seed.year_round(80, 0.4)), 3, 'night'),
    # Peents at dusk and dawn through its spring display.
    NightSpecies('American Woodcock', 'Scolopax minor', seed.window(40, 125, ramp=12), 4, 'dusk'),
    # Summer evenings overhead.
    NightSpecies('Common Nighthawk', 'Chordeiles minor', seed.window(128, 255, ramp=10), 2.5, 'dusk'),
    # Squawks flying over in the dark from spring to fall.
    NightSpecies('Black-crowned Night-Heron', 'Nycticorax nycticorax',
                 seed.window(95, 280, ramp=14), 0.8, 'night'),
    # Grunts from the marsh at night, mostly on passage.
    NightSpecies('Virginia Rail', 'Rallus limicola',
                 seed.passage((100, 135), (255, 295)), 0.8, 'night'),
]


def dusk_times() -> list[tuple[float, int]]:
    """Times around dusk and dawn on the solstice, for resample_time() to
    move with the sun: mostly the half hour after sunset, some before sunrise."""
    sunrise, sunset = seed.sun_times(172)
    rng = random.Random('dusk')
    times = [(sunset + rng.uniform(0.1, 1.1), 172) for _ in range(80)]
    times += [(sunrise - rng.uniform(0.2, 0.9), 172) for _ in range(30)]
    return times


def build_profiles(recorded):
    added = seed.ADDED_SPECIES
    seed.ADDED_SPECIES = [*added, *NIGHT_SPECIES]
    try:
        profiles = seed.build_profiles(recorded)
    finally:
        seed.ADDED_SPECIES = added
    night = [
        (seed._hours(row['Time']), seed._doy(date.fromisoformat(row['Date'])))
        for row in recorded if row['Com_Name'] in seed.NOCTURNAL
    ]
    dusk = dusk_times()
    by_name = {species.common: species for species in NIGHT_SPECIES}
    for profile in profiles:
        if profile.common in by_name:
            species = by_name[profile.common]
            profile.times = night if species.when == 'night' else dusk
            # The yard's volume curve is the dawn chorus, which owls and
            # nightjars don't sing in: their nights follow their own season.
            profile.modelled_on = (
                lambda doy, species=species: species.peak_per_day * species.presence(doy)
            )
    return profiles


def weather_by_day(last: date, seed_value: int) -> dict[date, float]:
    """The seeder's weather walk and outages, run from EPOCH on their own
    generator so every day's value is fixed however the build is run."""
    rng = random.Random(f'{seed_value}-weather')
    weather, outage_days_left = 1.0, 0
    out = {}
    day = EPOCH
    while day <= last:
        weather = min(1.3, max(0.55, 1.0 + (weather - 1.0) * 0.8 + rng.gauss(0, 0.09)))
        if outage_days_left > 0:
            outage_days_left -= 1
            factor = 0.02
        elif rng.random() < 0.01:
            outage_days_left = rng.randint(0, 2)
            factor = 0.02
        else:
            factor = weather * (0.45 if rng.random() < 0.1 else 1.0)
        out[day] = factor
        day += timedelta(days=1)
    return out


@functools.cache
def station_name(sci: str) -> tuple[str, str]:
    """The scientific and common name a v3 station logs: the seeder's fixture
    was recorded with BirdNET V2.4, which named a few birds differently."""
    renamed = json.loads((MODEL_DIR / 'legacy_species_map.json').read_text(encoding='utf-8'))
    sci = renamed.get(sci, sci)
    return sci, localized_names(MODEL_DIR, read_conf_value('DATABASE_LANG'))[sci]


def file_name(com: str, confidence: float, at: datetime) -> str:
    # ':' can't be in a Windows file name; the hosted copy uses the same names.
    return seed.file_name_for(com, confidence, at.strftime('%Y-%m-%d'), at.strftime('%H:%M:%S')).replace(':', '-')


def row_for(at: datetime, sci: str, confidence: float, cutoff=seed.CUTOFF, sens=seed.SENS, overlap=seed.OVERLAP):
    sci, com = station_name(sci)
    return (
        at.strftime('%Y-%m-%d'), at.strftime('%H:%M:%S'), sci, com, confidence, LAT, LON, cutoff,
        seed.week48(at), sens, overlap, file_name(com, confidence, at),
    )


def generate(first: date, last_day: date, seed_value: int = SEED) -> list[tuple]:
    recorded = seed.load_fixture()
    first_real = date.fromisoformat(recorded[0]['Date'])
    last_real = date.fromisoformat(recorded[-1]['Date'])
    first_real_doy, last_real_doy = seed._doy(first_real), seed._doy(last_real)
    profiles = build_profiles(recorded)
    night_names = {species.common for species in NIGHT_SPECIES}
    weather = weather_by_day(last_day, seed_value)
    real_by_day: dict[str, list[dict]] = {}
    for row in recorded:
        real_by_day.setdefault(row['Date'], []).append(row)
    factors_cache: dict[int, dict[str, float]] = {}

    def factors_for(day: date) -> dict[str, float]:
        # Years before the recording count back from it, years after count
        # forward; the year on either side is the recording's own (1.0), so
        # both seams meet the real data.
        if day < first_real:
            key = (first_real - day - timedelta(days=1)).days // 365
        else:
            key = -((day - last_real - timedelta(days=1)).days // 365)
        if key not in factors_cache:
            factors_cache[key] = seed.year_factors(profiles, key, seed_value)
        return factors_cache[key]

    rows = []
    day = first
    while day <= last_day:
        real = real_by_day.get(day.isoformat())
        if first_real <= day <= last_real:
            for row in real or []:
                at = datetime.fromisoformat(f"{row['Date']}T{row['Time']}")
                rows.append(row_for(
                    at, row['Sci_Name'], float(row['Confidence']),
                    float(row['Cutoff']), float(row['Sens']), float(row['Overlap']),
                ))
            # The real yard has none of the night birds; they're added on top.
            synthetic = [profile for profile in profiles if profile.common in night_names]
        else:
            synthetic = profiles
        rng = random.Random(f'{seed_value}-{day.isoformat()}')
        doy = seed._doy(day)
        factors = factors_for(day)
        midnight = datetime.combine(day, datetime.min.time())
        for profile in synthetic:
            expected = profile.expected_on(doy, first_real_doy, last_real_doy)
            for _ in range(seed._poisson(rng, expected * weather[day] * factors[profile.common])):
                at = (midnight + timedelta(hours=seed.resample_time(rng, profile, doy))).replace(microsecond=0)
                confidence = rng.choice(profile.confidences) + rng.gauss(0, 0.01)
                confidence = round(min(0.9999, max(seed.CUTOFF, confidence)), 4)
                rows.append(row_for(at, profile.sci, confidence))
        day += timedelta(days=1)

    rows.sort(key=lambda row: (row[0], row[1], row[3]))
    return rows


def write_db(rows: list[tuple]):
    """Every row goes in detections_all; the web UI reads the detections view,
    which only shows what's been heard by now. The view passes rowid through:
    the web UI keys detections by it."""
    DATA.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB)
    # One transaction, so a server reading the demo never sees it half built.
    with con:
        kind = con.execute("SELECT type FROM sqlite_master WHERE name = 'detections'").fetchone()
        if kind:
            con.execute(f'DROP {kind[0].upper()} detections')  # a view, or an older build's table
        con.execute('DROP TABLE IF EXISTS detections_all')
        con.execute('DROP TABLE IF EXISTS clip_for')
        con.execute("""
            CREATE TABLE detections_all (
              Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL,
              Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT,
              Overlap FLOAT, File_Name VARCHAR(100) NOT NULL)
        """)
        con.executemany('INSERT INTO detections_all VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', rows)
        con.execute('CREATE INDEX detections_Com_Name ON detections_all (Com_Name)')
        con.execute('CREATE INDEX detections_Sci_Name ON detections_all (Sci_Name)')
        con.execute('CREATE INDEX detections_Date_Time ON detections_all (Date DESC, Time DESC)')
        con.execute("""
            CREATE VIEW detections AS SELECT rowid AS rowid, * FROM detections_all
            WHERE Date < date('now', 'localtime')
               OR (Date = date('now', 'localtime') AND Time <= time('now', 'localtime'))
        """)
    con.execute('VACUUM')
    con.close()


def clip_pool(species: list[str]) -> dict[str, list[Path]]:
    """Each species' clips: its picked recordings, else synthesized calls."""
    pins = json.loads(CLIP_PINS.read_text(encoding='utf-8')) if CLIP_PINS.exists() else {}
    pool: dict[str, list[Path]] = {}
    synthesized = []
    for com in species:
        paths = [CACHE / entry['clip'] for entry in pins.get(com, [])]
        paths = [path for path in paths if path.exists()]
        if paths:
            pool[com] = paths
        else:
            synthesized.append(com)
    if synthesized:
        import seed_calls
        seed.ensure_numpy()
        rendered = seed_calls.ensure_pool(str(CACHE / 'synthesized'), synthesized)
        for com in synthesized:
            pool[com] = [Path(path) for path in rendered[com]]
        print(f'Synthesized calls stand in for {len(synthesized)} species: {", ".join(synthesized)}')
    return pool


def place_clips(rows: list[tuple]):
    """Copies each species' pool into clips/pool/<species>/. The web UI
    (demo-clips.server.ts) plays a detection's clip by hashing its file name
    into that folder's sorted list."""
    clips_dir = CLIPS / 'pool'
    shutil.rmtree(clips_dir, ignore_errors=True)
    import seed_calls
    pool = clip_pool(sorted({row[3] for row in rows}))
    for com, sources in pool.items():
        folder = clips_dir / seed_calls.safe_name(com)
        folder.mkdir(parents=True)
        for source in sources:
            shutil.copyfile(source, folder / source.name)
    print(f'{sum(map(len, pool.values()))} clips for {len(pool)} species in {clips_dir}')


def write_conf():
    """The demo's songbook.conf, from the committed template. Rewritten every
    build: demo mode never saves settings, so nothing here is lost."""
    conf = DATA / 'songbook.conf'
    conf.write_text(CONF_TEMPLATE.read_text(encoding='utf-8'), encoding='utf-8')


def write_species_files():
    """What a station works out from its models when it starts: labels.txt in
    station/model, and which species are around in each week of the year."""
    from songbook.geo import CACHE_FILE, GeoFilter
    write_labels(MODEL_DIR, read_conf_value('DATABASE_LANG'))
    GeoFilter(MODEL_DIR, DATA / CACHE_FILE).prepare(LAT, LON, float(read_conf_value('SF_THRESH')))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--years', type=int, default=YEARS, help=f'Years of history before today (default {YEARS})')
    parser.add_argument('--ahead', type=int, default=AHEAD_DAYS,
                        help=f'Days generated past today (default {AHEAD_DAYS})')
    args = parser.parse_args()

    today = date.today()
    first = today - timedelta(days=seed.days_for_years(args.years, today) - 1)
    last_day = today + timedelta(days=args.ahead)
    rows = generate(first, last_day)
    place_clips(rows)
    write_db(rows)
    write_conf()
    write_species_files()
    species = len({row[3] for row in rows})
    print(f'{len(rows)} detections of {species} species, {first} to {last_day}')


if __name__ == '__main__':
    main()
