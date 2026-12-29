# Setting up a Songbook display: instructions for AI assistants

You are helping a person put the Songbook display firmware on a small Wi-Fi screen and connect it to
their station. You work from their computer, with a shell and a terminal they can see. Instructions
for people doing this themselves are in [DISPLAYS.md](DISPLAYS.md).

This sequence was last run in December 2026 with the Waveshare ESP32-S3-Touch-LCD-4.3B on Windows 11.
The commands below name that screen, `waveshare-4-3`. For the Seeed reTerminal E1001, use
`reterminal-e1001` in its place.

## Rules

- **The person types every secret.** Their Wi-Fi password goes into the display's setup page on
  their phone. Never ask for it in chat, and never read it from their computer.
- **The person handles the hardware.** Plugging in, unplugging and moving the display. Tell them
  exactly what to do, then wait for them to say it's done.
- **Check each step before the next.** Every step below says what success looks like. If it
  doesn't match, stop and go to [When something is wrong](#when-something-is-wrong).
- Run the first build in the background: it takes about 10 minutes.

## Before you start, ask the person

1. **Which screen?** The Waveshare ESP32-S3-Touch-LCD-4.3B and the Seeed reTerminal E1001 have
   firmware. For anything else, see [Use a different screen](DISPLAYS.md#use-a-different-screen).
2. **Has it been set up before?** A display that's been set up keeps its Wi-Fi and station. Skip to
   [5. Connect it](#5-connect-it) unless it needs new firmware.
3. **The station's address:** what they open on their phone to see their birds at home, such as
   `http://songbook.local`.

## 1. Check the station can draw for displays

Run this on their computer, on the same Wi-Fi as the station:

```bash
curl -s -o display-test.png -w "%{http_code}\n" "http://songbook.local/api/display?width=800&height=480&colors=color&format=png"
```

Success: `200` and a picture of today's birds (or of yesterday's, or "No birds yet") in
`display-test.png`. Show it to the person. A `404` means the station's Songbook is older than
display support: it updates itself overnight, or they can choose **Check for updates** on its
**Station** page.

## 2. Install the tools

They need [Git](https://git-scm.com/downloads) and
[PlatformIO](https://platformio.org/install/cli) (`pip install platformio`, or its installer).
Check with `git --version` and `pio --version`.

On Windows:

- Use PowerShell, not Git Bash: the compiler won't install from Git Bash. If `MSYSTEM` is set in the
  environment, remove it first.
- Set `$env:PLATFORMIO_CORE_DIR = 'C:\pio'` in every PowerShell session that runs `pio`, or the
  build stops on a path that is too long.

## 3. Get the code and build

```bash
git clone --depth 1 https://github.com/CalebLovell/Songbook.git
cd Songbook/displays
pio run -e waveshare-4-3
```

Success: `SUCCESS` at the end. The first build compiles the board's base software and takes about
10 minutes; later builds take under a minute.

## 4. Put the firmware on

Tell the person: plug the display into this computer with a USB-C cable that carries data, using
the port that **isn't** labeled UART. A reTerminal has one port, and its power switch, on the back,
has to be **ON**: off, the computer doesn't see it at all.

Find its port with `pio device list`: on Windows a `COM` port, on a Mac `/dev/cu.usbmodem…`, on
Linux `/dev/ttyACM0`. If more than one appears, ask them to unplug it, list again, and take the one
that disappeared. Then:

```bash
pio run -e waveshare-4-3 -t upload --upload-port <port>
```

Success: `SUCCESS`, and the display restarts. A display that was never set up says **Set up this
display**.

## 5. Connect it

Watch its log while the person sets it up:

```bash
pio device monitor -e waveshare-4-3 --port <port>
```

1. **A display that was set up before:** ask them to open setup by unplugging it and plugging it
   back in within 5 seconds, three times, then leaving it plugged in. The log says `Setup is open`
   and the screen says **Set up this display**. On a reTerminal, they hold the left and right buttons
   together for 2 seconds instead.
2. Ask them to join the Wi-Fi network **Songbook Display** on their phone. A setup page opens by
   itself; if it doesn't, they go to `http://192.168.4.1`.
3. They pick their home Wi-Fi, type its password, check the station address and choose **Save**.
   Only 2.4 GHz networks work.

Success: within a minute the log shows

```
The station answered 200 for birds  (…)
Showing birds
```

and the birds are on the screen. `Wi-Fi did not connect` twice in a row reopens setup: the name
or password was wrong.

If the display is going somewhere else in the house, they can unplug it now and plug it in there
with any USB phone charger. It remembers its settings and shows the birds a few seconds after
the Wi-Fi connects.

## 6. Hand over

Tell the person:

- Swipe sideways for the list of the day's birds and their day by hour; swipe up or down to scroll
  those; tap a bird to open it. Left alone for a minute, it goes back to the birds.
- On a reTerminal, left and right step through every page of every view and the green button goes back to the birds
  and checks for new ones. It checks by itself every 10 minutes and is off in between, so its log
  says `Asleep` and stops: that's normal.
- If they change their Wi-Fi or the station's address, open setup again as in step 5.
- It doesn't update its own firmware. A fix to the screen's look comes from the station, with no
  reflash; a fix to the firmware means plugging it into a computer and repeating step 4.

## When something is wrong

### Station offline

The display is on Wi-Fi but can't reach the station. The log shows answers other than 200, or none.

- Check step 1 from a computer on the same Wi-Fi.
- If `songbook.local` doesn't work from the display but the station's number does (`http://` and
  the station's IP address), set that address in setup. Some routers don't pass the `.local` name
  lookups the display relies on. If that number changes later, the display searches the network for
  the station by itself: the log says `Looking for the station on the home network`, then
  `The station is now at …`.
- The station address must start with `http://`; `https://` addresses and addresses away from home
  don't work.

### Setup keeps coming back

The Wi-Fi didn't connect. Check the name, the password, and that the network is 2.4 GHz. Mesh and
dual-band routers that use one name for both bands usually work; a 5 GHz-only network doesn't.

### The screen stays blank or garbled after the upload

- `No room for the pictures: is PSRAM on?` in the log means a different board, or the wrong
  `-e` environment.
- The upload failed partway: unplug it, hold **BOOT**, plug it in, release **BOOT**, and upload
  again.
