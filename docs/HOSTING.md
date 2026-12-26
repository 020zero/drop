# Hosting DROP for anyone

DROP needs a real server: Python, FFmpeg, and room for large temporary files. Static hosts such as Vercel, Netlify or GitHub Pages cannot run it. [The website](WEBSITE.md) is a smaller version that needs no server. `compose.public.yaml` puts that website in front of DROP, so files stay with the visitor and only links use the server.

**Status:** the temporary link below was tested over the internet from Windows. `compose.public.yaml` with Caddy and the website was started and used on one of GitHub's Linux machines. The server script, a real domain and an Arm processor have not been tried yet.

## A temporary link from this PC

Free, with no account and no card. Double-click `online.bat` to run DROP in the background, with the public link and your private copy. `offline.bat` stops both. The computer has to stay on and awake. Logs are in `data/logs`.

To run only the public link in a window of its own, double-click `share.bat`, or run:

```powershell
.\share.bat
```

It prints an address such as `https://some-random-words.trycloudflare.com`. Press Ctrl+C to take DROP offline.

- It runs a separate copy in public mode, with its own data in `data\public`. Visitors never see your own downloads.
- Downloads go through your PC and your internet connection, so sites see your address.
- The link works only while the PC is awake and the window is open. Every start gives a new address.
- Cloudflare offers these links for testing and development only, so share it with people you know.
- Cloudflare limits the size of uploads. Large files may be refused when visitors add them from their computer.

## What you take on

- You run a public downloader. Complaints about copyright and abuse come to you, and to your host. Check that your host's terms allow it, and set `DROP_ABUSE_CONTACT`.
- YouTube, Instagram and others often refuse requests from data centres. Expect some sites that work at home to fail on a server. DROP does not work around this.

## What public mode changes

- Each browser gets a random cookie and only ever sees its own queue, files and history. There is no login, so clearing cookies loses access.
- Files, links and titles are deleted after one hour.
- Limits are lower: 500 MB and 60 minutes per file, 5 waiting downloads per internet address, and fewer requests per minute. Every limit can be changed in `.env`.

## A free server: Oracle Cloud Always Free

Checked in December 2026. Reports put the free Arm allowance at 2 cores and 12 GB of memory, so check the current figure while creating the server. Oracle can stop free servers that sit idle.

1. Create an account at <https://www.oracle.com/cloud/free/>.
2. Create a compute instance: image **Ubuntu 24.04**, shape **VM.Standard.A1.Flex** within the free allowance, a 100 GB boot disk if your allowance covers it, and your SSH public key.
3. In the subnet's security list, allow incoming TCP on ports 80 and 443 from `0.0.0.0/0`.
4. Point a domain name at the server's public address. A free name from a service such as DuckDNS works.

## Start it

Copy the project to the server without `.venv`, `.tools`, `data` and `web/node_modules`. Then, in the project folder on the server:

```bash
printf 'DROP_DOMAIN=your.domain\nDROP_ABUSE_CONTACT=you@example.com\n' > .env
sudo bash scripts/server-setup.sh
```

The script installs Docker, opens ports 80 and 443, keeps containers away from the cloud's metadata service, and starts DROP behind Caddy, which obtains the HTTPS certificate.

## Keep it running

| Task | Command |
| --- | --- |
| Update DROP and yt-dlp | `sudo docker compose -f compose.public.yaml build --pull && sudo docker compose -f compose.public.yaml up -d` |
| See logs | `sudo docker compose -f compose.public.yaml logs -f drop` |
| Take it offline | `sudo docker compose -f compose.public.yaml down` |
