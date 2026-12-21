"""Bring a legacy BirdNET-Pi/Songbook station's history (V2.4 model names) into this station."""
from __future__ import annotations

import errno
import json
import os
import shutil
import sqlite3
from pathlib import Path

from songbook.config import parse_pairs
from songbook.store import safe_name

SPECIES_MAP = "legacy_species_map.json"


def load_species_map(model_dir: Path) -> dict[str, str]:
    """V2.4 scientific name -> V3 scientific name, for classes whose name changed."""
    return json.loads((Path(model_dir) / SPECIES_MAP).read_text(encoding="utf-8"))


_CARRIED = (
    "SITE_NAME", "LATITUDE", "LONGITUDE", "CONFIDENCE", "SENSITIVITY", "PRIVACY_THRESHOLD",
    "REC_CARD", "CHANNELS", "RTSP_STREAM", "DATABASE_LANG", "FULL_DISK", "PURGE_THRESHOLD",
)
_DEFAULTS = {
    "SITE_NAME": "Songbook Station", "LATITUDE": "0", "LONGITUDE": "0", "CONFIDENCE": "0.7",
    "SENSITIVITY": "1.25", "PRIVACY_THRESHOLD": "0", "REC_CARD": "default", "CHANNELS": "2",
    "RTSP_STREAM": "", "DATABASE_LANG": "en", "FULL_DISK": "purge", "PURGE_THRESHOLD": "95",
}
_TEXT_KEYS = {"SITE_NAME", "REC_CARD", "RTSP_STREAM"}


