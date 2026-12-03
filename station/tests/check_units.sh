#!/usr/bin/env bash
# CI only (.github/workflows/station.yml): every unit file this release wrote
# into station/templates is the one systemd actually runs. A stale link in
# /etc/systemd/system wins over the one in /usr/lib and silently keeps an old
# unit -- with old paths -- running.
#
#   check_units.sh [file]   only units written after <file> was (an update)
source /etc/birdnet/birdnet.conf
templates=/home/${BIRDNET_USER}/BirdNET-Pi/station/templates
since=$1
failed=0
checked=0

for template in "$templates"/*.service "$templates"/*.timer "$templates"/*.mount; do
  [ -f "$template" ] || continue
  [ -n "$since" ] && [ ! "$template" -nt "$since" ] && continue
  unit=$(basename "$template")
  [ "$(systemctl show -P LoadState "$unit")" = loaded ] || continue
  fragment=$(systemctl show -P FragmentPath "$unit")
  checked=$((checked + 1))
  if [ "$(readlink -f "$fragment")" != "$(readlink -f "$template")" ]; then
    echo "$unit runs $fragment -> $(readlink -f "$fragment"), not $template." >&2
    failed=1
  fi
done

echo "Checked $checked units."
[ "$checked" -gt 0 ] || { echo "No units to check." >&2; exit 1; }
exit "$failed"
