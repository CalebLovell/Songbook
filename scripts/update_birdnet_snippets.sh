#!/usr/bin/env bash
# Stations on a release from before station/ run this exact path after checking
# out the next release. Keep it until no station can still be on one of those.
exec "$(dirname "$(readlink -f "$0")")/../station/scripts/update_birdnet_snippets.sh" "$@"
