"""Command line: `python -m songbook run|labels|check|import-legacy`."""
from __future__ import annotations

import argparse
import hashlib
import shutil
import sqlite3
import sys
import time
from pathlib import Path
from typing import Optional, Sequence

from songbook.config import Settings, SettingsSource, default_config_path

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"
CLASSIFIER_FILE = "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite"
LABELS_CSV_FILE = "BirdNET+_V3.0_Global_12K_Labels.csv"
CHECKED_MD5 = {
    CLASSIFIER_FILE: "a3575f46173acbe089cabe076b85998b",
    LABELS_CSV_FILE: "bb25847af8a581e1382081382f01e762",
}
COMMITTED_FILES = (
    "BirdNET+_Geomodel_V3.0.5_Global_14K_FP16.tflite",
    "BirdNET+_Geomodel_V3.0.5_Global_14K_Labels.txt",
    "V3_MODEL_LICENSE.txt",
    "V3_ACCEPTABLE_USE.txt",
)


def md5_file(path: Path) -> str:
    """Hex md5 of a file's contents."""
    digest = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _settings() -> tuple[Path, Settings]:
    path = default_config_path()
    return path, SettingsSource(path).current()


def _cmd_run(_args: argparse.Namespace) -> int:
    from songbook import service
    return service.main()


def _cmd_labels(_args: argparse.Namespace) -> int:
    from songbook.labels import write_labels
    _, settings = _settings()
    try:
        path = write_labels(MODEL_DIR, settings.database_lang)
    except (OSError, KeyError, ValueError) as exc:
        print(f"could not write labels: {exc}", file=sys.stderr)
        return 1
    with open(path, encoding="utf-8") as f:
        count = sum(1 for _ in f)
    print(f"wrote {count} labels ({settings.database_lang}) to {path}")
    return 0


def _cmd_import_legacy(args: argparse.Namespace) -> int:
    from songbook.legacy_import import import_legacy, merge_station
    try:
        if args.merge_db or args.merge_clips:
            if not (args.merge_db and args.merge_clips):
                raise ValueError("--merge-db and --merge-clips go together")
            print(merge_station(merge_db=Path(args.merge_db), merge_clips=Path(args.merge_clips),
                                conf_path=default_config_path()))
            return 0
        if not (args.legacy_home and args.conf and args.update_repo):
            raise ValueError("--legacy-home, --conf and --update-repo are required")
        print(import_legacy(
            legacy_home=Path(args.legacy_home), birdnet_conf=Path(args.conf), update_repo=args.update_repo,
            conf_path=default_config_path(), model_dir=MODEL_DIR, legacy_auth=Path(args.legacy_auth),
            auth=Path(args.auth), top_up_only=args.top_up))
    except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
        print(f"import-legacy failed: {' '.join(str(exc).split())}", file=sys.stderr)
        return 1
    return 0


