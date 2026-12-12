#!/usr/bin/env bash
# Downloads the BirdNET+ V3.0 classifier and its labels from Zenodo (record
# 24362980, Apache 2.0) into station/model, checking each file's md5.
# A file that is already there with the right checksum is kept.
set -uo pipefail

MODEL_DIR=${MODEL_DIR:-"$(cd "$(dirname "$0")/../model" && pwd)"}
BASE_URL=${BASE_URL:-https://zenodo.org/records/24362980/files}

FILES=(
  "BirdNET+_V3.0_Global_12K_FP16_pruned.tflite a3575f46173acbe089cabe076b85998b"
  "BirdNET+_V3.0_Global_12K_Labels.csv bb25847af8a581e1382081382f01e762"
)

md5_of() {
  md5sum "$1" 2>/dev/null | cut -d' ' -f1
}

fetch() {
  local name=$1 sum=$2 target=$MODEL_DIR/$1
  if [ "$(md5_of "$target")" = "$sum" ]; then
    echo "$name is already in place"
    return 0
  fi
  echo "Downloading $name"
  tmp=$(mktemp "$MODEL_DIR/.download.XXXXXX") || return 1
  if ! curl -fL --retry 3 --connect-timeout 20 --max-time 1800 -sS -o "$tmp" "$BASE_URL/$name?download=1"; then
    rm -f "$tmp"
    echo "Could not download $name" >&2
    return 1
  fi
  if [ "$(md5_of "$tmp")" != "$sum" ]; then
    rm -f "$tmp"
    echo "$name did not match its checksum; not installed" >&2
    return 1
  fi
  chmod 644 "$tmp"
  mv -f "$tmp" "$target"
}

tmp=
trap 'rm -f "$tmp"' EXIT

status=0
for entry in "${FILES[@]}"; do
  # shellcheck disable=SC2086
  fetch $entry || status=1
done
exit $status
