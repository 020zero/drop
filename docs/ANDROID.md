# DROP on Android

A prototype. It is not released, and no physical phone has been used yet.

A website cannot read YouTube, Instagram, Facebook or Pinterest links, because those sites do not allow other websites to fetch from them. An app is not bound by that rule. So this app runs DROP's own server and FFmpeg on the phone, and shows DROP's own interface. There is no other server and no account, and no computer has to be running.

## Parts

| Part | What it is |
| --- | --- |
| `app/` | A small Kotlin app: one window, the service that keeps downloads going, and saving into the Downloads folder |
| `native/` | Builds FFmpeg, QuickJS and a starter for Python from the makers' sources, with checksums |
| `wheels.sh` | Builds three Python packages whose makers offer none for Android |
| `engine.py` | Puts Python from python.org, the packages, `backend/`, the interface and all license texts into the app |
| `test/` | Uses the app on a phone or emulator and plays every file that arrives |

`backend/` and `web/` are the same files that DROP uses on a computer. The app builds the interface with `NEXT_PUBLIC_DROP_APP=1`.

## How a link is saved

1. Another app shares a link, or it is pasted. The page asks the server on the phone, as it does on a computer.
2. A separate process reads the link with yt-dlp. Every connection goes through DROP's proxy, which refuses private addresses.
3. FFmpeg joins or converts what was downloaded.
4. The service copies the result into the Downloads folder. It has a notification with the progress and a Cancel button, so this also works while another app is in front.

YouTube and others offer more than 1080p only as AV1 or VP9, which many phones cannot play in that size. For such a video the app starts with the largest size in H.264, called "Best for phones". The larger ones stay in the list.

YouTube hands out its addresses in a form that only its own script can read. yt-dlp needs a script engine for that. The app uses the phone's web engine, in a page without network, and falls back to QuickJS.

## Staying current

Sites change every few weeks, and only a newer yt-dlp can read them then. The app asks PyPI, where yt-dlp is published, once a day for a newer version. That is about 1 KB, and 3 MB when there is one. It uses the new version only if its checksum is right and it starts, and keeps the old one otherwise. This works like `scripts/update-ytdlp.ps1` on a computer. Everything else in the app only changes with a new version of the app.

## Protection

- Android lets every app connect to ports on the phone. The server therefore only answers requests with a key that is new at every start and never leaves the app. It listens on `127.0.0.1` only.
- The server picks a free port itself and tells the app, so no other app can take that port first.
- The server ends when the app ends.
- Android may end the server to get memory back. While DROP is open it starts again at once, otherwise when DROP is opened. A notification says what was not finished, as for every download that fails while another app is in front, and the queue offers to try it again.
- The app asks for no access to photos, files, contacts or location. It needs the internet, a notification while it works, and permission to stay awake meanwhile.
- The phone's backup does not include the app's data.

## Limits

- Android 10 or newer, with an up-to-date Android System WebView or Chrome (version 111 or newer).
- Only 64-bit phones (`arm64-v8a`), which is nearly every phone sold with Android 10 or newer.
- Android allows this kind of background work for six hours a day.
- Instagram and Facebook show some posts only to people who are signed in, and at times turn away every visitor without an account. DROP has no accounts and says so in both cases.

## Building

The workflow `.github/workflows/android.yml` builds the app and tests it. It needs nothing but GitHub's free machines. The package for phones is the artifact `apk-arm64-v8a`.

It runs on Android 10, 14 and 16 in the emulator, and on Android 14 and 15 on a real ARM processor, the kind that phones have. GitHub's are new and fast, so `test/processor.sh` also runs every program as if the phone had a Cortex-A53 from 2012, which cheap phones used for years. YouTube turns away machines in data centres, and DROP does not get around that. So YouTube can only be tested over a normal connection.

The case "the screen is off and the phone sleeps" puts the phone into its deepest sleep, where Android takes the network and the processor away from nearly every app. `LONG=best` makes that a conversion of several minutes.
