#!/usr/bin/env bash
# Install a Songbook station on a Raspberry Pi (64-bit Raspberry Pi OS) or similar Debian machine.
#
#   curl -fsSL https://raw.githubusercontent.com/CalebLovell/Songbook/main/install.sh | bash
#
# Run it as your normal user (not root); it uses sudo where needed. Re-running it is safe: the
# checkout is updated, an existing config and data are kept.
#
# Environment:
#   SONGBOOK_REPO  GitHub owner/name to install from (default CalebLovell/Songbook)
#   SONGBOOK_REF   branch, tag or full commit SHA (default: the latest release, else main)
#   SONGBOOK_CI=1  automated test run: skip the hostname, Wi-Fi, password and reboot steps
set -Eeuo pipefail

REPO=${SONGBOOK_REPO:-CalebLovell/Songbook}
REF=${SONGBOOK_REF:-}
CI_MODE=${SONGBOOK_CI:-0}
SRC=$HOME/songbook
DATA=$HOME/songbook-data
WEB=$HOME/songbook-web
CONF_DIR=/etc/songbook
CONF=$CONF_DIR/songbook.conf
NODE_DIR=/opt/songbook-node
APT_PACKAGES=(git curl jq ca-certificates python3-venv python3-pip alsa-utils ffmpeg sqlite3
    avahi-daemon avahi-utils libsndfile1 xz-utils)

STEP="starting"
CLEANUP_PATHS=()