def _size(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1000 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1000
    return f"{n:.1f} GB"


def _check_models(out: list[str]) -> None:
    out.append(f"Models ({MODEL_DIR}):")
    for name, expected in CHECKED_MD5.items():
        path = MODEL_DIR / name
        if not path.is_file():
            out.append(f"  {name}: missing")
            continue
        try:
            ok = md5_file(path) == expected
        except OSError as exc:
            out.append(f"  {name}: unreadable ({exc})")
            continue
        out.append(f"  {name}: {'md5 ok' if ok else 'MD5 MISMATCH (run bin/songbook-models)'}")
    for name in COMMITTED_FILES + ("labels.txt",):
        out.append(f"  {name}: {'present' if (MODEL_DIR / name).is_file() else 'missing'}")


def _check_database(db: Path, out: list[str]) -> None:
    if not db.is_file():
        out.append(f"Database {db}: missing (created on first run)")
        return
    try:
        con = sqlite3.connect(f"{db.resolve().as_uri()}?mode=ro", uri=True, timeout=5)
        try:
            count = con.execute("SELECT COUNT(*) FROM detections").fetchone()[0]
            newest = con.execute("SELECT Date, Time, Com_Name FROM detections "
                                 "ORDER BY Date DESC, Time DESC LIMIT 1").fetchone()
        finally:
            con.close()
    except sqlite3.Error as exc:
        out.append(f"Database {db}: unreadable ({exc})")
        return
    out.append(f"Database {db}: {count} row{'' if count == 1 else 's'}")
    if newest:
        out.append(f"  newest detection: {newest[0]} {newest[1]} {newest[2]}")


def _check_incoming(incoming: Path, out: list[str]) -> None:
    try:
        files = sorted(p for p in incoming.iterdir() if p.is_file())
    except OSError:
        out.append(f"Incoming {incoming}: missing")
        return
    out.append(f"Incoming {incoming}: {len(files)} file{'' if len(files) == 1 else 's'}")
    now = time.time()
    for p in files[:20]:
        try:
            st = p.stat()
        except OSError:
            continue
        out.append(f"  {p.name}: {_size(st.st_size)}, {now - st.st_mtime:.0f} s old")
    if len(files) > 20:
        out.append(f"  ... and {len(files) - 20} more")


def _check_clips(clips: Path, out: list[str]) -> None:
    if not clips.is_dir():
        out.append(f"Clips {clips}: missing")
        return
    total, count = 0, 0
    for p in clips.rglob("*.mp3"):
        try:
            total += p.stat().st_size
            count += 1
        except OSError:
            continue
    try:
        usage = shutil.disk_usage(clips)
        disk = f"; disk {100 * usage.used / usage.total:.1f} % used, {_size(usage.free)} free"
    except (OSError, ZeroDivisionError):
        disk = ""
    out.append(f"Clips {clips}: {count} clips, {_size(total)}{disk}")


def _cmd_check(_args: argparse.Namespace) -> int:
    from songbook.housekeeping import read_state
    config_path, s = _settings()
    data = s.data_dir
    out = [
        f"Config {config_path}: {'found' if config_path.is_file() else 'missing (using defaults)'}",
        f"  site: {s.site_name}; location {s.latitude}, {s.longitude}; language {s.database_lang}",
        f"  confidence {s.confidence}, sensitivity {s.sensitivity}, overlap {s.overlap}, "
        f"privacy {s.privacy_threshold}, location filter {s.sf_thresh}",
        f"  recording {s.recording_length} s from "
        + (f"{len(s.rtsp_stream)} stream(s)" if s.rtsp_stream else f"card {s.rec_card}, {s.channels} channel(s)"),
        f"  full disk: {s.full_disk} at {s.purge_threshold:g} %, keep {s.purge_keep_per_species} per species",
        f"  data dir: {data}",
    ]
    for step in (_check_models, lambda o: _check_database(data / "songbook.db", o),
                 lambda o: _check_incoming(data / "incoming", o), lambda o: _check_clips(data / "clips", o)):
        try:
            step(out)
        except Exception as exc:  # check must never crash
            out.append(f"  (check failed: {exc})")
    state = read_state(data)
    out.append(f"Dropped recordings: {state.dropped_recordings}"
               + (f" (housekeeping last ran {state.last_run})" if state.last_run else " (housekeeping has not run)"))
    print("\n".join(out))
    return 0


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m songbook", description="Songbook station.")
    sub = parser.add_subparsers(dest="command", metavar="command")
    sub.add_parser("run", help="record, analyse and store detections until stopped").set_defaults(func=_cmd_run)
    sub.add_parser("labels", help="write model/labels.txt for DATABASE_LANG").set_defaults(func=_cmd_labels)
    sub.add_parser("check", help="print the station's status").set_defaults(func=_cmd_check)
    legacy = sub.add_parser("import-legacy", help="bring a legacy station's history into this station")
    legacy.add_argument("--legacy-home", help="legacy user's home (BirdNET-Pi/ and BirdSongs/)")
    legacy.add_argument("--conf", help="legacy birdnet.conf")
    legacy.add_argument("--update-repo", help="owner/repo to update from")
    legacy.add_argument("--top-up", action="store_true", help="only add detections and clips missing here")
    legacy.add_argument("--merge-db", help="another V3 station's songbook.db to merge in (with --merge-clips)")
    legacy.add_argument("--merge-clips", help="that station's clips/By_Date")
    legacy.add_argument("--legacy-auth", default="/etc/birdnet/web-ui/auth.conf", help=argparse.SUPPRESS)
    legacy.add_argument("--auth", default="/etc/songbook/web-ui/auth.conf", help=argparse.SUPPRESS)
    legacy.set_defaults(func=_cmd_import_legacy)
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    """Parse arguments and run the command; usage when none is given."""
    parser = _parser()
    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return 0
    return args.func(args)
