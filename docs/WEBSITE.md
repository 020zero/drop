# The website

<https://020zero.github.io/drop/> is DROP without a server. Files are converted by the visitor's own browser and never leave the device. It costs nothing to run, because GitHub Pages only hands out files.

It cannot download from links. Browsers do not let a page read media from another site, and most media sites need yt-dlp. A pasted link therefore leads to DROP on the visitor's own computer, and the page says why.

## Three engines, one interface

The interface only knows the `Engine` in `web/lib/engine/types.ts`. Which one it gets is decided when it is built.

| Build | Engine | Files | Links |
| --- | --- | --- | --- |
| `npm run build` | `server.ts` | DROP on this computer | DROP on this computer |
| `npm run build:site` | `browser/engine.ts` | In the page | Explains, and links to the release |
| `build:site` with `NEXT_PUBLIC_DROP_API` | `hybrid.ts` | In the page | On that server |

Pages that exist in only one of them end in `.local.tsx` or `.web.tsx`. The rules for bitrates, sizes and codecs are the same as in `backend/app/media.py`, so both give similar files.

## How a file is converted

1. **The browser's own encoder**, through WebCodecs and [Mediabunny](https://mediabunny.dev). It can use the video chip of the device. If the picture fits the new format as it is, it is only copied.
2. **FFmpeg as WebAssembly**, 32 MB before compression. It loads when a file needs it: AVI, WMV and FLV, GIFs, even volume, or a browser without the right encoder. It is kept afterwards, also for use without internet.

Every conversion has its own worker, which is closed when it ends. That is the only sure way to give memory back, and it makes Cancel immediate. Results are written to the browser's private disk space where possible, and deleted when the tab closes or on the next visit.

### Why FFmpeg runs on one core

FFmpeg's faster build needs shared memory. Browsers only allow that when the server sends two headers, `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`, and GitHub Pages cannot send them. A service worker can imitate them, but only after a reload on the first visit. It is not worth it, because most files never reach FFmpeg:

| 12 seconds, 1080p to 720p | Time |
| --- | --- |
| FFmpeg as WebAssembly, one core, as used here | 17 s |
| FFmpeg as WebAssembly, several cores | 5 s |
| FFmpeg on the desktop | 1.3 s |

## Measurements

One computer with 12 cores, Chrome, December 2026. Other devices will differ, and phones will be slower. No real phone was measured.

| | Time | Highest memory of the page |
| --- | --- | --- |
| 60 s of 1080p to 720p MP4 | 5.6 s | 243 MB |
| 60 s of 1080p to 720p WEBM | 10.0 s | 246 MB |
| 60 s of 1080p to MP3 | 0.9 s | 160 MB |
| 4 s of WMV to MP4, with FFmpeg | 2.0 s | 319 MB |

Memory that the browser uses outside the page, for example on the video chip, is not included. The first visit transfers about 200 KB before the page is ready. On a simulated slow 4G phone the main content appeared after 1.1 seconds. The offline copy, 3.9 MB before compression, follows in the background.

## What works where

| Browser | |
| --- | --- |
| Chrome and Edge | Everything. All website tests run in Chrome. |
| Firefox on a computer | The main tests run there. More files need the slower converter. |
| Safari | The main tests run in WebKit on a Mac, which is close to Safari but not the same. Before version 26, sound needs the slower converter. |
| Phones | Layouts are tested at 360 pixels in Chrome on a computer. Real phones are untested. Firefox for Android has no WebCodecs, so it is slow there. |

H.265, AV1 and VP9 are only offered where the browser has an encoder for them. The website does not make subtitles and does not open files with copy protection.

## Links to DROP on the same computer

The website can hand a link to DROP on your computer. It opens `http://localhost:8000/#link=…` in a new tab, as a normal link would, and copies the link. DROP fills in the field and waits. Nothing is requested until you press **Read this link**, because any website could open that address.

Letting the website control DROP directly was considered and not built:

- **It would open a door that is closed today.** DROP refuses every request from another site. An exception for `020zero.github.io` would trust everything ever published under that name, and need pairing codes, tokens and a way to withdraw them.
- **Browsers restrict it.** Chrome since version 142 and Firefox since 151 ask for permission before a public page may reach the local network. Safari's behaviour is not confirmed.
- **It gains little.** DROP's own page is one click away and does the same.

`localhost` is allowed from HTTPS pages as a link target, so no certificate has to be installed.

## Connecting a server later

The website does not have to be rebuilt from scratch when a server is affordable:

1. Run DROP in public mode as described in [Hosting](HOSTING.md).
2. Build the website with `NEXT_PUBLIC_DROP_API=https://your-server`. The page then reads links itself, keeps files on the device, and allows that one extra address in its security policy.
3. Serve both under **one address**, so that `/api` leads to DROP and everything else to the website.

This was tested on one computer with a proxy in front of both: a link went through the server and a file stayed in the page. With **two different addresses** it does not work yet. DROP sends no CORS headers, and its visitor cookie is not sent across sites. That has to be designed with care when the time comes. The texts on `/media-downloader/` need a new version then, too.

## Publishing

`.github/workflows/website.yml` builds the site, runs the tests on exactly those files, and publishes them if every test passes. To try it on your computer:

```powershell
cd web; npm run build:site; node site/serve.mjs
```

```powershell
cd web; npm run test:site
```

GitHub allows sites of up to 1 GB and about 100 GB of traffic a month. This one is 35 MB. Security headers cannot be set on GitHub Pages, so the content security policy is part of each page. It lets the page talk only to its own address. Protection against being shown inside another site's frame needs a header and is missing.

`robots.txt` only counts at the top of a host, so search engines do not find the one under `/drop/`. The owner has to submit `https://020zero.github.io/drop/sitemap.xml` in Google Search Console once.

## Search pages

There is a page for each task that the browser can really do, and one honest page about downloading that leads to the desktop version. There are no pages such as "YouTube downloader", because the website cannot do that.
