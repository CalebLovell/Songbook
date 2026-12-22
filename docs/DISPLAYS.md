# Put today's birds on a display

Display mode fills a screen with the birds your station heard today, each drawn larger the more
often it was heard. It needs a [Songbook station](SETUP_MANUAL.md) on the same Wi-Fi.

If an AI assistant is helping you, point it at [DISPLAYS_AGENT.md](DISPLAYS_AGENT.md).

There are two ways to show it:

| Your screen | What it does |
| --- | --- |
| [Has a browser](#a-screen-with-a-browser): a tablet, an old phone, a computer, a Raspberry Pi with a monitor | Opens a page of your station |
| [Is a small Wi-Fi board](#a-small-wi-fi-screen): the Waveshare 4.3" or the reTerminal E1001 | Runs the Songbook display firmware and asks your station for a picture |

## A screen with a browser

Open **Today** on your station and choose **Display**, or go straight to
`http://songbook.local/display`. It updates by itself. Touch the screen or move the mouse to bring
up **Close**.

Swipe sideways (or use the dots along the bottom) for a list of the day's birds and their day by hour.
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
| Screen | One of the two below |
| USB-C cable | One that carries data, not only power |
| USB power supply | Any phone charger |
| Computer | Windows, Mac or Linux, only to put the firmware on |

| Screen | Name to build | What it's like |
| --- | --- | --- |
| Waveshare ESP32-S3-Touch-LCD-4.3B | `waveshare-4-3` | 4.3", 800 × 480 color, with touch. Checks for new birds every minute. Needs power all the time: the picture disappears when it's unplugged and comes back a few seconds after it's plugged in. |
| Seeed reTerminal E1001 | `reterminal-e1001` | 7.5", 800 × 480 e-ink in four grays, with a battery and three buttons. Checks for new birds every 10 minutes and is off in between, still showing its picture. The screen flashes when the picture changes. |

### Put the firmware on

1. Install [PlatformIO](https://platformio.org/install/cli) and [Git](https://git-scm.com/downloads).
2. Get the code:

   ```bash
   git clone --depth 1 https://github.com/CalebLovell/Songbook.git
   cd Songbook/displays
   ```

3. Plug the screen into the computer. On the Waveshare, use the USB port that isn't labeled UART. On
   the reTerminal, slide the power switch on the back to **ON**.
4. Build and install it, with your screen's name from the table. The first time takes about 10
   minutes:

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

It remembers its settings, so you can set it up at your desk, unplug it and plug it in anywhere in
the house with any USB phone charger. The birds come back a few seconds after it reaches the Wi-Fi.

To set up a display again (a new Wi-Fi, or a different station), plug it in and unplug it within 5
seconds, twice, then plug it in and leave it. It says **Set up this display**. On the reTerminal,
hold the left and right buttons together for 2 seconds instead.

Each time it starts it says **Connecting** until the first picture arrives, usually a few seconds.

### Use it

**Touch screen:** it works like display mode in a browser. Swipe sideways for the list of the day's birds and their
day by hour, swipe up or down to scroll those, and tap a bird to open it. **Back**, or a sideways
swipe, returns. Swiping between the three views is instant; opening a bird or scrolling takes a
moment while the station draws it. Left alone for a minute, it goes back to the birds.

**reTerminal:** the left and right buttons step through the birds, every page of the list and every
page of the day by hour. The corner says which page you're on. The
green button goes back to the birds and checks for new ones. Stepping past the last page starts again
from the birds. Each takes a few seconds: the display
has to wake, reach the station and redraw. Left alone, it goes back to the birds at its next check.

### If something's wrong

- **It says Station offline:** the display is on but can't get a picture. Check that the station
  opens on your phone. If it does, the address may be wrong: try the station's number, like
  `http://192.168.1.20`, instead of `songbook.local`.
- **You changed your Wi-Fi or station:** open setup again, as at the end of
  [Connect it](#connect-it).
- **It says Station offline right after you set it up:** check `http://songbook.local/api/display?width=800&height=480`
  opens a picture on your phone. If it says the page wasn't found, your station's Songbook is older
  than display support: choose **Check for updates** on its **Station** page.
- **The screen stays blank or garbled after putting the firmware on:** unplug it, hold **BOOT**,
  plug it in, let go of **BOOT**, and run the upload again.
- **Your Wi-Fi is down:** it keeps trying, and opens setup for 5 minutes at a time in case the
  Wi-Fi was renamed. It reconnects by itself when the Wi-Fi is back.

## Use a different screen

The station draws for whatever size it's asked for, in color, four grays or black and white, so a new screen
needs no change to the station:

```text
http://songbook.local/api/display?width=800&height=480&colors=color
```

| | |
| --- | --- |
| `width`, `height` | 120 to 2560 pixels each, up to 1920 × 1200 in all |
| `colors` | `color`, `gray` for the four grays some e-ink has, or `ink` for pure black and white |
| `format` | `png` (the default), `raw` for bare pixels, or `deflate` for `raw` compressed |

`raw` in color is two bytes a pixel (RGB565, low byte first). In `ink` it is one bit a pixel, 1 for
black, high bit first, with each row padded to whole bytes. In `gray` it is two bits a pixel, from 0
for white to 3 for black, packed the same way. `deflate` is the same pixels as raw
deflate (no zlib header), about a tenth the size for most screens and a third for the birds. Send the
`ETag` back as `If-None-Match` and the answer is an empty `304` until the picture changes; a board
keeping several pictures lists all their ETags, and a `304` then carries the `ETag` of the one to
show. A `503` means too many
new sizes were asked for at once; try again after 10 seconds.

A touch screen also passes `place`, as the last answer's `X-Display-Place` header named it, and
`touch`: `tap.X.Y` in the screen's pixels, `left`, `right`, `up` or `down` for the way a finger swept,
or `home`. Buttons pass `next` or `previous`, which go through every page of every view, round and round, or
`home`. The answer is the screen that leads to, named again in `X-Display-Place`.
`X-Display-Left` and `X-Display-Right` name where a swipe either way would go, to fetch ahead.
A board never needs to know what a place shows.

Anything that can show a picture from an address can use the `png`. To support another ESP32 board
in the firmware:

1. Copy `displays/src/boards/waveshare-4-3.cpp` to a file for your board. Set its size, whether it
   shows color, grays or black and white, whether it has touch or buttons, how often to ask, and whether to sleep in between
   (`reterminal-e1001.cpp` is an example of an e-ink board that does), then write `startScreen`,
   `pictureBuffers` (plain `ps_malloc` memory, unless the screen can show its own frame buffers as
   this board does), `showPicture` and, for touch, `readTouch`, `showTapMark` and `hideTapMark`,
   with the manufacturer's example as a guide. An
   e-ink screen should ask every 5 minutes or less often.
2. Draw its built-in messages (Connecting, Set up this display and Station offline), from
   `web-ui` after `npm install`:

   ```bash
   npx tsx scripts/render-display-messages.ts my-board 400 300 ink   # or gray, or color
   ```

3. Copy the board's section in `displays/platformio.ini` and point it at the new files.

Wi-Fi, setup, outages, updates of the picture, swipes and taps are shared by every board.
