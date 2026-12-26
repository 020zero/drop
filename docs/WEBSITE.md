# The website

<https://020zero.github.io/drop/> is DROP without a server. Files are converted by the visitor's own browser and never leave the device. Links from open platforms are fetched by the browser too, straight from their site. It costs nothing to run, because GitHub Pages only hands out files.

A web page may only read another site if that site allows it. Some open platforms do. YouTube, Instagram, Facebook, TikTok, Pinterest and most others do not, and DROP does not work around that: such a link leads to DROP on the visitor's own computer, and the page says why.

## Three engines, one interface

The interface only knows the `Engine` in `web/lib/engine/types.ts`. Which one it gets is decided when it is built.

| Build | Engine | Files | Links |
| --- | --- | --- | --- |
| `npm run build` | `server.ts` | DROP on this computer | DROP on this computer |
| `npm run build:site` | `browser/engine.ts` | In the page | Open platforms in the page. The rest is explained, with a link to the release |
| `build:site` with `NEXT_PUBLIC_DROP_API` | `hybrid.ts` | In the page | Open platforms in the page, the rest on that server |

Pages that exist in only one of them end in `.local.tsx` or `.web.tsx`. The rules for bitrates, sizes and codecs are the same as in `backend/app/media.py`, so both give similar files.

## Links the browser can read

| Site | What works | How it is read |
| --- | --- | --- |
| Wikimedia Commons | Files, categories of up to 60 files, pictures opened in Wikipedia | Commons API |
| Internet Archive | Items with sound, video or pictures. Not lent, streamed-only or restricted items, and not whole collections | Metadata API and the Archive's own `/cors/` address |
| Bluesky | Video, pictures and sound of public posts, as uploaded | Public API, then the account's own data server |
| Mastodon | Video, silent clips, sound and pictures of public posts, on servers that show them to visitors | The API of the server in the link |
| PeerTube | Every quality the instance has, sound, thumbnail. Not if the owner has turned downloads off | The API of the server in the link |
| Direct links | Video, sound and pictures, if the site allows other pages to read them | The link itself |

The readers are in `web/lib/engine/browser/links.ts`. Each returns the same description of what it found, so previews, choices, conversion and the queue are shared with files. Nothing is offered that the source does not have. If nothing needs converting, the file is saved exactly as the site has it. For sound, the smallest version that carries the full sound is fetched.

### Limits and checks

