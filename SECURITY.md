# Security policy

## Supported versions

Only the latest release gets security fixes. Keep yt-dlp and FFmpeg updated as well, because they read files that strangers made.

## Report a vulnerability

Please do not open a public issue. Use **Security → Report a vulnerability** in this repository, which only the maintainer can read: <https://github.com/020zero/drop/security/advisories/new>.

Say which version you use, what an attacker could do, and how to reproduce it. This is a volunteer project, so there is no fixed response time and no bounty.

Things that matter most:

- reaching private or local network addresses through a link
- reading or writing files outside DROP's own folders
- running code through a link, a file name or a media file
- another website controlling a local DROP
- in public mode, seeing another visitor's files or history

Problems in yt-dlp, FFmpeg or Node.js themselves belong to those projects. Tell us too if DROP makes them worse.

[How DROP protects your computer](docs/SECURITY-DESIGN.md) explains the design and its known limits.
