<p align="center"><img src="docs/assets/banner.png" alt="drop. One link. Every supported format." width="100%"></p>

<p align="center">
  <a href="https://github.com/020zero/drop/actions/workflows/ci.yml"><img src="https://github.com/020zero/drop/actions/workflows/ci.yml/badge.svg" alt="Automatic tests"></a>
  <a href="https://github.com/020zero/drop/releases/latest"><img src="https://img.shields.io/github/v/release/020zero/drop?color=C5FA75&labelColor=17191C" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-C5FA75?labelColor=17191C" alt="License: GPL-3.0-or-later"></a>
</p>

DROP is a free, open-source media converter and downloader. It turns video into MP3, compresses and trims video, converts audio and images, and saves media from links. No ads, no account, no tracking and no upload to a cloud service.

There are two ways to use it:

| | [**In your browser**](https://020zero.github.io/drop/) | [**On your Windows computer**](#install) |
| --- | --- | --- |
| Install | Nothing. It also works offline once the first visit has loaded in full, or after the first file if your browser saves data. | Unpack a ZIP and start it |
| Your files | Converted on your device and never uploaded | Converted on your computer |
| Links | Bluesky, Mastodon, PeerTube, Internet Archive, Wikimedia Commons and direct links | Those and [many more sites](#sites), such as YouTube, Instagram and Facebook |
| Works on | Any computer with a current browser. It is made for phones too, but so far only tested on [simulated ones](docs/WEBSITE.md#what-works-where). | Windows 10 and 11, or Linux with Docker |

**Go straight to a task:** [Video to MP3](https://020zero.github.io/drop/video-to-mp3/) · [Extract audio](https://020zero.github.io/drop/extract-audio/) · [Audio converter](https://020zero.github.io/drop/audio-converter/) · [MP3 cutter](https://020zero.github.io/drop/audio-trimmer/) · [Video converter](https://020zero.github.io/drop/video-converter/) · [MOV to MP4](https://020zero.github.io/drop/mov-to-mp4/) · [Video compressor](https://020zero.github.io/drop/video-compressor/) · [Compress to a size](https://020zero.github.io/drop/compress-video-to-size/) · [Video trimmer](https://020zero.github.io/drop/video-trimmer/) · [Video to image](https://020zero.github.io/drop/video-to-image/) · [Image converter](https://020zero.github.io/drop/image-converter/) · [WEBP to JPG](https://020zero.github.io/drop/webp-to-jpg/) · [PNG to JPG](https://020zero.github.io/drop/png-to-jpg/) · [JPG to PNG](https://020zero.github.io/drop/jpg-to-png/)

> [!IMPORTANT]
> Only download media that you own or have permission to use. DROP does not bypass DRM, logins, paywalls, regional limits or bot checks. See [Responsible use](#responsible-use).

![DROP on a desktop, showing a video link with its Video, Audio and Image buttons](docs/screenshots/desktop-video.png)

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/mobile-video.png" alt="Phone layout with video options"></td>
    <td width="33%"><img src="docs/screenshots/mobile-audio-menu.png" alt="Phone layout with the audio format menu"></td>
    <td width="33%"><img src="docs/screenshots/mobile-image-options.png" alt="Phone layout with image options"></td>
  </tr>
</table>

## Contents

[Install](#install) · [Features](#features) · [Formats](#formats) · [Sites](#sites) · [Troubleshooting](#troubleshooting) · [Security and privacy](#security-and-privacy) · [Responsible use](#responsible-use) · [How it works](#how-it-works) · [Contributing](#contributing) · [License](#license)

## Install

This is about the version for your computer. [The website](https://020zero.github.io/drop/) needs no installation.

DROP needs 64-bit Windows 10 or 11. It was tested on Windows 11.

### Portable version, the easy way

1. Download `DROP-…-windows-x64.zip` from the [latest release](https://github.com/020zero/drop/releases/latest).
2. Right-click it, choose **Extract All**, and open the extracted folder.
3. Double-click **`start.bat`**.

The first start downloads FFmpeg and Node.js, about 155 MB, and checks their checksums. Then DROP opens at <http://localhost:8000>. Keep its window open while you use it, and press Ctrl+C there to stop.

The files are not signed, so Windows may show a warning. Compare the ZIP's checksum with the one on the release page first:

```powershell
Get-FileHash .\DROP-*-windows-x64.zip
```

### From source, with one click

You need Python 3.11 or newer. If you do not have it, run `winget install Python.Python.3.12`.

[Download the source code](https://github.com/020zero/drop/archive/refs/heads/main.zip) and extract it, or clone it:

```powershell
git clone https://github.com/020zero/drop.git
```

Then double-click **`start.bat`**. The first start sets everything up, which takes a few minutes and about 1.2 GB.

### From source, by hand

This is what `setup.ps1` does for you. You need Python 3.11+, Node.js 24 and FFmpeg on your PATH.

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend\requirements.txt
cd web; npm ci; npm run build; cd ..
.\.venv\Scripts\python backend\run.py
```

Nothing is added to your PATH and no administrator rights are needed. To uninstall, delete the folder.

### Docker

```powershell
docker compose up --build
```

Then open <http://localhost:8000>. The container runs without root, with a read-only file system and no extra privileges. It is built and tested on Linux with every change.

## Features

- **One field for every link.** DROP finds out whether it holds a video, audio, a photo, a GIF, a post with several files or a playlist, and shows only the choices that apply.
- **Three buttons decide what you get:** Video, Audio or Image, each with its own formats and quality levels.
- **More options:** trim, compress, aim for a file size, choose a codec, level the loudness, set sample rate and channels, resize, and keep or remove tags, cover art, camera and location details.
- **Your own files:** drop them anywhere on the page to convert, compress or trim them.
- **Several at once:** paste many links, pick items from a post or playlist, or save a post as one ZIP.
- **Subtitles, thumbnails and single frames** of a video.
- **A queue** with live progress, cancel and retry, and a searchable **history**.
- **Works with a keyboard and on small screens.** The layout is tested from 320 to 1920 pixels wide in Chrome.

## Formats

| | Save as | Quality |
| --- | --- | --- |
| **Video** | MP4, MKV, WebM, MOV | The resolutions the source really has. Codec, quality level or target size are optional. |
| **Audio** | MP3, M4A, AAC, Opus, FLAC, WAV, or the original without converting | 96 to 320 kbps where the format has bitrates, 16 or 24 bit for FLAC and WAV |
| **Image** | As published, JPG, PNG, WebP | Original to custom percentage, with resizing |
| **GIF** | GIF, MP4, WebM | GIFs of up to a minute can be made from any video |
| **Subtitles** | SRT, VTT, or inside the video | |

Converting never adds quality. A FLAC made from an MP3 is larger, not better, and DROP does not offer resolutions the source lacks.

## Sites

A file was downloaded and inspected from each of these in December 2026, from a home connection:

YouTube, Instagram, Threads, X, Facebook, Pinterest, Tumblr, Bluesky, Mastodon, Telegram, LinkedIn, GIPHY, Tenor, Imgur, Flickr, SoundCloud, Twitch and Kick clips, TED, Internet Archive, Wikimedia Commons, BiliBili, PeerTube, Odysee, Loom, Coub, and direct links to media files.

DROP reads links with [yt-dlp](https://github.com/yt-dlp/yt-dlp), so many more may work. [Platforms](docs/PLATFORMS.md) says exactly what was tested on each site.

**Known limits**

- Only public media. Stories, WhatsApp statuses, private accounts and age-restricted videos need a login, which DROP does not support.
- No services with DRM, such as Netflix, Disney+, Spotify or Apple Music.
- No live streams in progress.
- Vimeo, Dailymotion, Bandcamp, Reddit, Rumble and 9GAG refuse tools like DROP. Some networks block TikTok.
- Sites change often. A site that worked yesterday can stop until yt-dlp is updated.
- Reading a link takes a few seconds, because the site has to answer.

## Troubleshooting

**A site stopped working?** Update yt-dlp and restart DROP. That is the usual fix.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\update-ytdlp.ps1
```

| Problem | What to do |
| --- | --- |
| Port 8000 is in use | Copy `.env.example` to `.env`, set `DROP_PORT` and restart. |
| "Resolves to a private network address" | Your internet provider may block the site. See [Platforms](docs/PLATFORMS.md). |
| "Only shows stories to signed-in accounts" | If it is yours, save it in the app and add the file to DROP. |
| "Sign in to confirm you're not a bot" | The site distrusts your connection. This is common on servers and VPNs. DROP does not work around it. |
| Converting is slow | Choose "Keep original" for the codec, turn compression off, and untick exact trimming. |
| Trimming a long video takes a while | The whole file is downloaded first and then cut. |
| The first start fails | Check your internet connection and run `start.bat` again. It continues with what is missing. |

Every setting is explained in [`.env.example`](.env.example). Still stuck? [Open an issue](https://github.com/020zero/drop/issues/new/choose).

## Security and privacy

- DROP listens on your own computer only. Other websites cannot send it commands.
- Links that lead into your private network are refused, also after redirects.
- Every download runs in its own process with limits on memory, time and size.
- DROP collects nothing and has no telemetry. It connects to the sites you paste, and for setup to GitHub or gyan.dev for FFmpeg, nodejs.org, and, when you run from source, the Python and npm package indexes.
- Your history stays in a database in the `data` folder until you delete it. Finished files are deleted from there after 24 hours. Your browser keeps the copy you saved.

These measures limit damage but are not a full sandbox. [The security design](docs/SECURITY-DESIGN.md) lists what is and is not covered. Please report vulnerabilities [privately](SECURITY.md).

**Do not put the normal mode on a network or the internet.** It has no accounts, and everyone would share one queue. To share DROP, use the separate public mode described in [Hosting](docs/HOSTING.md).

## Responsible use

DROP is meant for media you made, media in the public domain, media under a license that allows copying, and media whose owner gave you permission.

- **Copyright:** being able to see something online does not mean you may copy it. The rules differ by country, and following them is up to you.
- **Terms of service:** many sites, including YouTube and Instagram, restrict downloading in their terms, even when copyright law would allow it.
- **Protected content:** DROP refuses media with DRM and media behind logins. Changes that get around such protection are not accepted.
- **Other people:** do not republish someone's photos or videos without asking.

DROP is not affiliated with any of the sites it can read. Their names and logos belong to their owners. Nothing here is legal advice.

## How it works

DROP is one program on one port. FastAPI serves the ready-built interface and the API, and starts a separate process for every task.

```mermaid
flowchart TD
  browser["Browser<br>Next.js interface"] -->|"localhost:8000"| server["Server<br>FastAPI, queue, SQLite"]
  server -->|"one process per task"| worker["Worker<br>yt-dlp, FFmpeg"]
  worker -->|"only way out"| proxy["Proxy<br>refuses private addresses"]
  proxy --> sites["The site you pasted"]
  worker --> files["Finished file"]
  files --> browser
```

```
backend/app/
  main.py       HTTP API, request guards, serves the interface
  jobs.py       previews, queue, cleanup
  runner.py     starts and limits worker processes
  worker.py     one task: yt-dlp, FFmpeg, output files
  posts.py      reads posts with photos, GIFs or several files
  egress.py     proxy that enforces the public-address rule
  security.py   link validation
  formats.py    chooses which formats to download
  media.py      FFmpeg commands
web/            Next.js interface, exported as static files
  lib/engine/   where the work happens: a server, the browser, or both
  site/         builds the website for GitHub Pages
scripts/        development, tests, updates and the portable build
```

## Contributing

Bug reports and pull requests are welcome. [Contributing](CONTRIBUTING.md) explains the setup, the tests and what DROP will not do. Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md). Changes are listed in the [changelog](CHANGELOG.md).

| Command | Purpose |
| --- | --- |
| `scripts\dev.ps1` | Interface with hot reload on port 3000, API on port 8000 |
| `scripts\test.ps1` | Backend tests with real media files |
| `npm run test:e2e` in `web` | Browser tests in Chrome |
| `npm run build:site`, then `npm run test:site` in `web` | Builds and tests [the website](docs/WEBSITE.md) |
| `scripts\build-portable.py` | Builds the portable version |

## License

Copyright © 2026 [020zero](https://github.com/020zero)

DROP is free software. You can redistribute it and change it under the terms of the [GNU General Public License](LICENSE), version 3 or, at your option, any later version. It comes without any warranty.

It builds on yt-dlp, FFmpeg, FastAPI, Next.js and other projects. Their licenses are in [Third-party notices](THIRD_PARTY_NOTICES.md). The screenshots show *Big Buck Bunny*, © 2008 Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
