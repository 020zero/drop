# Security

DROP opens links that anyone could have written, and runs large media parsers on the result. This page explains what limits the damage.

## Network access (SSRF)

1. `security.py` checks the typed link: http or https only, no credentials, ports 80, 443, 8080 or 8443, no private, loopback, link-local or reserved addresses, and no disguised IP addresses.
2. `egress.py` is the real boundary. Worker processes are given one route out, a proxy on loopback that needs a random token. For every connection it resolves the name, refuses the host if any address is not public, and connects to the address it checked. Redirects, playlist segments and DNS rebinding get the same check as the original link.
3. Addresses found inside a post, such as a carousel's pictures, take the same route and get the same check. So do shortened links, which are followed and then checked again.
4. Formats that use RTMP, RTSP or similar protocols are never offered, because they would not use the proxy.

The proxy is a setting of the worker, not an operating system firewall. A flaw that let an attacker run code inside a worker could ignore it. For stronger isolation, run DROP in Docker or a virtual machine.

## Processing

- Each task runs in its own process with a clean environment and its own folder. It has no access to the database connection.
- On Windows a Job Object caps memory and process count, and ends the whole process tree on cancel, on timeout or if DROP stops.
- FFmpeg may only open local files, and only with an allow-list of formats, so a playlist disguised as a video cannot read other files.
- yt-dlp plugins, browser cookies, `file:` links and geo-bypass are off.
- There are limits on file size, disk use, duration, run time and queue length.

Workers run as your Windows user. They are separated from the server, but they are not a full sandbox against a flaw in FFmpeg or yt-dlp, so keep both updated.

## The local server

- It listens on 127.0.0.1 only.
- It checks the `Host` header, which stops DNS rebinding, and the `Origin` header, which stops other websites from sending it commands.
- Pages have a content security policy that allows scripts by hash. Downloads are sent as attachments.
- Previews, new jobs and uploads are rate limited.

**The normal mode has no accounts and one shared queue.** Do not put it on a network or the internet. Use public mode for that.

## The website

[The website](WEBSITE.md) has no server that could be attacked through a link. The visitor's browser makes the requests, so they cannot reach DROP's or anyone else's internal network from outside, and browsers do not let the page read a site that has not allowed it.

- A link to a private address is refused before anything is requested. A browser follows redirects by itself and only reports where they ended. DROP then throws away an answer from a private address, but it cannot prevent the request, and it does not see the stops in between. Nor does a browser say which address a name leads to. What protects devices in the visitor's network in these cases is the browser: a page can only read an answer that the device allows it to read, and current Chrome and Firefox ask the visitor before a public page reaches the local network.
- Files are recognised by their content, with limits on size and time. They are opened in a worker that is closed afterwards, inside the browser's own sandbox.
- No cookies are sent along. Names and titles from other sites are only ever shown as text, and are cleaned before they become file names.

## Public mode

[Public mode](HOSTING.md) lets strangers share one server.

- Every job belongs to the browser that made it, through a random `HttpOnly` cookie. The database only stores a hash of it. Anyone else asking for that job is told it does not exist.
- Requests, waiting downloads, uploads and open tabs are limited per internet address, so dropping the cookie does not reset them. IPv6 addresses count per /64 network.
- `X-Forwarded-For` is believed only with `DROP_BEHIND_PROXY`, and only the entry written by the proxy.
- Files, links and titles are deleted after an hour.

Workers of different visitors run as the same system user inside one container. A flaw in FFmpeg or yt-dlp could therefore expose other visitors' files from the last hour.

## Cleanup

| What | Removed |
| --- | --- |
| Working files | When the job ends |
| Previews | After 30 minutes |
| Uploaded files | After 6 hours |
| Finished files | After 24 hours |
| Everything temporary | Each time DROP starts |

History entries and their small thumbnails stay until you delete them.
