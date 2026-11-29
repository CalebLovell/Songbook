#!/usr/bin/env bash
# Run as root by update_birdnet.sh once the code is on the new release: brings
# what lives outside the checkout in line with it. A failure rolls the update
# back. Safe to run again.
set -x
trap 'exit 1' SIGINT SIGHUP
source /etc/birdnet/birdnet.conf
USER=${BIRDNET_USER}
HOME=/home/${BIRDNET_USER}
REPO_DIR=$HOME/BirdNET-Pi
STATION_DIR=$REPO_DIR/station

sudo -u "$USER" "$REPO_DIR/birdnet/bin/pip3" install -q -r "$STATION_DIR/requirements.txt" || exit 1

# A station installed before the code moved into station/ keeps its database
# and labels in the old top-level folders. They never move: the new paths link
# to them, so an older release rolled back to still finds them where it left
# them.
link_data_from_before_station() {
  local name
  for name in birds.db disk_check_exclude.txt; do
    if [ -e "$REPO_DIR/scripts/$name" ] && [ ! -e "$STATION_DIR/scripts/$name" ] \
        && [ ! -L "$STATION_DIR/scripts/$name" ]; then
      sudo -u "$USER" ln -s "$REPO_DIR/scripts/$name" "$STATION_DIR/scripts/$name" || return 1
    fi
  done
  if [ -f "$REPO_DIR/model/labels.txt" ] && [ ! -e "$STATION_DIR/model/labels.txt" ]; then
    sudo -u "$USER" cp -p "$REPO_DIR/model/labels.txt" "$STATION_DIR/model/labels.txt" || return 1
  fi
}
link_data_from_before_station || exit 1

# Services, cron and the updater run the scripts from /usr/local/bin. Scripts
# deleted or moved since leave dangling links behind.
ln -sf "$STATION_DIR/scripts"/* /usr/local/bin/ || exit 1
find /usr/local/bin -maxdepth 1 -xtype l \
  \( -lname "$REPO_DIR/scripts/*" -o -lname "$STATION_DIR/scripts/*" \) -delete

# The old mDNS alias pinned the address the station had at boot; avahi already
# publishes the hostname and follows the address.
if [ -e /usr/lib/systemd/system/avahi-alias@.service ]; then
  systemctl stop 'avahi-alias@*.service'
  rm -f /etc/systemd/system/multi-user.target.wants/avahi-alias@*.service \
    /usr/lib/systemd/system/avahi-alias@.service "$REPO_DIR/templates/avahi-alias@.service"
fi

# The live stream and the custom recording schedule are gone.
for unit in livestream.service custom_recording.service; do
  if [ -e "/usr/lib/systemd/system/$unit" ]; then
    systemctl disable --now "$unit"
    rm -f "/usr/lib/systemd/system/$unit" "$REPO_DIR/templates/$unit"
  fi
done
if systemctl is-enabled --quiet icecast2.service 2>/dev/null; then
  systemctl disable --now icecast2.service
fi

[ -f "$STATION_DIR/templates/cleanup.cron" ] || exit 1
sed -i '/birdnet/,+1d' /etc/crontab
sed "s/\$USER/$USER/g" "$STATION_DIR/templates/cleanup.cron" >> /etc/crontab

# The web UI, its service and the update timer, so a release that changes their
# unit files gets them rewritten.
"$STATION_DIR/scripts/install_web_ui.sh" || exit 1

systemctl daemon-reload
"$STATION_DIR/scripts/restart_services.sh"