say() { printf '\n==> %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
die() {
    printf '\nSongbook install stopped (%s): %s\n' "$STEP" "$*" >&2
    exit 1
}
step() {
    STEP=$1
    say "$1"
}
ci() { [[ $CI_MODE == 1 ]]; }

cleanup() {
    local p
    for p in "${CLEANUP_PATHS[@]}"; do
        rm -rf -- "$p"
    done
}
on_error() {
    ((BASH_SUBSHELL == 0)) || return 0
    printf '\nSongbook install stopped (%s): a command failed (line %s). Fix the problem above and run the installer again.\n' \
        "$STEP" "$1" >&2
}
trap cleanup EXIT
trap 'on_error $LINENO' ERR

# 1 ---------------------------------------------------------------------------------------------
check_requirements() {
    step "Checking this machine"
    local problems=() bits
    if [[ $EUID -eq 0 ]]; then
        problems+=("You're running as root. Run the installer as your normal user (without sudo); it asks for sudo itself.")
    fi
    bits=$(getconf LONG_BIT 2>/dev/null || echo "?")
    if [[ $bits != 64 ]]; then
        problems+=("This is a ${bits}-bit system. Songbook needs a 64-bit OS: flash Raspberry Pi OS (64-bit) and start again.")
    fi
    if ! command -v python3 >/dev/null 2>&1; then
        problems+=("Python 3 isn't installed. Install it with: sudo apt-get install python3")
    elif ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then
        problems+=("Python $(python3 -c 'import platform; print(platform.python_version())') is too old; Songbook needs 3.11 or newer (Raspberry Pi OS Bookworm or later).")
    fi
    if [[ $EUID -ne 0 ]] && ! sudo -n true 2>/dev/null; then
        problems+=("sudo asks for a password. Allow passwordless sudo for $(id -un) (the default on Raspberry Pi OS), e.g.: echo '$(id -un) ALL=(ALL) NOPASSWD: ALL' | sudo tee /etc/sudoers.d/010_$(id -un)-nopasswd")
    fi
    if ((${#problems[@]})); then
        printf '\nThis machine is not ready for Songbook:\n' >&2
        printf '  - %s\n' "${problems[@]}" >&2
        exit 1
    fi
    info "OK: $(id -un), $(uname -m), Python $(python3 -c 'import platform; print(platform.python_version())')"
}

# 2 ---------------------------------------------------------------------------------------------
install_packages() {
    step "Installing system packages"
    sudo apt-get update
    sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y "${APT_PACKAGES[@]}"
}

resolve_ref() {
    if [[ -n $REF ]]; then
        return
    fi
    REF=$(curl -fsSL --max-time 20 "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null |
        jq -r '.tag_name // empty' 2>/dev/null || true)
    REF=${REF:-main}
}

# 3 ---------------------------------------------------------------------------------------------
same_repo() {
    # Accept https and ssh remotes, with or without .git.
    local url=${1%.git}
    url=${url%/}
    [[ ${url,,} == *"github.com/${REPO,,}" || ${url,,} == *"github.com:${REPO,,}" ]]
}

get_code() {
    resolve_ref
    step "Getting Songbook ($REPO at $REF)"
    if [[ -d $SRC/.git ]]; then
        local origin
        origin=$(git -C "$SRC" remote get-url origin 2>/dev/null || true)
        same_repo "$origin" || die "$SRC is a checkout of '$origin', not $REPO. Move it away and run the installer again."
    elif [[ -e $SRC ]]; then
        die "$SRC exists but isn't a Songbook checkout. Move it away and run the installer again."
    else
        git init -q "$SRC"
        git -C "$SRC" remote add origin "https://github.com/$REPO.git"
    fi
    # Fetching the ref itself works for branches, tags and full commit SHAs alike.
    git -C "$SRC" fetch -q --depth 1 origin "$REF" ||
        die "couldn't fetch '$REF' from $REPO (a commit needs its full 40-character SHA)"
    git -C "$SRC" checkout -q --detach FETCH_HEAD ||
        die "couldn't check out '$REF' in $SRC; local changes there? (git -C $SRC status)"
    if [[ ! -x $SRC/station/bin/songbook-system || ! -f $SRC/station/bin/songbook-lib.sh ]]; then
        die "'$REF' predates the Songbook station rewrite (no station/bin/songbook-system). Set SONGBOOK_REF to a newer branch, tag or commit."
    fi
    # Helpers shared with the updater. Only now: under curl | bash there is nothing to source
    # until the checkout exists.
    # shellcheck source=station/bin/songbook-lib.sh
    source "$SRC/station/bin/songbook-lib.sh"
    info "Checked out $(git -C "$SRC" rev-parse --short=7 HEAD)"
}

# 4 ---------------------------------------------------------------------------------------------
python_env() {
    step "Setting up Python"
    if [[ ! -x $SRC/.venv/bin/python ]]; then
        python3 -m venv "$SRC/.venv"
    fi
    sb_pip "$SRC/.venv/bin/python" install -q --upgrade pip || die "couldn't upgrade pip"
    sb_pip "$SRC/.venv/bin/python" install -q -r "$SRC/station/requirements.txt" ||
        die "couldn't install the Python packages"
}

# 5 ---------------------------------------------------------------------------------------------
models() {
    step "Checking the BirdNET+ V3.0 model"
    "$SRC/station/bin/songbook-models"
}

# 6 ---------------------------------------------------------------------------------------------
LOCATION_JSON=""

locate() {
    LOCATION_JSON=$(curl -fsS --max-time 10 http://ip-api.com/json 2>/dev/null || true)
    if [[ -n $LOCATION_JSON ]] && [[ $(jq -r '.status // empty' <<<"$LOCATION_JSON" 2>/dev/null) == success ]]; then
        return 0
    fi
    LOCATION_JSON=""
    return 1
}

# DATA_DIR from an existing config (quotes, CR and repeated slashes removed), or nothing.
config_data_dir() {
    local value
    value=$(sb_conf_get "$CONF" DATA_DIR)
    [[ -z $value ]] || sb_tidy_path "$value"
}

write_config() {
    step "Writing settings"
    sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 755 "$CONF_DIR"
    if [[ -e $CONF ]]; then
        # Re-run: keep every setting, and use the data folder this station already has.
        local existing
        existing=$(config_data_dir)
        if [[ -n $existing ]]; then
            [[ $existing == /* ]] || die "DATA_DIR in $CONF ('$existing') isn't an absolute path; fix it and run again"
            DATA=$existing
        fi
        info "Keeping the existing $CONF (data in $DATA)"
        return
    fi

    local lat=0 lon=0 place="" tz="" current_tz tmp auto=0
    # Only a release install updates itself: a branch or commit install has no release line to
    # follow, and the latest release could be older than what it runs.
    if release_matches "$(git -C "$SRC" rev-parse HEAD)"; then
        auto=1
    fi
    if locate; then
        lat=$(LC_ALL=C printf '%.4f' "$(jq -r '.lat' <<<"$LOCATION_JSON")")
        lon=$(LC_ALL=C printf '%.4f' "$(jq -r '.lon' <<<"$LOCATION_JSON")")
        # Quotes and backslashes would break the quoted config value.
        # shellcheck disable=SC1003
        place=$(jq -r '[.city, .regionName, .country] | map(select(. != null and . != "")) | join(", ")' \
            <<<"$LOCATION_JSON" | tr -d '"\\')
        tz=$(jq -r '.timezone // empty' <<<"$LOCATION_JSON")
    fi

    tmp=$(mktemp "$CONF_DIR/.songbook.conf.XXXXXX")
    CLEANUP_PATHS+=("$tmp")
    cat >"$tmp" <<EOF
# Songbook station settings. The web UI's Settings page edits this file; you can too
# (KEY=value, one per line). Restart songbook.service after editing by hand.
SITE_NAME="Songbook Station"
LATITUDE=$lat
LONGITUDE=$lon
LOCATION_SOURCE=ip
LOCATION_PLACE="$place"
MODEL=BirdNET+_V3.0_Global_12K_FP16_pruned
SF_THRESH=0.03
LOCATION_FILTER=1
RARE_SPECIES_CHECK=1
CONFIDENCE=0.7
SENSITIVITY=1.25
OVERLAP=0.0
PRIVACY_THRESHOLD=0
RECORDING_LENGTH=15
EXTRACTION_LENGTH=
CHANNELS=2
REC_CARD=default
RTSP_STREAM=
DATABASE_LANG=en
FULL_DISK=purge
PURGE_THRESHOLD=95
PURGE_KEEP_PER_SPECIES=10
DATA_DIR=$DATA
AUTOMATIC_UPDATE=$auto
UPDATE_REPO=$REPO
EOF
    chmod 664 "$tmp"
    mv -f -- "$tmp" "$CONF"
    ((auto)) || info "$REF isn't a release: automatic updates are off (AUTOMATIC_UPDATE=0)"
    if [[ -n $place ]]; then
        info "Location from this network: $place ($lat, $lon)"
    else
        info "Couldn't guess the location; set it in the web UI's Settings."
    fi

    current_tz=$(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || true)
    case $current_tz in
        "" | UTC | Etc/UTC | Europe/London)
            if [[ -n $tz && $tz != "$current_tz" && -e /usr/share/zoneinfo/$tz ]]; then
                sudo timedatectl set-timezone "$tz"
                echo "$tz" | sudo tee /etc/timezone >/dev/null
                info "Time zone set to $tz"
            fi
            ;;
    esac
}

# 7 ---------------------------------------------------------------------------------------------
data_folders() {
    step "Creating the data folders"
    mkdir -p "$DATA"/{incoming,clips/By_Date,lists,backups}
    (cd "$SRC/station" && SONGBOOK_CONF=$CONF "$SRC/.venv/bin/python" -m songbook labels)
}

# 8 ---------------------------------------------------------------------------------------------
# True if NAME.local is free on the network or already this machine.
name_is_ours_or_free() {
    local name=$1 answer ip
    answer=$(timeout 3 avahi-resolve -4 -n "$name.local" 2>/dev/null || true)
    [[ -z $answer ]] && return 0
    [[ $(hostname) == "$name" ]] && return 0
    ip=$(awk '{print $2}' <<<"$answer")
    [[ -n $ip ]] && [[ " $(hostname -I 2>/dev/null) " == *" $ip "* ]]
}

# set_hosts_name NAMES: the 127.0.1.1 line of /etc/hosts lists NAMES.
set_hosts_name() {
    if grep -q '^127\.0\.1\.1[[:space:]]' /etc/hosts; then
        sudo sed -i --follow-symlinks "s/^127\.0\.1\.1[[:space:]].*/127.0.1.1\t$1/" /etc/hosts
    else
        printf '127.0.1.1\t%s\n' "$1" | sudo tee -a /etc/hosts >/dev/null
    fi
}

set_hostname() {
    step "Naming this station"
    local name="" n
    sudo systemctl enable --now avahi-daemon >/dev/null 2>&1 || true
    for n in "" $(seq 2 20); do
        if name_is_ours_or_free "songbook${n:+-$n}"; then
            name=songbook${n:+-$n}
            break
        fi
    done
    [[ -n $name ]] || die "songbook, songbook-2 … songbook-20 are all taken on this network"
    # Until the rename, /etc/hosts lists the old name beside the new one, so both resolve
    # (otherwise sudo warns "unable to resolve host" and waits on DNS).
    set_hosts_name "$name $(hostname)"
    if [[ -f /boot/firmware/user-data ]] && grep -q '^hostname:' /boot/firmware/user-data; then
        sudo sed -i --follow-symlinks "s/^hostname:.*/hostname: $name/" /boot/firmware/user-data
    fi
    if [[ $(hostname) != "$name" ]]; then
        sudo hostnamectl set-hostname "$name"
    fi
    set_hosts_name "$name"
    sudo systemctl enable avahi-daemon >/dev/null
    sudo systemctl restart avahi-daemon
    info "This station is $name.local"
}

# 9 ---------------------------------------------------------------------------------------------
wifi_power_saving_off() {
    step "Turning Wi-Fi power saving off"
    if [[ -d /etc/NetworkManager ]]; then
        sudo install -d -m 755 /etc/NetworkManager/conf.d
        printf '[connection]\nwifi.powersave = 2\n' |
            sudo tee /etc/NetworkManager/conf.d/songbook-wifi-powersave.conf >/dev/null
        info "Done (takes effect after the reboot)"
    else
        info "NetworkManager isn't used here; nothing to change"
    fi
}

# 9b: a station has no screen, so give the graphics chip the least memory (16 MB, from 76) and turn
# the display driver off, which also stops it reserving a 512 MB memory pool. About 60 MB more for
# the station on a 1 GB Pi. A display for Songbook is a separate device that reads the web UI.
graphics_memory_off() {
    step "Freeing the graphics memory (a station has no screen)"
    local cfg=${BOOT_CONFIG:-/boot/firmware/config.txt}
    if [[ ! -f $cfg ]]; then
        info "No $cfg here; nothing to change"
        return
    fi
    sudo sed -i --follow-symlinks 's/^dtoverlay=vc4-kms-v3d/# Songbook: no screen. &/' "$cfg"
    if grep -q '^gpu_mem=' "$cfg"; then
        sudo sed -i --follow-symlinks 's/^gpu_mem=.*/gpu_mem=16/' "$cfg"
    else
        printf '\n[all]\n# Songbook: no screen, so the graphics chip needs little memory\ngpu_mem=16\n' |
            sudo tee -a "$cfg" >/dev/null
    fi
    info "Done (takes effect after the reboot)"
}

# 10 --------------------------------------------------------------------------------------------
services() {
    step "Installing the Songbook services"
    "$SRC/station/bin/songbook-system" --user "$(id -un)" --home "$HOME" --data-dir "$DATA"
}

# 11 --------------------------------------------------------------------------------------------
node_runtime() {
    step "Installing Node 22"
    local version="" arch base sums line file sha tmp
    if [[ -x $NODE_DIR/bin/node ]]; then
        version=$("$NODE_DIR/bin/node" --version 2>/dev/null || true)
    fi
    if [[ $version == v22.* ]]; then
        info "Node $version already installed"
        return
    fi
    case $(uname -m) in
        aarch64 | arm64) arch=arm64 ;;
        x86_64 | amd64) arch=x64 ;;
        *) die "no Node 22 build for $(uname -m)" ;;
    esac
    base=https://nodejs.org/dist/latest-v22.x
    tmp=$(mktemp -d)
    CLEANUP_PATHS+=("$tmp")
    sums=$(curl -fsSL --retry 3 --max-time 60 "$base/SHASUMS256.txt") || die "couldn't reach nodejs.org"
    line=$(grep -E "  node-v22\.[0-9.]+-linux-$arch\.tar\.xz$" <<<"$sums" | head -n 1 || true)
    [[ -n $line ]] || die "nodejs.org lists no Node 22 build for linux-$arch"
    sha=${line%% *}
    file=${line##* }
    curl -fL --retry 3 --connect-timeout 20 --max-time 1800 -sS -o "$tmp/$file" "$base/$file" ||
        die "couldn't download $file"
    [[ $(sha256sum "$tmp/$file" | cut -d' ' -f1) == "$sha" ]] || die "$file failed its SHA-256 check"
    sudo rm -rf -- "$NODE_DIR.new"
    sudo mkdir -p "$NODE_DIR.new"
    sudo tar -xJf "$tmp/$file" -C "$NODE_DIR.new" --strip-components=1 --no-same-owner
    sudo rm -rf -- "$NODE_DIR"
    sudo mv -- "$NODE_DIR.new" "$NODE_DIR"
    info "Installed $("$NODE_DIR/bin/node" --version)"
}

# 12 --------------------------------------------------------------------------------------------
# Point ~/songbook-web/current at releases/VERSION and record it in installed.json.
activate_web_ui() {
    local version=$1 commit=$2
    sb_switch_current "$WEB" "$version" || die "couldn't point $WEB/current at $version"
    sb_write_installed "$WEB" "$version" "$commit" || die "couldn't write $WEB/installed.json"
    info "Web UI $version is installed"
}

# True (and RELEASE_JSON set) when REF is a release tag whose release.json names exactly this
# commit. Only checks: it may return 1, so it must not do any installing.
RELEASE_JSON=""
release_matches() {
    local commit=$1 json
    [[ $REF =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1
    json=$(curl -fsSL --retry 3 --max-time 60 "https://github.com/$REPO/releases/download/$REF/release.json" \
        2>/dev/null) || return 1
    [[ $(sb_json_get commit <<<"$json") == "$commit" ]] || return 1
    [[ $(sb_json_get version <<<"$json") == "$REF" ]] || return 1
    [[ $(sb_json_get bundle <<<"$json") =~ ^[A-Za-z0-9._-]+$ ]] || return 1
    [[ $(sb_json_get sha256 <<<"$json") =~ ^[0-9a-fA-F]{64}$ ]] || return 1
    RELEASE_JSON=$json
}

# Install the bundle release_matches found (download, SHA-256 check, unpack; shared with the updater).
web_ui_from_release() {
    local commit=$1 bundle sha version
    version=$(sb_json_get version <<<"$RELEASE_JSON")
    bundle=$(sb_json_get bundle <<<"$RELEASE_JSON")
    sha=$(sb_json_get sha256 <<<"$RELEASE_JSON")
    info "Downloading the $version web UI bundle"
    sb_install_bundle "$WEB" "$version" "https://github.com/$REPO/releases/download/$REF/$bundle" "$sha" ||
        die "couldn't install the $version web UI bundle"
    activate_web_ui "$version" "$commit"
}

web_ui_from_source() {
    local commit=$1 version=dev-${1:0:7} dest
    info "Building the web UI from source ($version); this takes a while"
    (
        cd "$SRC/web-ui"
        export PATH=$NODE_DIR/bin:$PATH
        npm ci --no-audit --no-fund
        VITE_SONGBOOK_VERSION=$version npm run build
    )
    [[ -f $SRC/web-ui/.output/server/index.mjs ]] || die "the web UI build produced no .output/server/index.mjs"
    mkdir -p "$WEB/releases"
    dest=$WEB/releases/$version
    rm -rf -- "$dest"
    mkdir -p "$dest"
    cp -a "$SRC/web-ui/.output/." "$dest/"
    cp -a "$SRC/web-ui/voice-check" "$dest/voice-check"
    echo "$version" >"$dest/VERSION"
    activate_web_ui "$version" "$commit"
}

web_ui() {
    step "Installing the web UI"
    local commit
    commit=$(git -C "$SRC" rev-parse HEAD)
    mkdir -p "$WEB"
    if release_matches "$commit"; then
        web_ui_from_release "$commit"
    else
        web_ui_from_source "$commit"
    fi
}

# 13 --------------------------------------------------------------------------------------------
password() {
    step "Web UI password"
    local tries
    if { : </dev/tty; } 2>/dev/null; then
        for tries in 1 2 3; do
            if "$SRC/station/bin/songbook-password"; then
                return
            fi
            ((tries < 3)) && info "Let's try that again."
        done
        info "No password set. Set it later with: $SRC/station/bin/songbook-password"
    else
        info "No terminal attached. Set the password later with: $SRC/station/bin/songbook-password"
    fi
}

# 14 --------------------------------------------------------------------------------------------
finish() {
    step "Done"
    local name ip place
    name=$(hostname)
    ip=$(hostname -I 2>/dev/null | awk '{print $1}')
    place=$(sed -n 's/^LOCATION_PLACE=//p' "$CONF" | tr -d '"')
    echo
    echo "Songbook is installed. After the restart, open:"
    echo "    http://$name.local"
    [[ -n $ip ]] && echo "    http://$ip"
    echo
    if [[ -n $place ]]; then
        echo "Location: $place. If that's wrong, correct it in the web UI under Settings."
    else
        echo "Location: unknown. Set it in the web UI under Settings so the right species are expected."
    fi
    if ci; then
        echo "(SONGBOOK_CI=1: not rebooting)"
        return
    fi
    echo
    local i
    for i in 10 9 8 7 6 5 4 3 2 1; do
        printf '\rRestarting in %2d s (Ctrl-C to cancel and restart later yourself) ' "$i"
        sleep 1
    done
    echo
    sudo reboot
}

main() {
    check_requirements
    install_packages
    get_code
    python_env
    models
    write_config
    data_folders
    if ci; then
        info "SONGBOOK_CI=1: skipping the hostname and Wi-Fi steps"
    else
        set_hostname
        wifi_power_saving_off
        graphics_memory_off
    fi
    services
    node_runtime
    web_ui
    if ci; then
        info "SONGBOOK_CI=1: skipping the password prompt"
    else
        password
    fi
    finish
}

# Everything is in functions so a partly downloaded script never runs half its steps.
main "$@"
