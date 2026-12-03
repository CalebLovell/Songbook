#!/usr/bin/env bash
# CI only (.github/workflows/station.yml): updates the station installed on this
# machine to a commit the way its own updater would. It runs the apply() from
# the update_birdnet.sh the station already has, so a station on an old release
# takes the same steps it takes in the field; only the GitHub download is
# skipped, with the bundle coming from package_release.sh's dist/ instead.
#
#   sudo update_station.sh <commit> <dist-dir>
source /etc/birdnet/birdnet.conf
USER=${BIRDNET_USER}
HOME=/home/${BIRDNET_USER}
commit=$1
dist=$2

updater=$(readlink -f /usr/local/bin/update_birdnet.sh)
source "$(dirname "$updater")/release_helpers.sh"
WEB_UI_SERVICE=birdnet_web_ui.service
eval "$(grep -m 1 '^my_dir=' "$updater")"
eval "$(sed -n '/^apply() {/,/^}/p' "$updater")"
declare -F apply > /dev/null || { echo "No apply() in $updater." >&2; exit 1; }

version=$(jq -r .version "$dist/release.json")
target=$WEB_RELEASES/$version
mkdir -p "$target"
tar -xzf "$dist/$(jq -r .bundle "$dist/release.json")" -C "$target"
chown -R "$USER:$USER" "$WEB_HOME"

if ! apply "$commit" "$version"; then
  echo "Updating to $commit failed." >&2
  exit 1
fi
write_installed "$version" "$commit"
echo "Updated to $commit."
