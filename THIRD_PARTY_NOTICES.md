# Third-party notices

DROP's own code is licensed under GPL-3.0-or-later. It uses the work below, which stays under its own licenses. Versions are pinned in `backend/requirements.txt` and `web/package-lock.json`. This list was checked on 23 December 2026.

## Python packages

Installed by `setup.ps1`, and included in the portable Windows version with their license files in `runtime\Lib\site-packages\*.dist-info`.

| Package | License |
| --- | --- |
| yt-dlp | Unlicense |
| yt-dlp-ejs | Unlicense, MIT and ISC |
| mutagen | **GPL-2.0-or-later** |
| certifi | MPL-2.0 |
| requests, opentelemetry-api | Apache-2.0 |
| packaging | Apache-2.0 or BSD-2-Clause |
| pycryptodomex | BSD and public domain |
| FastAPI, Pydantic, pydantic-core, annotated-types, annotated-doc, typing-inspection, AnyIO, h11, urllib3, charset-normalizer, Brotli | MIT |
| Uvicorn, Starlette, Click, websockets, idna, colorama | BSD-3-Clause |
| typing-extensions | PSF-2.0 |
| pip (portable version only) | MIT |

pytest (MIT) and HTTPX (BSD-3-Clause) are only used for the tests.

## The interface

| Package | License |
| --- | --- |
| Next.js, React, React DOM, scheduler, Tailwind CSS | MIT |
| @swc/helpers | Apache-2.0 |
| Lucide icons | ISC. Parts derived from Feather are MIT |
| Simple Icons | CC0-1.0 |
| Inter, JetBrains Mono, Space Grotesk, packaged by Fontsource | SIL Open Font License 1.1 |

Build tools such as TypeScript, esbuild (MIT), Playwright (Apache-2.0), Lightning CSS (MPL-2.0), sharp and libvips (Apache-2.0, LGPL-3.0-or-later) and caniuse-lite (CC-BY-4.0) are installed by npm and are not part of the built interface.

The logos of YouTube, Instagram and other services are trademarks of their owners. They only show which links DROP can read. DROP is not affiliated with or endorsed by any of them.

## The website

<https://020zero.github.io/drop/> also contains the work below, which is not in the desktop version. Their full license texts are in [licenses.txt](https://020zero.github.io/drop/licenses.txt) there.

| Package | License |
| --- | --- |
| Mediabunny and its MP3, AAC and FLAC encoders | MPL-2.0 |
| [LAME](https://lame.sourceforge.io), inside the MP3 encoder | LGPL-2.0-or-later |
| FFmpeg, inside the AAC encoder | LGPL-2.1-or-later |
| libFLAC, inside the FLAC encoder | BSD-3-Clause |
| FFmpeg with x264, x265 and other parts, as `@ffmpeg/core` | GPL-2.0-or-later. Its source and build steps are at [ffmpegwasm/ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10) |

## The Android app

The app contains DROP, the Python packages and the interface above, and the work below. Every license text is in the app under *Licenses*. The versions, the addresses of the sources and the steps to build them are in [android/native](android/native).

| Work | License |
| --- | --- |
| FFmpeg, built with the parts below | GPL-3.0-or-later |
| x264, x265 | GPL-2.0-or-later |
| [LAME](https://lame.sourceforge.io) | LGPL-2.0-or-later |
| Opus, libvpx, libwebp | BSD-3-Clause |
| libaom, dav1d | BSD-2-Clause |
| QuickJS, in the version of quickjs-ng | MIT |
| Python for Android, from python.org | PSF-2.0 |
| OpenSSL, inside Python | Apache-2.0 |
| libffi, Zstandard, bzip2, inside Python | MIT, BSD-3-Clause, bzip2-1.0.6 |
| SQLite, liblzma, inside Python | Public domain |
| Standard library of Kotlin | Apache-2.0 |

## Programs that DROP runs

| Program | License | How it gets to you |
| --- | --- | --- |
| FFmpeg, the "essentials" build by gyan.dev | GPL-3.0, because it includes x264, x265 and other GPL parts | `setup.ps1` downloads it from the maker's [GitHub releases](https://github.com/GyanD/codexffmpeg/releases) or <https://www.gyan.dev/ffmpeg/builds/>. Its source is linked there. DROP does not redistribute it. |
| Node.js | MIT, plus the licenses of its components | `setup.ps1` downloads it from <https://nodejs.org>. |
| cloudflared | Apache-2.0 | Only if you use the sharing scripts. Downloaded from Cloudflare's GitHub releases. |
| Python | PSF-2.0, plus the licenses of its components | You install it. The portable version includes the official embeddable package. |

FFmpeg and Node.js run as separate programs. Some formats, such as H.264, H.265 and AAC, are covered by patents in some countries. A copyright license does not include patent rights.

## Pictures in the documentation

The screenshots show *Big Buck Bunny*, © 2008 Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), <https://peach.blender.org>.