- Only `https` on its normal port. `http` links are upgraded. Links with a password, to private or local addresses, or to bare IPv6 addresses are refused. After a redirect the final address is checked too, but only once the browser has been there. See [Security](SECURITY-DESIGN.md#the-website).
- The type of a file is decided by its first bytes, never by its name or by what the server says. A web page or an unknown type is refused.
- At most 2 GB for one file, or 400 MB where the browser has no private disk space. The limit is checked before and during the transfer, because servers can state a wrong size.
- A server has 20 seconds to answer, and a transfer may not stand still for more than 30 seconds.
- An address that has expired is looked up again once. Then the job fails with a reason and can be retried.
- Three transfers run at a time, and one conversion.

## How a file is converted

1. **The browser's own encoder**, through WebCodecs and [Mediabunny](https://mediabunny.dev). It can use the video chip of the device. If the picture fits the new format as it is, it is only copied.
2. **FFmpeg as WebAssembly**, 32 MB before compression. It loads when a file needs it: AVI, WMV and FLV, GIFs, even volume, or a browser without the right encoder. It is kept afterwards, also for use without internet.

Every conversion has its own worker, which is closed when it ends. That is the only sure way to give memory back, and it makes Cancel immediate. Results are written to the browser's private disk space where possible, and deleted on the next visit.

### Why FFmpeg runs on one core

FFmpeg's faster build needs shared memory. Browsers only allow that when the server sends two headers, `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`, and GitHub Pages cannot send them. A service worker can imitate them, but only after a reload on the first visit. It is not worth it, because most files never reach FFmpeg:

| 12 seconds, 1080p to 720p | Time |
| --- | --- |
| FFmpeg as WebAssembly, one core, as used here | 17 s |
| FFmpeg as WebAssembly, several cores | 5 s |
| FFmpeg on the desktop | 1.3 s |

## Measurements

One computer with 12 cores, Chrome, December 2026. Other devices will differ, and phones will be slower. No physical phone was measured.

| | Time | Highest memory of the page |
| --- | --- | --- |
| 60 s of 1080p to 720p MP4 | 5.6 s | 243 MB |
| 60 s of 1080p to 720p WEBM | 10.0 s | 246 MB |
| 60 s of 1080p to MP3 | 0.9 s | 160 MB |
| 4 s of WMV to MP4, with FFmpeg | 2.0 s | 319 MB |

Memory that the browser uses outside the page, for example on the video chip, is not included. The first visit transfers about 200 KB before the page is ready. On a simulated slow 4G phone the main content appeared after 1.1 seconds. The offline copy follows once the page is ready.

### The offline copy

Every new visitor receives it, so its size decides how many visits fit into GitHub's traffic. It holds all pages and everything that converts common files, about 950 KB as sent. Three things are left out:

- **FFmpeg.** It is kept once a file needed it.
- **The AAC encoder.** Many browsers have one built in. `components/offline.tsx` asks, and `sw.js` adds DROP's where there is none, such as in Firefox.
- **Letters of other alphabets** in DROP's fonts. The system has fonts for them.

With a data saver on, the copy waits until a file or a link is used.

Links were read in 0.8 to 2.9 seconds, from pasting to the preview, over a home connection: 0.8 s for Mastodon and Commons, 1.4 s for a direct link, 1.9 s for PeerTube and the Internet Archive, and 2.9 s for Bluesky, where three servers have to be asked.

## What works where

| Browser | |
| --- | --- |
| Chrome and Edge | Everything. All website tests run in Chrome. |
| Firefox on a computer | The main tests run there. More files need the slower converter. |
| Safari | The main tests run in WebKit on a Mac, which is close to Safari but not the same. Before version 26, sound needs the slower converter. |
| Chrome on Android | The main tasks are tested in the real Chrome on a simulated Android 16 phone, with touches and Android's own file picker. No physical phone was used yet. |
| Firefox on Android | Untested. It has no WebCodecs, so it is slow. |
| Safari on iPhone | The main tasks are tested in Safari on a simulated iPhone with iOS 26, with the photo library, the list of files and the question before a download that iOS itself shows. No physical iPhone was used yet. |
| Samsung Internet | Untested. It is only offered for real Android phones. It uses Chrome's engine. |

H.265, AV1 and VP9 are only offered where the browser has an encoder for them. The website does not make subtitles and does not open files with copy protection.

### On phones

- **Encoder.** Many phones only write H.264 in its simpler profiles, Main or Baseline. Mediabunny asks for High, so `codecs.ts` asks for the best profile there is instead. Before that, FFmpeg did the work on one core, and 12 seconds of video were not finished after three minutes.
- **Screen.** DROP asks the browser to keep it on while there is work (`awake.ts`), because a phone that turns it off stops the page too. A browser may refuse, for example with a low battery. In Chrome a conversion went on while another app was in front for 25 seconds. A phone may still stop a page that is not in front, so it is best to leave it open.
- **Choosing files.** The usual file field makes Chrome on Android ask for the camera first, and then hides the names of videos and photos. `lib/pick.ts` opens Chrome's newer picker, which does neither.
- **Files on iPhones.** Safari there takes `audio/*` for videos, and greys out files of a kind that iOS does not know, MKV, WMA and CAF among them, even when the page names the ending. `lib/pick.ts` therefore lets everything be chosen there, except on the pages for pictures.
- **Large photos.** Safari on iPhones before iOS 18 leaves pictures of more than 16 megapixels empty and does not say so. DROP notices and suggests a smaller width. Chrome opens very large JPEGs smaller when a phone has little memory, for example 48 megapixels as 37 with 4 GB. DROP says so under the finished file. Safari only draws when the result is asked for, and loses a very large picture when drawing and writing it takes too long. DROP therefore makes it draw first. In case a picture is lost all the same, DROP compares the width and height of every JPG and PNG it writes with what they should be, and refuses such a file.
- **Large files** are read and written in pieces. A video of 1 GB became an MP3 in a tab that used about 370 MB of memory.

The tests for phones are `web/phone/android.mjs` and `web/phone/iphone/`. The workflows "Website on Android" and "Website on iPhone" start a phone on one of GitHub's machines, use the website and play every file that arrives. They are started by hand, for this website or another address. Such phones have no video chip of their own, so their speed says nothing about a real one.

## Links to DROP on the same computer

The website can hand a link to DROP on your computer. It opens `http://localhost:8000/#link=…` in a new tab, as a normal link would, and copies the link. DROP fills in the field and waits. Nothing is requested until you press **Read this link**, because any website could open that address.

Letting the website control DROP directly was considered and not built:

- **It would open a door that is closed today.** DROP refuses every request from another site. An exception for `020zero.github.io` would trust everything ever published under that name, and need pairing codes, tokens and a way to withdraw them.
- **Browsers restrict it.** Chrome since version 142 and Firefox since 151 ask for permission before a public page may reach the local network. Safari's behaviour is not confirmed.
- **It gains little.** DROP's own page is one click away and does the same.

`localhost` is allowed from HTTPS pages as a link target, so no certificate has to be installed.

## With a server behind it

The published website has no server. `compose.public.yaml` builds the same website with one: Caddy serves the pages, and passes `/api` on the same address to DROP in public mode. [Hosting](HOSTING.md) says how to start it. The visitor sees the same page and does the same things.

- **Files** stay in the page, as before.
- **A link** is read by the page if its site allows that. If not, the page hands it to the server at once, without a question. Several links pasted together all go to the server.
- **The cookie** that keeps visitors apart comes with the answer to `/api/health`, which the page asks for before anything else, because DROP no longer serves the page itself.
- **The offline copy** leaves `/api` alone.

To try it on one computer:

```powershell
cd web; $env:NEXT_PUBLIC_DROP_HOSTED='1'; $env:NEXT_PUBLIC_DROP_API='same'; npm run build:site; node site/hybrid.mjs
```

`npm run test:hybrid` uses it with real links. Which sites answer a server depends on the site and on where the server stands. YouTube, for example, asks machines in data centres to prove that they are human, and DROP does not work around that.

Two different addresses do not work, because DROP sends no CORS headers and its cookie is not sent across sites. So a website with a server has the server's address. The one on GitHub Pages stays as it is, without a server.

## Publishing

`.github/workflows/website.yml` builds the site, runs the tests on exactly those files, and publishes them if every test passes. A pull request is tested in Chrome, Firefox and, on a Mac, WebKit. When exactly the same sources are published afterwards, the Mac is not used a second time, because GitHub has few of them for free. To try it on your computer:

```powershell
cd web; npm run build:site; node site/serve.mjs
```

```powershell
cd web; npm run test:site
```

GitHub allows sites of up to 1 GB and about 100 GB of traffic a month. This one is 35 MB. Security headers cannot be set on GitHub Pages, so the content security policy is part of each page. It lets the page talk only to its own address. Other sites are contacted by the worker alone, a separate script that has no access to the page and only accepts the checks above. Protection against being shown inside another site's frame needs a header and is missing.


## Search pages

There is a page for each task that the browser can really do, and one for each open platform it can really read. `/media-downloader/` says what works here and what needs the desktop version. There are no pages such as "YouTube downloader", because the website cannot do that. All of them are the same tool with one field.

They are described in `web/lib/tools.ts`:

| List | Pages | Linked from |
| --- | --- | --- |
| `TOOLS` | One for each kind of task | The row of tools on every page |
| `TASKS` | Narrower tasks that start with other settings, such as MOV to MP4 | An answer on the page they belong to |
| `SOURCES` | Open platforms | `/media-downloader/` |

**A new page needs a reason.** It has to start the tool in a way that no other page does, and answer questions that only come up there. Try the conversion with real files before writing about it. Pages that only repeat another one with different words are not accepted, because they help nobody.

`web/lib/seo.tsx` writes the title, description, address and preview of each page, and tells search engines in [structured data](https://schema.org) what it is: the project, the website, the tool and the way to it. It only repeats what a reader finds too. There are no ratings, because nobody has given any. A test reads every page without running its scripts, and fails if a title is used twice, a link leads nowhere, or a page is missing from the sitemap or cannot be reached.

### What an address in a folder cannot do

Google sets [the name](https://developers.google.com/search/docs/appearance/site-names) and [the icon](https://developers.google.com/search/docs/appearance/favicon-in-search) of a result once per host, and [`robots.txt`](https://developers.google.com/crawling/docs/robots-txt/create-robots-txt) only counts at the top of one. The website lives in a folder of `020zero.github.io`, so results show that host instead of "DROP", and the `robots.txt` under `/drop/` has no effect. Nothing blocks search engines, because the host has no other rules. A host of its own would solve all three. For such a move, `DROP_SITE_BASE` sets the folder, and `SITE` in `site/build.mjs` and `lib/tools.ts` the host.

### Google Search Console

Search engines find the pages on their own, but only its owner can see how a website does in Google and report the sitemap there.

1. Open [Search Console](https://search.google.com/search-console), choose **URL prefix**, and enter `https://020zero.github.io/drop/` with the slash at the end. The other kind, Domain, needs access to the DNS of `github.io`.
2. Choose **HTML tag** and copy the code inside `content="…"`. It is not secret, since every visitor can read it.
3. Put it into `VERIFICATION` in `web/lib/seo.tsx`, publish the website, and press **Verify**. The code has to stay there.
4. Under **Sitemaps**, enter `sitemap.xml`.
5. Enter a page's address at the top to see whether Google knows it, and **Request indexing** for the most important ones.

Being in the sitemap does not mean being in Google. The page report says which ones are, and that can take weeks. [Bing Webmaster Tools](https://www.bing.com/webmasters) can take everything over from there.

## Privacy

[The privacy page](https://020zero.github.io/drop/privacy/) is part of the website. In short:

- Files from the device are never sent anywhere.
- When a link is read, the site in it and its media servers see the visitor's IP address, browser, the address of this website's host and what was asked for. There is no server in between that could hide it. Cookies and sign-ins are not sent.
- Links to sites that need the app are recognised by their address, and nothing is requested from them.
- There are no accounts, cookies, statistics or ads. GitHub logs the IP addresses of visitors to the page itself.
