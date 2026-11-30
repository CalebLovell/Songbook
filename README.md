<p align="center">
  <img src="web-ui/public/songbook.svg" alt="Songbook" width="240" />
</p>
<p align="center">
A record of every bird singing in your yard.
</p>
<p align="center">
See one running at <a href="https://birds.caleblovell.com">birds.caleblovell.com</a>.
</p>

Songbook turns a Raspberry Pi and a USB microphone into a bird station. It listens around the
clock, identifies birds by their songs and calls with the
[BirdNET](https://github.com/kahst/BirdNET-Analyzer) model, and keeps everything it hears in a
website you can open from any phone or computer at home. No account, no subscription, no cloud:
your recordings stay on your Pi.

<p align="center">
  <img src=".github/assets/screenshots/today-desktop.jpg" alt="The Today page: the day's birds as a list beside a collage of their paintings" width="820" />
</p>

## What it does

- **Today** shows what's singing right now, with a hand-painted illustration of each bird.
- **Timeline** shows any day, week, month or year: who came, when, and what changed.
- **All Birds** gives every species its own page: when it's around, its busiest hours and its
  best recording.
- **Detections** lists every call heard, to play, download or delete. **Review** lets you confirm
  or correct the uncertain ones.
- **Learn** quizzes you on the calls your own station recorded, so you learn the birds in your
  yard by ear.
- **Share** turns a day's birds into an image to send to friends.
- **Station** shows whether the microphone, storage and updates are working, and how to fix
  anything that isn't. Updates install themselves overnight.

Everyone on your Wi-Fi can look around. Changing anything, and hearing every recording, needs the
password you choose when you install it.

<p align="center">
  <img src=".github/assets/screenshots/today-phone.jpg" alt="Today on a phone" width="200" />
  <img src=".github/assets/screenshots/timeline-phone.jpg" alt="Timeline on a phone" width="200" />
  <img src=".github/assets/screenshots/species-phone.jpg" alt="A species page on a phone" width="200" />
  <img src=".github/assets/screenshots/learn-phone.jpg" alt="The Learn quiz on a phone" width="200" />
</p>

## What you need

| Part | Rough price |
| --- | --- |
| Raspberry Pi 4 Model B (1 GB is plenty) or Pi 3B+ | $40 |
| Case with a fan, and a power supply | $20 |
| 32 GB microSD card | $20 |
| USB microphone | $20 |
| **In all** | **about $100** |

You also need Wi-Fi or an Ethernet cable, and a computer to set it up from. There's nothing to
pay after that.

The [setup guide](docs/SETUP_MANUAL.md#what-you-need) lists the exact parts we use. Songbook has
been running at several homes on Pi 4s and a Pi 3B+, and has been used from iPhones, Android
phones and desktop browsers.

## Quick start

Write **Raspberry Pi OS Lite (64-bit)** to the card with
[Raspberry Pi Imager](https://www.raspberrypi.com/software/), turning on Wi-Fi and SSH. Log in to
the Pi and run:

```bash
curl -s https://raw.githubusercontent.com/CalebLovell/Songbook/main/newinstaller.sh | bash
```

It takes about 10 minutes, asks you to choose a password, then restarts. Open
`http://songbook.local` from a phone or computer on the same Wi-Fi, sign in, and check the
**Station** page.

First time with a Raspberry Pi? The [setup guide](docs/SETUP_MANUAL.md) goes from a blank memory
card to a listening station, step by step, in about 30 minutes.

## More screenshots

<table>
  <tr>
    <td><img src=".github/assets/screenshots/timeline-desktop.jpg" alt="Timeline: a day's birds hour by hour, with highlights and an hourly chart" /></td>
    <td><img src=".github/assets/screenshots/species-desktop.jpg" alt="Northern Cardinal's page: a year of detections, its best recording and its busiest hours" /></td>
  </tr>
  <tr>
    <td><img src=".github/assets/screenshots/birds-desktop.jpg" alt="All Birds: every species heard, with how often" /></td>
    <td><img src=".github/assets/screenshots/learn-desktop.jpg" alt="Learn: a recording and four birds to choose from" /></td>
  </tr>
</table>

## Guides

- [Setup guide](docs/SETUP_MANUAL.md): what to buy, preparing the card, installing, the first
  hour, and what to do when something goes wrong.
- [Running a station](docs/SETUP_MANUAL.md#running-the-station): updates, backups, sharing your
  station publicly and uninstalling.
- [Setup with an AI assistant](docs/SETUP_AGENT.md): the same setup written for an AI coding
  assistant working from your computer, with a check after each step and the points where it
  hands over to you.
- [Contributing](docs/CONTRIBUTING.md): running the web UI locally, tests, and how releases are
  made.

Found a bug or have an idea? [Open an issue](https://github.com/CalebLovell/Songbook/issues).

## License and credits

**Non-commercial use only.** Songbook is licensed under [CC BY-NC-SA 4.0](LICENSE), inherited from
the projects it builds on. You may share and adapt it for non-commercial purposes, under the same
license, but not use it to build a commercial product.

- [BirdNET](https://github.com/kahst/BirdNET-Analyzer), the model that identifies the birds, is
  by [@kahst](https://github.com/kahst) and the K. Lisa Yang Center for Conservation Bioacoustics
  at the Cornell Lab of Ornithology.
- Songbook began as a fork of [BirdNET-Pi](https://github.com/mcguirepr89/BirdNET-Pi) by
  [@mcguirepr89](https://github.com/mcguirepr89), continued by
  [@Nachtzuster](https://github.com/Nachtzuster/BirdNET-Pi).
- Ideas and inspiration came from Zach's
  [BirdNET-Pi Enhanced](https://github.com/zach7036/BirdNET-Pi-Enhanced-Version) and from
  [Avian Visitors](https://github.com/Twarner491/AvianVisitors).
- The bird illustrations are painted from public-domain and CC0 reference photos; see
  [their credits](web-ui/public/illustrations/ATTRIBUTION.md).