def _quoted(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def legacy_settings(birdnet_conf: str, *, data_dir: Path, update_repo: str) -> str:
    """The songbook.conf text for a station moving from a legacy birdnet.conf."""
    legacy = parse_pairs(birdnet_conf)
    carried = {key: legacy.get(key, _DEFAULTS[key]) for key in _CARRIED}
    text = {key: _quoted(value) if key in _TEXT_KEYS else value for key, value in carried.items()}
    return (
        "# Songbook station settings, imported from a legacy BirdNET-Pi station.\n"
        f"SITE_NAME={text['SITE_NAME']}\n"
        f"LATITUDE={text['LATITUDE']}\n"
        f"LONGITUDE={text['LONGITUDE']}\n"
        "LOCATION_SOURCE=user\n"
        'LOCATION_PLACE=""\n'
        "MODEL=BirdNET+_V3.0_Global_12K_FP16_pruned\n"
        "SF_THRESH=0.03\n"
        "LOCATION_FILTER=1\n"
        "RARE_SPECIES_CHECK=1\n"
        f"CONFIDENCE={text['CONFIDENCE']}\n"
        f"SENSITIVITY={text['SENSITIVITY']}\n"
        "OVERLAP=0.0\n"
        f"PRIVACY_THRESHOLD={text['PRIVACY_THRESHOLD']}\n"
        "RECORDING_LENGTH=15\n"
        "EXTRACTION_LENGTH=\n"
        f"CHANNELS={text['CHANNELS']}\n"
        f"REC_CARD={text['REC_CARD']}\n"
        f"RTSP_STREAM={text['RTSP_STREAM']}\n"
        f"DATABASE_LANG={text['DATABASE_LANG']}\n"
        f"FULL_DISK={text['FULL_DISK']}\n"
        f"PURGE_THRESHOLD={text['PURGE_THRESHOLD']}\n"
        "PURGE_KEEP_PER_SPECIES=10\n"
        f"DATA_DIR={data_dir.as_posix()}\n"
        "AUTOMATIC_UPDATE=1\n"
        f"UPDATE_REPO={update_repo}\n"
    )


def _readonly_uri(path: Path) -> str:
    return Path(path).resolve().as_uri() + "?mode=ro"


def copy_database(src: Path, dst: Path) -> int:
    """Copy every table of the legacy database to `dst` (online backup); returns detection rows."""
    source = sqlite3.connect(_readonly_uri(src), uri=True)
    try:
        target = sqlite3.connect(dst)
        try:
            source.backup(target)
            return target.execute("SELECT COUNT(*) FROM detections").fetchone()[0]
        finally:
            target.close()
    finally:
        source.close()


def _name_tables(con: sqlite3.Connection) -> list[tuple[str, str | None, str | None]]:
    """(table, sci column, common column) for each non-detections table holding species names.

    Column names are matched case-insensitively (the web UI tables use sci_name / com_name)
    and returned as spelled in the table.
    """
    found = []
    for (table,) in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
        if table == "detections" or table.startswith("sqlite_"):
            continue
        cols = {c[1].lower(): c[1] for c in con.execute(f'PRAGMA table_info("{table}")')}
        sci, com = cols.get("sci_name"), cols.get("com_name")
        if sci or com:
            found.append((table, sci, com))
    return found


def _merge_prefs(con: sqlite3.Connection, table: str, sci: str, old: str, new: str) -> None:
    """Fold the old species' row into the new one: favorite/muted take the max, the rest the latest row."""
    cols = [c[1] for c in con.execute(f'PRAGMA table_info("{table}")')]
    lower = {c.lower(): c for c in cols}
    a = con.execute(f'SELECT * FROM "{table}" WHERE "{sci}"=?', (new,)).fetchone()
    b = con.execute(f'SELECT * FROM "{table}" WHERE "{sci}"=?', (old,)).fetchone()
    if a is None:
        con.execute(f'UPDATE "{table}" SET "{sci}"=? WHERE "{sci}"=?', (new, old))
        return
    if b is None:
        return
    stamp = lower.get("updated_at")
    idx = cols.index(stamp) if stamp else None
    winner = b if idx is not None and (b[idx] or "") > (a[idx] or "") else a
    merged = dict(zip(cols, winner))
    for key in ("favorite", "muted"):
        if key in lower:
            c = lower[key]
            merged[c] = max(a[cols.index(c)] or 0, b[cols.index(c)] or 0)
    merged[sci] = new
    con.execute(f'DELETE FROM "{table}" WHERE "{sci}" IN (?, ?)', (old, new))
    con.execute(f'INSERT INTO "{table}" ({",".join(chr(34) + c + chr(34) for c in cols)}) '
                f'VALUES ({",".join("?" * len(cols))})', [merged[c] for c in cols])


def _rename(con: sqlite3.Connection, species_map: dict[str, str], names: dict[str, str],
            *, where: str = "", args: tuple = ()) -> dict[str, str]:
    changes: dict[str, str] = {}
    for old, new in species_map.items():
        con.execute(f"UPDATE detections SET Sci_Name=? WHERE Sci_Name=?{where}", (new, old, *args))
    pairs = con.execute(f"SELECT DISTINCT Sci_Name, Com_Name FROM detections WHERE 1=1{where}", args).fetchall()
    for sci, com in pairs:
        new_com = names.get(sci)
        if new_com and new_com != com:
            con.execute(f"UPDATE detections SET Com_Name=? WHERE Sci_Name=? AND Com_Name=?{where}",
                        (new_com, sci, com, *args))
            changes[com] = new_com
    return changes


def rename_species(db: Path, species_map: dict[str, str], names: dict[str, str]) -> dict[str, str]:
    """Give history the V3 scientific and common names; returns old -> new common names."""
    con = sqlite3.connect(db)
    try:
        with con:
            changes = _rename(con, species_map, names)
            for table, sci, com in _name_tables(con):
                if sci:
                    for old, new in species_map.items():
                        if table == "species_prefs":
                            _merge_prefs(con, table, sci, old, new)
                        else:
                            con.execute(f'UPDATE OR REPLACE "{table}" SET "{sci}"=? WHERE "{sci}"=?', (new, old))
                if sci and com:
                    for new_sci, new_com in names.items():
                        con.execute(f'UPDATE OR REPLACE "{table}" SET "{com}"=? WHERE "{sci}"=? AND "{com}"<>?',
                                    (new_com, new_sci, new_com))
                elif com:
                    for old, new in changes.items():
                        con.execute(f'UPDATE OR REPLACE "{table}" SET "{com}"=? WHERE "{com}"=?', (new, old))
        return changes
    finally:
        con.close()


def top_up(src: Path, dst: Path, species_map: dict[str, str], names: dict[str, str]) -> int:
    """Copy detections missing from `dst` (by Date, Time, File_Name), renamed the same way; returns rows added."""
    con = sqlite3.connect(Path(dst).resolve().as_uri(), uri=True)
    try:
        con.execute("ATTACH DATABASE ? AS legacy", (_readonly_uri(src),))
        with con:
            top = con.execute("SELECT COALESCE(MAX(rowid), 0) FROM main.detections").fetchone()[0]
            cur = con.execute(
                "INSERT INTO main.detections SELECT * FROM legacy.detections AS l WHERE NOT EXISTS ("
                "SELECT 1 FROM main.detections AS d WHERE d.Date=l.Date AND d.Time=l.Time AND d.File_Name=l.File_Name)")
            added = cur.rowcount
            if added:
                _rename(con, species_map, names, where=" AND rowid > ?", args=(top,))
        con.execute("DETACH DATABASE legacy")
        return added
    finally:
        con.close()


def merge_detections(src: Path, dst: Path) -> int:
    """Add rows of another V3 station's detections missing from `dst` (by Date, Time, Sci_Name).

    Both are already V3, so nothing is renamed. The source is opened read-only. Returns rows added.
    """
    con = sqlite3.connect(Path(dst).resolve().as_uri(), uri=True)
    try:
        con.execute("ATTACH DATABASE ? AS other", (_readonly_uri(src),))
        have = [c[1] for c in con.execute("PRAGMA main.table_info(detections)")]
        theirs = {c[1] for c in con.execute("PRAGMA other.table_info(detections)")}
        cols = ",".join(f'"{c}"' for c in have if c in theirs)
        with con:
            cur = con.execute(
                f"INSERT INTO main.detections ({cols}) SELECT {cols} FROM other.detections AS l WHERE NOT EXISTS ("
                "SELECT 1 FROM main.detections AS d WHERE d.Date=l.Date AND d.Time=l.Time AND d.Sci_Name=l.Sci_Name)")
            added = cur.rowcount
        con.execute("DETACH DATABASE other")
        return added
    finally:
        con.close()


def merge_station(*, merge_db: Path, merge_clips: Path, conf_path: Path) -> str:
    """Fold another V3 station's detections and clips into this station; returns a one-line summary."""
    from songbook.config import settings_from_text

    if not conf_path.is_file():
        raise FileNotFoundError(f"no station config at {conf_path} to merge into")
    if not Path(merge_db).is_file():
        raise FileNotFoundError(f"no database to merge at {merge_db}")
    data_dir = settings_from_text(conf_path.read_text(encoding="utf-8")).data_dir
    dst_db = data_dir / "songbook.db"
    if not dst_db.is_file():
        raise FileNotFoundError(f"no station database at {dst_db} to merge into")
    added = merge_detections(Path(merge_db), dst_db)
    linked, skipped = link_clips(Path(merge_clips), data_dir / "clips" / "By_Date", {})
    return f"added {added} rows; clips linked {linked}, skipped {skipped}"


def _subdirs(path: Path) -> list[Path]:
    """Real (non-symlink) directories directly inside path, sorted."""
    try:
        return sorted(p for p in path.iterdir() if p.is_dir() and not p.is_symlink())
    except OSError:
        return []


def _copy_atomically(src: Path, dest: Path) -> None:
    """Copy via a .part file so an interrupted copy never leaves a truncated clip at dest."""
    part = dest.with_name(dest.name + ".part")
    try:
        shutil.copyfile(src, part)
        os.replace(part, dest)
    except BaseException:
        part.unlink(missing_ok=True)
        raise


def link_clips(src_by_date: Path, dst_by_date: Path, renames: dict[str, str]) -> tuple[int, int]:
    """Hard-link legacy clips into the V3 tree; return (linked, skipped).

    Walks <date>/<folder>/<file> only. Folders follow the species renames; folders that
    map to the same new name merge. Legacy files are only read, and an existing
    destination file is skipped, never overwritten. Falls back to a copy when the two
    trees are on different filesystems or links are not permitted. Legacy keeps running
    (and pruning clips) while this runs: a clip or folder that disappears midway is
    skipped.
    """
    folder_map = {safe_name(old): safe_name(new) for old, new in renames.items()}
    linked = skipped = 0
    for date_dir in _subdirs(src_by_date):
        for folder in _subdirs(date_dir):
            out = dst_by_date / date_dir.name / folder_map.get(folder.name, folder.name)
            try:
                clips = sorted(folder.iterdir())
            except FileNotFoundError:
                skipped += 1
                continue
            for clip in clips:
                if clip.is_symlink() or not clip.is_file():
                    continue
                dest = out / clip.name
                if dest.exists() or dest.is_symlink():
                    skipped += 1
                    continue
                out.mkdir(parents=True, exist_ok=True)
                try:
                    os.link(clip, dest)
                except (FileExistsError, FileNotFoundError):
                    skipped += 1
                    continue
                except OSError as exc:
                    if exc.errno not in (errno.EXDEV, errno.EPERM):
                        raise
                    try:
                        _copy_atomically(clip, dest)
                    except FileNotFoundError:
                        skipped += 1
                        continue
                linked += 1
    return linked, skipped


def _write_beside(dest: Path, data: str | bytes, *, mode_from: Path | None = None) -> None:
    """Write `data` to a .part file next to `dest`, then rename it into place."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    try:
        if isinstance(data, str):
            part.write_text(data, encoding="utf-8")
        else:
            part.write_bytes(data)
        if mode_from is not None:
            shutil.copymode(mode_from, part)
        os.replace(part, dest)
    except BaseException:
        part.unlink(missing_ok=True)
        raise


def rewrite_species_list(text: str, species_map: dict[str, str], names: dict[str, str]) -> str:
    """Rewrite `Sci_Com` lines to V3 names; lines for species the model does not know stay as they are."""
    out = []
    for line in text.splitlines():
        sci, sep, _com = line.partition("_")
        new_sci = species_map.get(sci.strip(), sci.strip())
        if sep and new_sci in names:
            line = f"{new_sci}_{names[new_sci]}"
        out.append(line)
    return "\n".join(out) + ("\n" if text.endswith("\n") or not text else "")


def common_name_renames(src: Path, species_map: dict[str, str], names: dict[str, str]) -> dict[str, str]:
    """{old common name: V3 common name} for the species in a legacy database."""
    con = sqlite3.connect(_readonly_uri(src), uri=True)
    try:
        pairs = con.execute("SELECT DISTINCT Sci_Name, Com_Name FROM detections").fetchall()
    finally:
        con.close()
    renames = {}
    for sci, com in pairs:
        new_com = names.get(species_map.get(sci, sci))
        if new_com and new_com != com:
            renames[com] = new_com
    return renames


def _has_detections(db: Path) -> bool:
    if not db.is_file():
        return False
    con = sqlite3.connect(_readonly_uri(db), uri=True)
    try:
        return bool(con.execute("SELECT EXISTS(SELECT 1 FROM detections)").fetchone()[0])
    except sqlite3.OperationalError:  # no detections table yet
        return False
    finally:
        con.close()


def legacy_db_path(home: Path) -> Path:
    """The legacy station's birds.db: in BirdNET-Pi/station/scripts on stations installed after
    the station/ move, in BirdNET-Pi/scripts on older ones (where the new path links to it)."""
    candidates = [home / "BirdNET-Pi" / "station" / "scripts" / "birds.db",
                  home / "BirdNET-Pi" / "scripts" / "birds.db"]
    for path in candidates:
        if path.resolve().is_file():
            return path.resolve()
    raise FileNotFoundError(f"no legacy database at {candidates[0]} or {candidates[1]}")


def import_legacy(*, legacy_home: Path, birdnet_conf: Path, update_repo: str, conf_path: Path,
                  model_dir: Path, legacy_auth: Path, auth: Path, top_up_only: bool) -> str:
    """Bring a legacy station's data into the V3 data dir; returns a one-line summary.

    Reads the legacy home, never writes to it. Every destination file is written beside
    and renamed into place.
    """
    from songbook.config import settings_from_text
    from songbook.labels import localized_names

    home = Path(legacy_home)
    src_db = legacy_db_path(home)
    species_map = load_species_map(model_dir)

    existing = conf_path.read_text(encoding="utf-8") if conf_path.is_file() else ""
    data_dir = settings_from_text(existing).data_dir
    if top_up_only:
        if not existing:
            raise FileNotFoundError(f"no station config at {conf_path} to top up")
        settings = settings_from_text(existing)
    else:
        if _has_detections(data_dir / "songbook.db"):
            raise ValueError("songbook.db already has detections; use --top-up")
        conf_text = legacy_settings(Path(birdnet_conf).read_text(encoding="utf-8"),
                                    data_dir=data_dir, update_repo=update_repo)
        settings = settings_from_text(conf_text)
    names = localized_names(model_dir, settings.database_lang)

    data_dir.mkdir(parents=True, exist_ok=True)
    dst_db = data_dir / "songbook.db"
    if top_up_only:
        added = top_up(src_db, dst_db, species_map, names)
        renames = common_name_renames(src_db, species_map, names)
        summary = f"added {added} rows"
    else:
        part = dst_db.with_name(dst_db.name + ".part")
        part.unlink(missing_ok=True)
        try:
            rows = copy_database(src_db, part)
            renames = rename_species(part, species_map, names)
            for stale in ("-wal", "-shm"):
                dst_db.with_name(dst_db.name + stale).unlink(missing_ok=True)
            os.replace(part, dst_db)
        except BaseException:
            part.unlink(missing_ok=True)
            raise
        _write_beside(conf_path, conf_text)
        for lst in sorted((home / "BirdNET-Pi").glob("*_species_list.txt")):
            _write_beside(data_dir / "lists" / lst.name,
                          rewrite_species_list(lst.read_text(encoding="utf-8"), species_map, names))
        if Path(legacy_auth).is_file():
            _write_beside(Path(auth), Path(legacy_auth).read_bytes(), mode_from=Path(legacy_auth))
        summary = f"imported {rows} rows"
    linked, skipped = link_clips(home / "BirdSongs" / "Extracted" / "By_Date",
                                 data_dir / "clips" / "By_Date", renames)
    return f"{summary}; clips linked {linked}, skipped {skipped}"
