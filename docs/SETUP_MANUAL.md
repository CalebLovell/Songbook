# Set up a Songbook station

From a blank memory card to a station that hears birds, in about 30 minutes. Using an AI
assistant instead? Give it [SETUP_AGENT.md](SETUP_AGENT.md).

## What you need

One of each:

| Part | What we use | Tested |
| --- | --- | --- |
| Raspberry Pi | [Pi 4 Model B, 1 GB](https://www.pishop.us/product/raspberry-pi-4-model-b-1gb/) or [Pi 3 Model B+](https://www.pishop.us/product/raspberry-pi-3-model-b-plus/) | Pi 4 (1 GB and 2 GB) and Pi 3B+ |
| Case with fan and power supply | [Miuzei](https://www.amazon.com/stores/Miuzei/page/8572E409-B226-42AA-AEF9-99D89C6E2E3D), for your Pi model | Pi 4 and Pi 3B+ |
| microSD card, 32 GB | [SanDisk Ultra 32 GB](https://www.amazon.com/dp/B08GY9NYRM) | A PNY 32 GB card |
| USB microphone | [Movo M1](https://www.amazon.com/dp/B0176NRE1G) | Yes |

A Pi 4 is the easiest choice: it has 5 GHz Wi-Fi and room to spare. A Pi 5 should work too, but
hasn't been tested yet.

You also need a computer on the same Wi-Fi to set it up from, and a way to plug the memory card
into it. Most cards come with an SD adapter that fits a full-size SD slot; if your computer has no
card slot, a USB microSD reader is about $10. After that, any phone, tablet or computer on that Wi-Fi can open the station; it's been used from iPhones,
Android phones and desktop browsers.

## 1. Assemble

1. Peel the film off the heatsinks and stick them on the chips.
2. Connect the fan to the **3.3 V** pins: red to pin 1, black to pin 6. (5 V is louder.)
3. Put the Pi in the case. Leave the memory card out for now.
4. Plug the microphone into any USB port.

## 2. Write the memory card

1. On your computer, install [Raspberry Pi Imager](https://www.raspberrypi.com/software/)
   **2.0 or newer**. On Linux, use the download from that page: older versions from your
   package manager ignore the Wi-Fi and SSH settings below.
2. Put the memory card in your computer's card slot or USB reader, and open Imager.
3. Choose:
   - **Device:** your Pi model.
   - **OS:** Raspberry Pi OS (other) → **Raspberry Pi OS Lite (64-bit)**.
   - **Storage:** the memory card. It will be erased.
4. When it offers customisation, fill in every setting:
   - **Hostname:** leave it as `raspberrypi`. Songbook renames it later.
   - **Username and password:** your choice. They log you in to the Pi itself in step 3; Songbook
     has no password of its own.
   - **Wi-Fi:** network name, password and country. A Pi 3B+ can only use 2.4 GHz Wi-Fi.
   - **Time zone:** yours.
   - **SSH:** on, with password login.
5. Write the card. It takes a few minutes.

## 3. Start the Pi

1. Put the memory card in the Pi and plug in the power.
2. Wait 3 minutes.
3. On your computer, open a terminal and log in to the Pi:

   ```bash
   ssh <username>@raspberrypi.local
   ```

   Type `yes` if asked to trust it, then your password.

**You should see** a prompt ending in `@raspberrypi:~ $`.

## 4. Install Songbook

Paste this into that terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/CalebLovell/Songbook/main/install.sh | bash
```

1. Wait about 10 minutes. It installs Songbook and the BirdNET+ V3.0 model into `~/songbook`,
   and keeps your recordings and detections in `~/songbook-data`.
2. It prints the station's address and restarts the Pi. Note the name, `http://songbook.local`.

**You should see** `http://songbook.local`, or `http://songbook-2.local` if you already have a
station.

## 5. Open the station

1. Wait 2 minutes for the Pi to restart.
2. In a browser, open the address from step 4. Type the `http://`.
3. Open **Station**.
4. Fix anything yellow or red. Each card says how. In particular:
   - **Address:** if the name works on your device but you opened the number, press
     **Open songbook.local** and bookmark that page. If the name doesn't work, press
     **Keep this address** and follow the one step in your router.
   - **Location:** the installer guesses it from your internet connection. Press
     **Check location**, correct it if needed, and save. It decides which birds count.
   - **Name:** press **Change name** and pick one. It shows on the pictures you share, so don't
     use your address.

**You should see** **Audio input** naming your microphone and "Hearing sound".

On a phone, open the station by its name, then use your browser's **Add to Home Screen** to open
it like an app. Do this once on every phone and computer you use.

## 6. Test it

Play a recording of a local bird from your phone, about 30 cm (a foot) from the microphone, for
30 seconds, in a quiet room.

**You should see** the bird on the **Today** page within a minute.

Real birds are easiest to hear at dawn. Birds that don't live near you are filtered out.

## Placing the station

Outdoors, sheltered from rain and wind, away from roads, fans and people talking. Keep the
microphone away from the case, so the fan's hum doesn't reach it.

## If something goes wrong

**`ssh` says it can't find `raspberrypi.local`.** Wait 2 more minutes. Then find the Pi's
address in your router's device list and use `ssh <username>@<address>`. If the Pi isn't there,
it didn't join Wi-Fi: rewrite the card, checking the Wi-Fi password and that Imager is 2.0 or
newer.

**The browser can't open the station.**
- Type `http://` before the address.
- Try the IP address the installer printed.
- Chrome with `DNS_PROBE_FINISHED_NXDOMAIN`: turn off **Use secure DNS** in
  `chrome://settings/security`, or use the IP address.
- Older Android phones, and some browsers on Linux, can't open `.local` addresses at all. Use the
  IP address there, and press **Keep this address** on the **Station** page, so it doesn't change.
- A bookmark of the IP address stopped working: the router gave the Pi a new one. Open
  `http://songbook.local` and bookmark that instead. Otherwise, find the new address in your
  router's device list and press **Keep this address** on the **Station** page. A new router needs
  that step again.
- Your device must be on the same Wi-Fi as the Pi, not a guest network.

**The station goes offline, or opens only some of the time.** Its Wi-Fi is too weak where it
sits; the Pi's antenna is small. Log in and run:

```bash
nmcli -f IN-USE,CHAN,SIGNAL dev wifi list
```

The line marked `*` is the Pi's connection. A signal under about 50 is weak. In order:
- Move the Pi closer to the router, out of metal boxes, and off the floor.
- If the channel is above 14, the Pi is on 5 GHz. 2.4 GHz reaches further through walls, and
  the station needs little speed. If your router offers 2.4 GHz under the same network name
  (most do), switch to it:

  ```bash
  c=$(nmcli -g GENERAL.CONNECTION dev show wlan0)
  sudo nmcli con modify "$c" 802-11-wireless.band bg && sudo nmcli con up "$c"
  ```

  The connection drops for a few seconds. If the Pi doesn't come back, connect a cable, log in
  and run the same lines with `""` in place of `bg`.
- Plug the Pi into a Wi-Fi extender or mesh point that has an Ethernet port, placed between
  the router and the Pi. The Pi then uses the cable, and the extender's stronger radio covers
  the distance.

**Audio input says no microphone, or silence.** Unplug the microphone, plug it into another USB
port, then press **Check again**.

**The page says the station only opens on its own network.** Open it from a device on the same
Wi-Fi as the Pi, at `http://songbook.local` or the Pi's IP address. See
[Who can open the station](#who-can-open-the-station).

**No birds after a day.** Check **Station → Audio input**, then repeat step 6.

**Anything else.** Log in to the Pi and run:

```bash
cd ~/songbook/station && ~/songbook/.venv/bin/python -m songbook check
```

It prints the settings, whether the model files, database and recordings folder are in order,
and how many recordings were dropped. The station's own log is
`journalctl -u songbook.service`, and the website's is `journalctl -u songbook-web.service`.
Settings live in `/etc/songbook/songbook.conf`; after editing it by hand, run
`sudo systemctl restart songbook.service`.

## Running the station

**Updates** install themselves overnight, between 3 and 5 AM. To choose when instead, turn off
**Station → Updates → Install automatically**; the Station page then shows when one is ready.

**Displays:** to show today's birds on an optional small Wi-Fi screen around the house, see
[DISPLAYS.md](DISPLAYS.md).

**Backups:** **Station → Backups → Download a backup** saves your detections and settings.
**Restore a backup** puts them on a new card or a new Pi.

**Uninstall:**

```bash
~/songbook/station/bin/songbook-uninstall
```

This removes the services, settings and website, and keeps your recordings, clips and detections
(`~/songbook-data`) and the code (`~/songbook`). Add `--purge-data` to delete those too; it asks
before deleting.

### Who can open the station

Anyone on your Wi-Fi. There is no password: they can play every recording, change settings, delete
detections and shut down the Pi, so keep the station on a network of people you trust.

The station is not for the internet. It refuses visits that come through a tunnel, a reverse proxy
or a forwarded router port, and visits to a public web address that points at it.

The recording filter drops audio when BirdNET hears a human sound among its top guesses, before
anything is saved. **Privacy threshold** (**Station → BirdNET model → Tune detection**, 0–3) makes
it stricter.
