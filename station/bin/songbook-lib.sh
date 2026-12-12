# shellcheck shell=bash
# Shared helpers for install.sh, songbook-system and songbook-update. Source it; it defines
# functions only (prefix sb_) and changes no shell options or traps.
#
# Functions report problems on stderr and return non-zero; callers decide whether to stop.
# Overrides (for tests): SONGBOOK_JSON_TOOL=jq|python picks the JSON back end.

# --- config ------------------------------------------------------------------------------------

# sb_conf_get FILE KEY: the last KEY=value in FILE, without a CR or surrounding double quotes.
# Prints nothing if FILE or KEY is missing.
sb_conf_get() {
    local file=$1 key=$2 line value=""
    [[ -r $file ]] || return 0
    while IFS= read -r line || [[ -n $line ]]; do
        if [[ $line =~ ^[[:space:]]*${key}[[:space:]]*=(.*)$ ]]; then
            value=${BASH_REMATCH[1]}
        fi
    done <"$file"
    value=${value%$'\r'}
    value=${value#\"}
    value=${value%\"}
    printf '%s' "$value"
}

# --- versions ----------------------------------------------------------------------------------

# sb_version_gt A B: true when release tag A (vX.Y.Z[-pre][+build]) is semver-greater than B.
# False when either isn't a release tag (a dev-<sha7> install, say).
sb_version_gt() {
    local re='^v([0-9]+)\.([0-9]+)\.([0-9]+)(-([0-9A-Za-z.-]+))?(\+[0-9A-Za-z.-]+)?$'
    local -a a b pa pb
    local i x y
    [[ $1 =~ $re ]] || return 1
    a=("${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}" "${BASH_REMATCH[5]}")
    [[ $2 =~ $re ]] || return 1
    b=("${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}" "${BASH_REMATCH[5]}")
    for i in 0 1 2; do
        ((10#${a[i]} > 10#${b[i]})) && return 0
        ((10#${a[i]} < 10#${b[i]})) && return 1
    done
    # Same X.Y.Z: a release outranks any pre-release of it.
    [[ -z ${a[3]} ]] && { [[ -n ${b[3]} ]]; return; }
    [[ -z ${b[3]} ]] && return 1
    # Two pre-releases: compare dot-separated identifiers; numbers numerically and below words.
    IFS=. read -ra pa <<<"${a[3]}"
    IFS=. read -ra pb <<<"${b[3]}"
    for ((i = 0; i < ${#pa[@]} && i < ${#pb[@]}; i++)); do
        x=${pa[i]} y=${pb[i]}
        [[ $x == "$y" ]] && continue
        if [[ $x =~ ^[0-9]+$ && $y =~ ^[0-9]+$ ]]; then
            ((10#$x > 10#$y))
            return
        fi
        [[ $x =~ ^[0-9]+$ ]] && return 1
        [[ $y =~ ^[0-9]+$ ]] && return 0
        [[ $x > $y ]]
        return
    done
    ((${#pa[@]} > ${#pb[@]}))
}

# sb_tidy_path PATH: collapse repeated slashes and drop a trailing one.
sb_tidy_path() {
    local p=$1
    while [[ $p == *//* ]]; do
        p=${p//\/\//\/}
    done
    [[ $p == / ]] || p=${p%/}
    printf '%s' "$p"
}

# --- JSON (jq when installed, else Python 3) -----------------------------------------------------

# Python does no file I/O here (bash redirects), so paths never cross into a native Windows
# Python in tests.
_SB_JSON_PY='
import json, sys
mode, args = sys.argv[1], sys.argv[2:]
raw = sys.stdin.buffer.read().decode("utf-8", "replace")
try:
    obj = json.loads(raw)
except ValueError:
    obj = None
if mode == "get":
    cur = obj
    for part in args[0].split("."):
        cur = cur.get(part) if isinstance(cur, dict) else None
    if cur is not None:
        out = cur if isinstance(cur, str) else json.dumps(cur)
        sys.stdout.buffer.write(out.encode("utf-8"))
else:
    if not isinstance(obj, dict):
        obj = {}
    for key, value in zip(args[0::2], args[1::2]):
        parts, cur = key.split("."), obj
        for part in parts[:-1]:
            if not isinstance(cur.get(part), dict):
                cur[part] = {}
            cur = cur[part]
        cur[parts[-1]] = value
    sys.stdout.buffer.write((json.dumps(obj, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
'

# Prints "jq" or the Python command to use; fails if there is neither.
_sb_json_backend() {
    local want=${SONGBOOK_JSON_TOOL:-} py
    if [[ $want != python ]] && command -v jq >/dev/null 2>&1; then
        echo jq
        return 0
    fi
    for py in python3 python; do
        # Checked by running it: a Windows "python3" can be a stub that only opens the Store.
        if command -v "$py" >/dev/null 2>&1 && "$py" -c 'import json' >/dev/null 2>&1; then
            echo "$py"
            return 0
        fi
    done
    echo "songbook: need jq or python3 to read and write JSON" >&2
    return 1
}

# sb_json_get FIELD < JSON: print a field (dots reach into objects); nothing if missing or invalid.
sb_json_get() {
    local field=$1 backend
    backend=$(_sb_json_backend) || return 1
    if [[ $backend == jq ]]; then
        jq -r --arg p "$field" \
            'getpath($p | split(".")) // empty | if type == "string" then . else tojson end' 2>/dev/null || true
    else
        "$backend" -I -c "$_SB_JSON_PY" get "$field" 2>/dev/null || true
    fi
}

# Read JSON on stdin, set KEY VALUE pairs (strings; dotted keys nest) and print the result.
# Input that isn't a JSON object counts as {}.
_sb_json_set() {
    local backend existing
    backend=$(_sb_json_backend) || return 1
    if [[ $backend == jq ]]; then
        existing=$(cat)
        jq -e 'type == "object"' >/dev/null 2>&1 <<<"$existing" || existing='{}'
        jq -n --argjson o "$existing" \
            '$o | reduce range(0; $ARGS.positional | length; 2) as $i
                (.; setpath($ARGS.positional[$i] | split("."); $ARGS.positional[$i + 1]))' \
            --args "$@"
    else
        "$backend" -I -c "$_SB_JSON_PY" set "$@"
    fi
}

# Write stdin to FILE atomically (temp file beside it, then rename), mode 644.
_sb_write_atomic() {
    local file=$1 tmp
    tmp=$(mktemp "$(dirname "$file")/.$(basename "$file").XXXXXX") || return 1
    if ! cat >"$tmp" || [[ ! -s $tmp ]]; then
        rm -f -- "$tmp"
        return 1
    fi
    chmod 644 "$tmp"
    mv -f -- "$tmp" "$file" || {
        rm -f -- "$tmp"
        return 1
    }
}

# sb_json_merge FILE KEY VALUE...: set the fields in FILE's JSON object, keeping the others.
sb_json_merge() {
    local file=$1 out
    shift
    out=$({ cat -- "$file" 2>/dev/null || true; } | _sb_json_set "$@") || return 1
    printf '%s\n' "$out" | _sb_write_atomic "$file"
}

# sb_json_write FILE KEY VALUE...: replace FILE with an object holding just these fields.
sb_json_write() {
    local file=$1 out
    shift
    out=$(printf '{}' | _sb_json_set "$@") || return 1
    printf '%s\n' "$out" | _sb_write_atomic "$file"
}

sb_now() {
    date -u +%Y-%m-%dT%H:%M:%SZ
}

# --- web UI releases (~/songbook-web) ----------------------------------------------------------

# sb_write_installed WEB VERSION COMMIT: record the installed web UI in WEB/installed.json.
sb_write_installed() {
    sb_json_write "$1/installed.json" version "$2" commit "$3" installedAt "$(sb_now)"
}

# sb_switch_current WEB VERSION: point WEB/current at releases/VERSION in one rename.
sb_switch_current() {
    local web=$1 version=$2 tmp
    [[ -d $web/releases/$version ]] || {
        echo "songbook: $web/releases/$version doesn't exist" >&2
        return 1
    }
    tmp=$web/.current.$$
    rm -f -- "$tmp"
    ln -sfn "releases/$version" "$tmp" || return 1
    mv -T -f -- "$tmp" "$web/current" || {
        rm -f -- "$tmp"
        return 1
    }
}

# sb_current_release WEB: the version WEB/current points at, or nothing.
sb_current_release() {
    local target
    target=$(readlink -- "$1/current" 2>/dev/null) || return 0
    target=${target%/}
    printf '%s' "${target##*/}"
}

# sb_install_bundle WEB VERSION URL SHA256: download a web UI bundle into WEB/releases/VERSION.
# Works in WEB/releases/VERSION.partial and renames only a checked, complete bundle (one with
# server/index.mjs) into place. A release folder that is already complete is kept as it is.
# Accepts a bundle with its files at the top or inside one folder.
sb_install_bundle() {
    local web=$1 version=$2 url=$3 sha=$4 dest partial bundle actual root
    dest=$web/releases/$version
    partial=$dest.partial
    if [[ -f $dest/server/index.mjs ]]; then
        echo "Web UI $version is already unpacked"
        return 0
    fi
    bundle=${url##*/}
    bundle=${bundle%%\?*}
    [[ $bundle =~ ^[A-Za-z0-9._-]+$ ]] || bundle=bundle.tar.gz
    rm -rf -- "$partial"
    mkdir -p -- "$partial/unpacked" || return 1
    # Redirect rather than -o: bash, not curl, then resolves the path.
    if ! curl -fsSL --retry 3 --connect-timeout 20 --max-time 1800 -- "$url" >"$partial/$bundle"; then
        echo "songbook: couldn't download $bundle" >&2
        rm -rf -- "$partial"
        return 1
    fi
    actual=$(sha256sum -- "$partial/$bundle" | cut -d' ' -f1)
    if [[ ${actual,,} != "${sha,,}" ]]; then
        echo "songbook: $bundle failed its SHA-256 check" >&2
        rm -rf -- "$partial"
        return 1
    fi
    # From stdin: GNU tar would read a "C:/..." file name (Windows tests) as host:path.
    if ! tar -xzf - -C "$partial/unpacked" --no-same-owner <"$partial/$bundle"; then
        echo "songbook: couldn't unpack $bundle" >&2
        rm -rf -- "$partial"
        return 1
    fi
    if [[ -f $partial/unpacked/server/index.mjs ]]; then
        root=$partial/unpacked
    else
        root=$(find "$partial/unpacked" -mindepth 3 -maxdepth 3 -path '*/server/index.mjs' -printf '%h\n' |
            head -n 1)
        root=${root%/server}
    fi
    if [[ -z $root || ! -f $root/server/index.mjs ]]; then
        echo "songbook: $bundle has no server/index.mjs" >&2
        rm -rf -- "$partial"
        return 1
    fi
    rm -rf -- "$dest"
    mv -- "$root" "$dest" || {
        rm -rf -- "$partial"
        return 1
    }
    rm -rf -- "$partial"
    echo "Web UI $version unpacked"
}

# --- lock ----------------------------------------------------------------------------------------

# sb_lock PATH: take an exclusive lock for this process without waiting. Returns 0 when taken,
# 1 when another process holds it, 2 when the lock can't be opened or created at all.
# Uses flock on fd 9 where available (released when the process exits). Otherwise a PATH.d
# folder holding the owner's pid; a folder whose owner is gone is taken over. sb_unlock frees it.
sb_lock() {
    local lock=$1 dir pid
    if command -v flock >/dev/null 2>&1; then
        # >> so opening never truncates or recreates the file another process has locked.
        { exec 9>>"$lock"; } 2>/dev/null || return 2
        flock -n 9 || return 1
        return 0
    fi
    dir=$lock.d
    [[ -d $(dirname -- "$lock") && -w $(dirname -- "$lock") ]] || return 2
    if mkdir -- "$dir" 2>/dev/null; then
        echo "$$" >"$dir/pid" || return 2
        return 0
    fi
    [[ -d $dir ]] || return 2
    pid=$(cat -- "$dir/pid" 2>/dev/null || true)
    if [[ $pid =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
        return 1
    fi
    # The owner is gone (or died before writing its pid): take the lock over.
    rm -rf -- "$dir"
    mkdir -- "$dir" 2>/dev/null || return 1
    echo "$$" >"$dir/pid" || return 2
}

sb_unlock() {
    local dir=$1.d
    if [[ -d $dir && $(cat -- "$dir/pid" 2>/dev/null) == "$$" ]]; then
        rm -rf -- "$dir"
    fi
}

# --- Python packages -------------------------------------------------------------------------------

# sb_pip PYTHON ARGS...: run PYTHON -m pip ARGS with a TMPDIR big enough for wheels (a small
# tmpfs /tmp can't hold them; then a folder under ~/.cache is used and removed afterwards).
sb_pip() {
    local py=$1 fstype tmp_kb scratch="" rc=0
    shift
    fstype=$(findmnt -n -o FSTYPE /tmp 2>/dev/null || true)
    tmp_kb=$(df -Pk /tmp 2>/dev/null | awk 'NR == 2 {print $4}')
    if [[ $fstype == tmpfs && ${tmp_kb:-0} -lt 1048576 ]]; then
        scratch=$HOME/.cache/songbook-pip-tmp
        mkdir -p -- "$scratch" || return 1
    fi
    TMPDIR=${scratch:-${TMPDIR:-/tmp}} "$py" -m pip "$@" || rc=$?
    [[ -z $scratch ]] || rm -rf -- "$scratch"
    return "$rc"
}
