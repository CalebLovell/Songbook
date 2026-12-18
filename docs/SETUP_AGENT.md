# Setting up a Songbook station: instructions for AI assistants

You are helping a person turn a Raspberry Pi into a Songbook station from scratch. You work from
their Linux computer, with a shell and a terminal they can see and type into. Instructions for
people doing this themselves are in [SETUP_MANUAL.md](SETUP_MANUAL.md).

Steps 1–4 were last run end to end in November 2026 with Raspberry Pi OS Lite (64-bit, Trixie),
on a Raspberry Pi 3B+ and on Pi 4s with 1 GB and 2 GB, using KTMicro and Nuvoton USB microphones.
The installer in step 5 (`install.sh`) needs a 64-bit OS with Python 3.11 or newer.

## Rules

- **The person types every secret.** Wi-Fi password, their computer's sudo password and the web UI
  password are typed by them, at a prompt in a terminal they can see. Never ask for a secret in chat,
  put one in a command line, or type one yourself.
- **The person handles the hardware.** Assembling, moving the card, plugging in and powering on.
  Tell them exactly what to do, then wait for them to say it's done.
- **Confirm before erasing.** Show the card you found (name, size, contents) and get a yes before
  writing to it. The flashing tool asks again at the terminal.
- **Check each step before the next.** Every step below says what success looks like. If it
  doesn't match, stop and go to [When something is wrong](#when-something-is-wrong).
- Run long commands in the background and wait for them to finish; don't poll in a tight loop.

## Before you start, ask the person

1. **Which Pi?** 4B or 3B+ (a 5 should work but is untested). A 3B+ can only use 2.4 GHz Wi-Fi.
2. **Wi-Fi or Ethernet?** For Wi-Fi, the network name and country code. You can read the name
   their computer is on with `nmcli -t -f active,ssid dev wifi | grep '^yes'`.
3. **A hostname** for the first boot: lowercase letters, digits and hyphens, unique on their
   network. The installer later renames the Pi `songbook` (or `songbook-2` and so on), so the
   station ends up at `http://songbook.local`.
4. **Is the microSD card in this computer's reader?**

Read the rest from the computer: user (`$USER`), time zone
(`timedatectl show --value -p Timezone`), and an SSH key (`ls ~/.ssh/*.pub`). If there is no key,
make one with `ssh-keygen -t ed25519` after telling them.

## 1. Find the card

```bash
lsblk -o NAME,SIZE,TYPE,TRAN,RM,MODEL,MOUNTPOINTS
```

The card is usually `mmcblk0` (built-in reader) or `sdX` with `TRAN` `usb`, 8–256 GB. Look at what
is on it (`ls` its mount point) and tell the person: "/dev/mmcblk0, 32 GB, empty. Erase it?"
Continue only on a clear yes.

## 2. Write the card

Run the flashing tool **in a terminal the person can type into**, not a hidden shell, from the
repository root:

```bash
station/tools/flash_sd_card.sh --device /dev/mmcblk0 --hostname songbook --wifi "Network name" --country US
```

Leave out `--wifi` and `--country` for Ethernet. The tool downloads the newest Raspberry Pi OS
Lite (64-bit), checks it against the published sha256, and caches it in `~/.cache/songbook`. Then
the person types, in order: the Wi-Fi password, `yes` to erase, and their sudo password.

**Success:** it ends with "The card is ready." Writing takes 2–5 minutes.

## 3. First boot

Tell the person:

1. If the Pi goes in a case with a fan, connect the fan to the **3.3 V** pins: red to pin 1, black
   to pin 6. Stick on the heatsinks, peeling their film first.
2. Put the card in the Pi and **plug in the USB microphone** (any port).
3. Connect power.

Wait for it to answer, for up to 10 minutes:

```bash
until ssh -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=accept-new <user>@<hostname>.local true; do sleep 15; done
```

**Success:** SSH connects, usually within 2–4 minutes of power-on. It reboots once by itself.

