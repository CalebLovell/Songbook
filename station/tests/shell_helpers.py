"""Find a bash to run the station's shell scripts with (Git Bash on Windows, never WSL)."""
from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Optional

STATION = Path(__file__).resolve().parent.parent
BIN = STATION / "bin"


def find_bash() -> Optional[str]:
    """Path of a usable bash, or None."""
    candidates = []
    found = shutil.which("bash")
    if found:
        candidates.append(found)
    if os.name == "nt":
        for root in (os.environ.get("ProgramFiles", r"C:\Program Files"), r"C:\Program Files"):
            candidates.append(str(Path(root) / "Git" / "bin" / "bash.exe"))
    for candidate in candidates:
        lowered = candidate.lower()
        # System32\bash.exe is WSL: a different filesystem, not what these tests mean.
        if os.name == "nt" and "system32" in lowered:
            continue
        if Path(candidate).is_file():
            return candidate
    return None


def bash_env(extra: Optional[dict] = None) -> dict:
    """Environment for running a script: no MSYS path rewriting of POSIX-looking arguments."""
    env = dict(os.environ)
    env["MSYS_NO_PATHCONV"] = "1"
    env["MSYS2_ARG_CONV_EXCL"] = "*"
    if extra:
        env.update(extra)
    return env


def posix(path: Path) -> str:
    """A path bash on any platform accepts (forward slashes)."""
    return Path(path).as_posix()
