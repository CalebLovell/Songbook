# Put today's birds on a display

Display mode fills a screen with the birds your station heard today, each drawn larger the more
often it was heard. It needs a [Songbook station](SETUP_MANUAL.md) on the same Wi-Fi.

There are two ways to show it:

| Your screen | What it does |
| --- | --- |
| [Has a browser](#a-screen-with-a-browser): a tablet, an old phone, a computer, a Raspberry Pi with a monitor | Opens a page of your station |
| [Is a small Wi-Fi board](#a-small-wi-fi-screen): the Waveshare 4.3" | Runs the Songbook display firmware and asks your station for a picture |

## A screen with a browser

Open **Today** on your station and choose **Display**, or go straight to
`http://songbook.local/display`. It updates by itself. Touch the screen or move the mouse to bring
up **Close**.

Swipe sideways (or use the dots at the top) for a list of the day's birds and their day by hour.
Tap any bird to see its page. Left alone for a minute, it goes back to the birds.

- **Keep the screen on:** set the device never to sleep. The page can only ask for that itself when
  the station is opened over `https://`.
- **iPhone and iPad:** in Safari, open `/display`, then **Share → Add to Home Screen**. Opening it
  from there hides Safari's bars.
- **Raspberry Pi with a monitor:** on Raspberry Pi OS with desktop, have it start with
  `chromium --kiosk http://songbook.local/display`.

## A small Wi-Fi screen

### What you need

| Part | What we use |
| --- | --- |
| Screen | Waveshare ESP32-S3-Touch-LCD-4.3B, 4.3", 800 × 480 color |
| USB-C cable | One that carries data, not only power |
| USB power supply | Any phone charger |
| Computer | Windows, Mac or Linux, only to put the firmware on |

It needs power all the time: the picture disappears when it's unplugged and comes back a few
seconds after it's plugged in.

### Put the firmware on

1. Install [PlatformIO](https://platformio.org/install/cli) and [Git](https://git-scm.com/downloads).
2. Get the code:

   ```bash
   git clone --depth 1 https://github.com/CalebLovell/Songbook.git
   cd Songbook/displays
   ```

3. Plug the screen into the computer, using its USB port that isn't labeled UART.
4. Build and install it. The first time takes a few minutes:

   ```bash
   pio run -e waveshare-4-3 -t upload
   ```

On Windows, use PowerShell; the compiler won't install from Git Bash. If it stops on a path that
is too long, run `$env:PLATFORMIO_CORE_DIR = 'C:\pio'` first.

### Connect it

This part is the same for a display you made and one that came ready-made.

1. Plug the display in where it will live. It says **Set up this display**.
2. On your phone, join the Wi-Fi network **Songbook Display**. A page opens by itself; if it
   doesn't, go to `http://192.168.4.1`.
3. Enter your home Wi-Fi and the address you open your station at, and choose **Save**.

The birds appear in about a minute. If the setup message comes back, the Wi-Fi name or password was
wrong. The display can only use 2.4 GHz Wi-Fi.

### If something's wrong

- **It says Station offline:** the display is on but can't get a picture. Check that the station
  opens on your phone. If it does, the address may be wrong: try the station's number, like
  `http://192.168.1.20`, instead of `songbook.local`.
- **You changed your Wi-Fi or station:** plug the display in and unplug it again within 5 seconds,
  twice, then plug it in and leave it. Setup opens.
- **Your Wi-Fi is down:** it keeps trying, and opens setup for 5 minutes at a time in case the
  Wi-Fi was renamed. It reconnects by itself when the Wi-Fi is back.

## Use a different screen

The station draws for whatever size it's asked for, in color or black and white, so a new screen
needs no change to the station:

```text
http://songbook.local/api/display?width=800&height=480&colors=color
```

| | |
| --- | --- |
| `width`, `height` | 120 to 2560 pixels each, up to 1920 × 1200 in all |
| `colors` | `color`, or `ink` for pure black and white |
| `format` | `png` (the default), or `raw` for bare pixels |

`raw` in color is two bytes a pixel (RGB565, low byte first). In `ink` it is one bit a pixel, 1 for
black, high bit first, with each row padded to whole bytes. Send the `ETag` back as
`If-None-Match` and the answer is an empty `304` until the picture changes. A `503` means too many
new sizes were asked for at once; try again after 10 seconds.

Anything that can show a picture from an address can use the `png`. To support another ESP32 board
in the firmware:

1. Copy `displays/src/boards/waveshare-4-3.cpp` to a file for your board. Set its size, whether it
   has color, and how often to ask, then write `startScreen` and `showPicture` with the
   manufacturer's example as a guide. An e-ink screen should ask every 5 minutes or less often.
2. Draw its built-in messages, from `web-ui` after `npm install`:

   ```bash
   npx tsx scripts/render-display-messages.ts my-board 400 300 ink
   ```

3. Copy the board's section in `displays/platformio.ini` and point it at the new files.

Wi-Fi, setup, outages and updates of the picture are shared by every board.