If nothing answers after 10 minutes, first ask whether the Pi is actually powered and what its
LEDs do. Then see [The Pi never appears](#the-pi-never-appears).

## 4. Check the Pi before installing

```bash
ssh <user>@<hostname>.local 'uname -m; grep VERSION_CODENAME /etc/os-release; sudo -n true && echo sudo-ok; free -m | head -2; df -h / | tail -1; arecord -l'
```

**Success:**
- `aarch64`, `VERSION_CODENAME=trixie` and `sudo-ok`.
- At least 1 GB of free disk.
- `arecord -l` lists a capture device, the microphone. If none is listed, ask the person to reseat
  the mic before installing.

## 5. Install

Run this **in a terminal the person can type into**, because it asks them for the web UI password:

```bash
ssh -t <user>@<hostname>.local 'curl -fsSL https://raw.githubusercontent.com/CalebLovell/Songbook/main/install.sh | bash'
```

Tell the person that near the end it asks for a password for the web UI's Station, Settings,
Review and Species Filter pages, twice, that the prompt shows nothing as they type, and to check
Caps Lock.

The installer puts the code in `~/songbook` (with its Python environment in `~/songbook/.venv`),
with the BirdNET+ V3.0 model in `~/songbook/station/model`, writes the settings to
`/etc/songbook/songbook.conf`, keeps recordings, clips and the database (`songbook.db`) in
`~/songbook-data`, installs Node 22 into `/opt/songbook-node` and the web UI into
`~/songbook-web`. It renames the Pi `songbook`, or `songbook-2` and so on if that name is taken
on the network. Re-running it is safe: it keeps the settings and data.

**Success:** "Songbook is installed. After the restart, open:" with the station's
`http://songbook….local` address and IP address, then "Connection … closed" as the Pi reboots.
Use the new name from here on: call it `<station>` (for example `songbook`), so the address is `<station>.local`. If it stops, it prints "Songbook install stopped (<step>): …"
saying what to fix; fix that and run the same command again.

## 6. Verify

Wait for SSH again (step 3, with `<station>` in place of `<hostname>`), then give the services a minute:

```bash
ssh <user>@<station>.local 'systemctl is-active songbook songbook-web; systemctl is-enabled songbook-update.timer; systemctl --failed --no-legend; test -f /etc/songbook/web-ui/auth.conf && echo password-set; grep -E "^(LATITUDE|LONGITUDE|SITE_NAME)=" /etc/songbook/songbook.conf; hostname -I'
```

**Success:**
- Two `active` lines, `enabled`, and no failed units.
- `password-set`. If it's missing, see [The password was never asked
  for](#the-password-was-never-asked-for).
- A latitude and longitude that are not both 0.
- The Pi's IP address, which you give the person along with the `.local` address.

Then check that recordings are being analysed:

```bash
ssh <user>@<station>.local 'journalctl -u songbook --since "-2 min" --no-pager | grep -c " windows, "'
```

A count above 0 means recordings are being analysed (one line per recording). For a summary of
settings, model files, database and recordings, run:

```bash
ssh <user>@<station>.local 'cd ~/songbook/station && ~/songbook/.venv/bin/python -m songbook check'
```

Then check the pages:

```bash
ssh <user>@<station>.local 'for page in today timeline birds learn; do curl -s -o /dev/null -w "%{http_code} " http://localhost/$page; done'
```

**Success:** `200 200 200 200`.

## 7. Hand over

Tell the person:

- Open `http://<station>.local`, or `http://<IP address>` if that name doesn't load. Type the
  `http://`.
- On Android, use the IP address: Android often can't open `.local` names. On any phone, **Add to
  Home Screen** opens the station like an app.
- Sign in and open **Station**. Every card should be plain, or yellow only for the default name
  "Songbook Station", which they can change. **Audio input** should name the microphone and say
  it is hearing sound.
- Check **Location** is right, since it decides which birds are expected.
- To show today's birds on a screen around the house, see [DISPLAYS.md](DISPLAYS.md); for a small
  Wi-Fi screen, you can set it up with them using [DISPLAYS_AGENT.md](DISPLAYS_AGENT.md).
- To test detection, play a recording of a bird that lives nearby from a phone, about 30 cm from
  the mic, for 30 seconds in a quiet room. You can watch for it:

```bash
ssh <user>@<station>.local 'sqlite3 ~/songbook-data/songbook.db "select Com_Name, round(Confidence,2), Time from detections order by rowid desc limit 5"'
```

## When something is wrong

### The Pi never appears

- `getent hosts <hostname>.local` returns nothing, and a ping sweep of the network finds no
  Raspberry Pi MAC address (prefixes `b8:27:eb`, `dc:a6:32`, `e4:5f:01`, `d8:3a:dd`, `2c:cf:67`):
  it didn't boot or didn't join Wi-Fi.
- Ask about the LEDs. Red only, with no green flicker, means it isn't reading the card. A blinking
  or dark red LED means weak power.
- A mistyped Wi-Fi password or a 5 GHz-only network on a 3B+ gives exactly this result. Ethernet
  rules out Wi-Fi: with a cable, SSH works and `journalctl -u NetworkManager` shows the Wi-Fi error.

### The station drops off the network now and then

SSH and pings work only some of the time, or the public site shows Cloudflare 530 errors while
`journalctl -u cloudflared` logs "no recent network activity". The Wi-Fi signal is weak where
the Pi sits. Check it on the Pi:

```bash
nmcli -f IN-USE,CHAN,SIGNAL dev wifi list   # the * line; under about 50 is weak
grep wlan0 /proc/net/wireless               # third number is dBm; below about -70 drops
nmcli -g 802-11-wireless.band,802-11-wireless.powersave con show "$(nmcli -g GENERAL.CONNECTION dev show wlan0)"
```

Fixes, in order:

1. Power saving off (`powersave` 2). Installs since this was added set it in
   `/etc/NetworkManager/conf.d/songbook-wifi-powersave.conf`; older ones need it on the
   connection.
2. Lock the connection to 2.4 GHz (`802-11-wireless.band bg`) if the router offers 2.4 GHz under
   the same network name; it reaches further through walls. Changing the band reconnects Wi-Fi,
   so make the change from a script started with `sudo systemd-run` that runs `nmcli con up`,
   pings the router, and sets the band back to `""` if that fails. Otherwise a failed switch
   strands the Pi.
3. Move the Pi closer, or have the person plug it into a Wi-Fi extender or mesh point that has an
   Ethernet port. That beats any setting.

A powerline adapter (a plug-in box with power, house and Ethernet lights and no Wi-Fi) only
works as a pair, one by the router and one by the Pi, both in wall outlets rather than power
strips.

### The password was never asked for

The installer said "No terminal attached" or "No password set" at the "Web UI password" step
(usually because `ssh` ran without `-t`). Have the person set it in a terminal they can type into:

```bash
ssh -t <user>@<station>.local '~/songbook/station/bin/songbook-password'
```

### The person can't sign in

The web UI logs each wrong password: `journalctl -u songbook-web | grep "failed unlock"`. It
reads the password file on every attempt, so a restart never helps. Have them set it again as
above. After 20 wrong tries, sign-in makes them wait 30 seconds, doubling each time.

### The browser can't find the station

`DNS_PROBE_FINISHED_NXDOMAIN` in Chrome usually means its **Use secure DNS** setting is sending
`.local` names to an internet DNS provider. Give the IP address instead. Android often can't use
`.local` names at all.

### Station says no microphone, or silence

Check that the Pi sees a capture device with `ssh <user>@<station>.local 'arecord -l'`. The
station records from the ALSA device in `REC_CARD` (`default` unless changed) in
`/etc/songbook/songbook.conf`. When recording fails, `journalctl -u songbook` shows the recorder
retrying ("could not start recording", or arecord exiting with its last output), and "no new
recording" warnings from the analyser. Have the person reseat the mic; recording resumes by
itself. Fan vibration or knocks reaching the mic show up as low-confidence guesses of unlikely
species; these are mostly filtered out by location, but move the mic away from the case.

### Removing Songbook

`~/songbook/station/bin/songbook-uninstall` removes the services, settings, Node and web UI and
keeps `~/songbook-data` and `~/songbook`; `--purge-data` deletes those too, after asking.
