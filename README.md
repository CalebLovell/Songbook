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
[![License](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](LICENSE)

[**Features**](#what-it-does) ·
[**Quick start**](#quick-start) ·
[**Setup guide**](docs/SETUP_MANUAL.md) ·
[**Report a bug**](https://github.com/CalebLovell/Songbook/issues)

<img src=".github/assets/screenshots/timeline.jpg" alt="Timeline for a busy day: dozens of species listed beside a collage of their paintings, with the day's highlights and an hourly activity chart" />

</div>

Songbook turns a Raspberry Pi and a USB microphone into a bird station. It listens around the
clock, identifies birds by their songs with [BirdNET](https://github.com/kahst/BirdNET-Analyzer),
and shows everything it hears on a website for any phone or computer at home. No account, no
subscription, no cloud.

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

## What it does

- **Today**: what's singing right now.
- **Timeline**: who came on any day, week, month or year.
- **All Birds**: a page for every species, with its best recording.
- **Learn**: a quiz on the calls your own station recorded.
- **Share**: a day's birds as an image to send to friends.
- **Verify Birds**: confirm or correct unsure detections of rare birds.
- **All Detections**: every call heard, to play, download or delete.
- **Station Health**: whether the microphone, storage and updates are working.

## What you need

| Part | Rough price |
| --- | --- |
| Raspberry Pi 4 Model B (1 GB is plenty) or Pi 3B+ | $40 |
| Case with a fan, and a power supply | $20 |
| 32 GB microSD card | $20 |
| USB microphone | $20 |
| **In all** | **about $100** |

Plus Wi-Fi or an Ethernet cable, and a computer to set it up from.

## Quick start

Write **Raspberry Pi OS Lite (64-bit)** to the card with
[Raspberry Pi Imager](https://www.raspberrypi.com/software/), turning on Wi-Fi and SSH. Log in to
the Pi and run:

```bash
curl -s https://raw.githubusercontent.com/CalebLovell/Songbook/main/newinstaller.sh | bash
```

After about 10 minutes, open `http://songbook.local` from a phone or computer on the same Wi-Fi.

## Guides

- [Setup guide](docs/SETUP_MANUAL.md): step by step from a blank card, for first-timers.
- [Running a station](docs/SETUP_MANUAL.md#running-the-station): updates, backups and sharing.
- [Setup with an AI assistant](docs/SETUP_AGENT.md): the setup written for a coding assistant.
- [Contributing](docs/CONTRIBUTING.md): running it locally, tests and releases.

Found a bug or have an idea? [Open an issue](https://github.com/CalebLovell/Songbook/issues).

## License and credits

**Non-commercial use only.** Songbook is licensed under [CC BY-NC-SA 4.0](LICENSE), inherited from
the projects it builds on.

- [BirdNET](https://github.com/kahst/BirdNET-Analyzer), the model that identifies the birds, is
  by [@kahst](https://github.com/kahst) and the K. Lisa Yang Center for Conservation Bioacoustics
  at the Cornell Lab of Ornithology.
- Songbook began as a fork of [BirdNET-Pi](https://github.com/mcguirepr89/BirdNET-Pi) by
  [@mcguirepr89](https://github.com/mcguirepr89), continued by
  [@Nachtzuster](https://github.com/Nachtzuster/BirdNET-Pi), and takes ideas from
  [BirdNET-Pi Enhanced](https://github.com/zach7036/BirdNET-Pi-Enhanced-Version) by
  [@zach7036](https://github.com/zach7036) and
  [Avian Visitors](https://github.com/Twarner491/AvianVisitors) by
  [@Twarner491](https://github.com/Twarner491).
- The bird illustrations are painted from public-domain and CC0 reference photos; see
  [their credits](web-ui/public/illustrations/ATTRIBUTION.md).
