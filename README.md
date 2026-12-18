<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/wordmark-dark.svg" />
    <img src=".github/assets/wordmark-light.svg" alt="Songbook" width="320" />
  </picture>
</h1>

*A record of every bird singing in your yard.*

See one running at [birds.caleblovell.com](https://birds.caleblovell.com)

[![Latest release](https://img.shields.io/github/v/release/CalebLovell/Songbook?label=release&color=2F4A2C)](https://github.com/CalebLovell/Songbook/releases)
[![Platform](https://img.shields.io/badge/Platform-Raspberry%20Pi-C51A4A?logo=raspberrypi&logoColor=white)](#what-you-need)
[![Powered by BirdNET](https://img.shields.io/badge/Powered%20by-BirdNET-247A64)](https://github.com/kahst/BirdNET-Analyzer)
[![License](https://img.shields.io/badge/License-All%20rights%20reserved-lightgrey.svg)](LICENSE)

[**Pages**](#pages) ·
[**Share**](#share-your-day) ·
[**Quick start**](#quick-start) ·
[**Setup guide**](docs/SETUP_MANUAL.md) ·
[**Report a bug**](https://github.com/CalebLovell/Songbook/issues)

<br />

<img src=".github/assets/screenshots/timeline.jpg" alt="Timeline for a busy day: dozens of species listed beside a collage of their paintings, with the day's highlights and an hourly activity chart" />

<br />
<br />

Songbook turns a Raspberry Pi and a USB microphone into a bird station. It listens around the
clock, identifies birds by their songs with [BirdNET](https://github.com/kahst/BirdNET-Analyzer),
and shows everything it hears on a website for any phone or computer at home.
No account, no subscription, no cloud.

</div>

## Pages

<table>
  <tr>
    <td><img src=".github/assets/screenshots/timeline-list.jpg" alt="Timeline as a heat map: every species that day, hour by hour" /></td>
    <td><img src=".github/assets/screenshots/birds.jpg" alt="All Birds: every species heard, with how often" /></td>
  </tr>
  <tr>
    <td><img src=".github/assets/screenshots/species.jpg" alt="Northern Cardinal's page: a year of detections, its best recording and its busiest hours" /></td>
    <td><img src=".github/assets/screenshots/detections.jpg" alt="All Detections: every call heard, to play or download" /></td>
  </tr>
</table>

- **Today**: what's singing right now.
- **Timeline**: who came on any day, week, month or year.
- **All Birds**: a page for every species, with its best recording.
- **Learn**: a quiz on the calls your own station recorded.
- **Display**: today's birds full screen, for a tablet on the wall or a small Wi-Fi screen.
- **Verify Birds**: confirm or correct unsure detections of rare birds.
- **All Detections**: every call heard, to play, download or delete.
- **Station Health**: whether the microphone, storage and updates are working.

## Share your day

Any day, week, month or year becomes a painted card of the birds you heard, ready to post or send
to friends from the **Share** button. Show the top birds or the highlights, in light or dark.

<p align="center">
  <img src=".github/assets/screenshots/share.jpg" alt="A shared day in light: a painted collage of 41 species, the top five with their counts, and 795 detections peaking at 6 AM" width="360" />
  &nbsp;&nbsp;
  <img src=".github/assets/screenshots/share-month-dark.jpg" alt="A shared month in dark: a painted collage of 63 species with highlights including a new Rose-breasted Grosbeak, a rare Eastern Phoebe and a Swainson's Thrush that returned" width="360" />
</p>

## What you need

| Part | What we use | Rough price |
| --- | --- | --- |
| Raspberry Pi 4 Model B, 1 GB | [PiShop](https://www.pishop.us/product/raspberry-pi-4-model-b-1gb/) | $35 |
| Case with a fan, and a power supply | [Miuzei on Amazon](https://www.amazon.com/stores/Miuzei/page/8572E409-B226-42AA-AEF9-99D89C6E2E3D) | $20 |
| 32 GB microSD card | [SanDisk Ultra on Amazon](https://www.amazon.com/dp/B08GY9NYRM) | $20 |
| USB microphone | [Movo M1 on Amazon](https://www.amazon.com/dp/B0176NRE1G) | $20 |
| **In all** | | **about $95** |

Plus Wi-Fi or an Ethernet cable, and a computer to set it up from that can read the card: most
cards come with an SD adapter for a full-size SD slot, and if your computer has no slot, a USB
card reader is about $10. A Pi 3B+ works too.

To keep today's birds on a screen around the house, add a tablet you already have or a
[small Wi-Fi screen](docs/DISPLAYS.md#a-small-wi-fi-screen).

## Quick start

1. Put the Pi in its case and plug in the microphone.
2. Write **Raspberry Pi OS Lite (64-bit)** to the card with
   [Raspberry Pi Imager](https://www.raspberrypi.com/software/). Leave the hostname as
   `raspberrypi`, and turn on Wi-Fi and SSH.
3. Put the card in the Pi, power it on, log in with `ssh <username>@raspberrypi.local` and run:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/CalebLovell/Songbook/main/install.sh | bash
   ```

   It asks for a password for the website, then restarts the Pi.
4. After about 10 minutes, open `http://songbook.local` on the same Wi-Fi and sign in.
5. On **Station Health**, check the location, give the station a name, and make sure the
   microphone hears sound.

## Guides

- [Setup guide](docs/SETUP_MANUAL.md): step by step from a blank card, for first-timers.
- [Running a station](docs/SETUP_MANUAL.md#running-the-station): updates, backups and sharing.
- [Displays](docs/DISPLAYS.md): today's birds on a tablet, a monitor or a small Wi-Fi screen.
- [Setup with an AI assistant](docs/SETUP_AGENT.md): the setup written for a coding assistant.
- [Display setup with an AI assistant](docs/DISPLAYS_AGENT.md): putting the firmware on a Wi-Fi
  screen and connecting it, written for a coding assistant.
- [Contributing](docs/CONTRIBUTING.md): running it locally, tests and releases.

Found a bug or have an idea? [Open an issue](https://github.com/CalebLovell/Songbook/issues).

## License and credits

- **License:** all rights reserved ([LICENSE](LICENSE)). The source is public to read, not to
  copy, modify, run or sell without permission.
- **BirdNET+ V3.0**, the model that identifies the birds, and its location model are by the
  BirdNET team at the K. Lisa Yang Center for Conservation Bioacoustics (Cornell Lab of
  Ornithology) and Chemnitz University of Technology, released under the Apache License 2.0
  ([model licence](station/model/V3_MODEL_LICENSE.txt)). Use them responsibly, as the BirdNET
  team's [acceptable-use policy](station/model/V3_ACCEPTABLE_USE.txt) asks. Songbook isn't affiliated with or endorsed by them.
- **Songbook began** as a fork of [BirdNET-Pi](https://github.com/mcguirepr89/BirdNET-Pi) by
  [@mcguirepr89](https://github.com/mcguirepr89), continued by
  [@Nachtzuster](https://github.com/Nachtzuster/BirdNET-Pi), and takes inspiration from
  [BirdNET-Pi Enhanced](https://github.com/zach7036/BirdNET-Pi-Enhanced-Version) by
  [@zach7036](https://github.com/zach7036) and
  [Avian Visitors](https://github.com/Twarner491/AvianVisitors) by
  [@Twarner491](https://github.com/Twarner491).
- **The bird illustrations** are painted from public-domain and CC0 reference photos; see
  [their credits](web-ui/public/illustrations/ATTRIBUTION.md).
