# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.2.0] - 2026-12-26

### Added

- For your own server: `compose.public.yaml` now serves the website itself with DROP behind the same address. Files stay in the visitor's browser, and only links that a web page may not read go to the server. The website on GitHub Pages stays without a server.
- Website: pages that start with the right settings for extracting audio without loss, MOV to MP4, compressing a video to a size in MB, WEBP to JPG, PNG to JPG and JPG to PNG.

### Changed

- Website: the copy for use without internet is a third smaller and is stored after the page is ready. With a data saver on, it is only stored once you use DROP.
- Website: lines no longer move when the fonts arrive.
- Website: DROP asks phones to keep the screen on while files are converted, and small links are easier to touch.
- Website: Chrome on Android opens its newer file picker. It does not ask for the camera first, and files keep their names.

### Fixed

- A size such as "Up to 360p" now also holds for links that do not say how large their video is. Before, the video arrived in its original size.
- When Instagram or Facebook shows nothing to visitors without an account, DROP says so and no longer blames the post alone.
- When YouTube refuses to answer, DROP gives the reason and not a general error.
- On Linux, a conversion ends together with the server. It could go on alone when the server was stopped by force.
- Public mode: DROP says that it is away when only the web server in front of it answers, and the page reconnects by itself, also after its cookie was deleted.
- Compressing to a target size no longer makes a small video larger. One that is already below it is saved without compressing it, and what has to be converted or cut gets no more data than it had.
- The preview of a link no longer disappears when the same link is pasted again.
- Facebook videos saved as MP4 are H.264, which plays in more places, whenever Facebook has it in the chosen size. Before, some arrived as AV1 or VP9.
- Some YouTube Shorts arrived as AV1 because that version is a few lines larger than the H.264 one. They count as the same size now.
- A shared Facebook link that only opens for signed-in accounts now says so.
- Website: many phones only write H.264 in a simpler profile. DROP now uses it, where it fell back to the slow converter before.
- Website: iPhones greyed out songs, MKV videos and some other files in their list, so those could not be converted there. They can be chosen now.
- Website: the text in the field fits on narrow phones.
- Website: iPhones before iOS 18 could not convert photos of more than 16 megapixels. DROP now says so and can make them smaller.
- Website: Chrome on phones with little memory opens very large photos smaller. DROP now says so.
- Website: a slow iPhone could turn a photo of 48 megapixels into a single black dot. DROP now lets Safari finish drawing first, and never saves a picture that the browser lost.
- Website: the finished size is now checked for old formats such as AVI and WMV too. If it came out above the target, DROP tries again with less data.

## [1.1.0] - 2026-12-24

### Added

- A website at <https://020zero.github.io/drop/> that converts, compresses and trims video, audio and images on the visitor's own device. Your files are not uploaded, and converting them works without internet after the first visit.
- The website also reads links from Wikimedia Commons, the Internet Archive, Bluesky, Mastodon and PeerTube, and direct links to media, without a server in between. Links to other sites lead to the version for your computer.
- Links can be handed from the website to DROP on the same computer. DROP does not read them until you agree.

### Changed

- The interface talks to an exchangeable engine: a DROP server, the browser, or both. See [The website](docs/WEBSITE.md).

## [1.0.0] - 2026-12-23

First public release.

### Included

- One field for every link. DROP detects videos, audio, photos, GIFs, posts with several files and playlists.
- Video as MP4, MKV, WebM or MOV, audio as MP3, M4A, AAC, Opus, FLAC, WAV or the original, and images as published or as JPG, PNG or WebP.
- Trimming, compression, target size, codec, subtitles, thumbnails, video frames, loudness, sample rate, channels, resizing and control over tags and camera details.
- Conversion of your own files.
- A queue with live progress, cancel and retry, and a searchable history.
- Protection against links to private networks, separate worker processes with limits, and automatic cleanup.
- A public mode in which every browser has its own queue, and scripts for a temporary link through Cloudflare.
- A portable version for Windows that brings its own Python.

[Unreleased]: https://github.com/020zero/drop/compare/v1.2.0...main
[1.2.0]: https://github.com/020zero/drop/releases/tag/v1.2.0
[1.1.0]: https://github.com/020zero/drop/releases/tag/v1.1.0
[1.0.0]: https://github.com/020zero/drop/releases/tag/v1.0.0
