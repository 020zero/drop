"""Isolated worker. One process per task, started by runner.py.

Reads a JSON spec from stdin, writes JSON events to stdout, then exits. It never
touches the database or the web server, and it has no way out to the network
other than the egress proxy given in its spec.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import signal
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from itertools import count
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

if __package__ in (None, ""):  # started as a script with python -I
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
if "DROP_YTDLP" in os.environ:  # a newer one than DROP came with
    sys.path.insert(0, os.environ["DROP_YTDLP"])

from app import formats, media, picture_tags, posts, scripts  # noqa: E402
from app.errors import DropError, explain  # noqa: E402
from app.names import safe_name  # noqa: E402
from app.platforms import site_name  # noqa: E402
from app.security import validate_url  # noqa: E402

_events = sys.stdout
sys.stdout = sys.stderr  # stray prints must not corrupt the event stream

IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
               "image/avif": "avif", "image/bmp": "bmp", "image/tiff": "tiff"}
SUBTITLE_EXTS = ("srt", "vtt", "ass")
MAX_GIF_SECONDS = 60
AGENT = "DROP/1.0 (self-hosted media downloader)"
PICTURE_HEADERS = {"User-Agent": AGENT, "Accept": "image/*"}  # without Accept, some hosts answer with a web page

_span = [0, 1]  # which item of a post is being worked on, and how many there are


def stop_everything() -> None:
    """The server is gone, for example because Android wanted its memory back. FFmpeg would otherwise go on alone. On Windows the job object ends both."""
    if os.name != "nt" and os.getpgrp() == os.getpid():  # runner.py gives every worker its own group
        os.killpg(0, signal.SIGKILL)
    os._exit(1)


def emit(event: str, **data: Any) -> None:
    if event == "progress" and _span[1] > 1:
        # Sizes and times are only known for the current item, so show the share of the whole instead.
        done = _span[0] + (data.get("percent") or 0) / 100
        data.update(percent=done * 100 / _span[1], received=None, total=None, eta=None, item=_span[0] + 1, count=_span[1])
    try:
        _events.write(json.dumps({"event": event, **data}, ensure_ascii=True) + "\n")
        _events.flush()
    except OSError:
        stop_everything()


class _Logger:
    said: list[str] = []

    def debug(self, message: str) -> None: ...
    def info(self, message: str) -> None: ...
    def warning(self, message: str) -> None:
        print(message[:500], file=sys.stderr)
        self.said.append(message[:500])
    error = warning


class Progress:
    """Combines one or more file downloads into a single bar, at most five updates a second."""

    def __init__(self, sizes: list[int | None], limit: int):
        self.sizes, self.limit = sizes, limit
        self.index = 0
        self.finished_bytes = 0
        self._last = 0.0

    def hook(self, d: dict) -> None:
        done = d.get("downloaded_bytes") or 0
        total = d.get("total_bytes") or d.get("total_bytes_estimate")
        if done + self.finished_bytes > self.limit or (d.get("total_bytes") or 0) > self.limit:
            raise too_large(self.limit)
        if d.get("status") != "downloading":
            return
        now = time.monotonic()
        if now - self._last < 0.2:
            return
        self._last = now
        rest = self.sizes[self.index + 1:]
        overall = None
        if total and all(rest):
            overall = int(self.finished_bytes + total + sum(s or 0 for s in rest))
        received = int(self.finished_bytes + done)
        percent = received * 100 / overall if overall else self._estimate(done / total) if total else None
        speed = d.get("speed")
        emit("progress", phase="downloading", received=received, total=overall,
             percent=min(100.0, percent) if percent is not None else None,
             speed=int(speed) if speed else None,
             eta=int((overall - received) / speed) if overall and speed else None)

    def _estimate(self, fraction: float) -> float:
        """Percent when a track's size is unknown: the first track (video) is taken as 90% of the work."""
        if len(self.sizes) == 1:
            return fraction * 100
        return fraction * 90 if self.index == 0 else 90 + fraction * 10

    def finish_file(self, size: int) -> None:
        self.finished_bytes += size
        self.index += 1


def too_large(limit: int) -> DropError:
    return DropError("too_large", f"This file is larger than the {limit // (1024 * 1024)} MB limit.")


class Worker:
    def __init__(self, spec: dict):
        self.spec = spec
        self.work = Path(spec["work_dir"])
        self.limit: int = spec["max_file_bytes"]
        self.options: dict = spec.get("options") or {}
        self.warnings: list[str] = []
        self._ydl = None
        self._numbers = count()
        # Image hosts such as Wikimedia ask automated clients to say who they are.
        contact = re.sub(r"[^\x20-\x7e]|[()]", "", spec.get("contact") or "") or "self-hosted media downloader"
        self.image_headers = {"User-Agent": f"DROP/1.0 ({contact})", "Accept": "image/*,*/*;q=0.8"}
        self.refresh = lambda: self.extract(self.spec["url"])  # reads the source again when its links have expired

    # -- yt-dlp ---------------------------------------------------------------

    @property
    def ydl(self):
        if self._ydl is None:
            from yt_dlp import YoutubeDL

            params: dict[str, Any] = {
                "proxy": self.spec["proxy"], "logger": _Logger(), "quiet": True, "noprogress": True,
                "noplaylist": True, "extract_flat": "in_playlist", "playlistend": self.spec["max_playlist"],
                "socket_timeout": 20, "retries": 3, "fragment_retries": 3, "extractor_retries": 1,
                "concurrent_fragment_downloads": 4, "external_downloader": "native", "hls_prefer_native": True,
                "skip_unavailable_fragments": False, "cachedir": self.spec["cache_dir"], "default_search": "error",
                "allow_unplayable_formats": False, "geo_bypass": False, "enable_file_urls": False,
                "overwrites": True, "ignore_no_formats_error": False,
            }
            if self.spec.get("item"):
                params["playlist_items"] = str(self.spec["item"])
                params["extract_flat"] = False
                params.pop("playlistend")
            if self.spec.get("node"):
                params["js_runtimes"] = {"node": {"path": self.spec["node"]}}
            elif self.spec.get("quickjs"):
                params["js_runtimes"] = {"quickjs": {"path": self.spec["quickjs"]}}
                scripts.use(self.spec.get("scripts"), Path(self.spec["cache_dir"]))
            self._ydl = YoutubeDL(params, auto_init=True)
        return self._ydl

    def fetch(self, url: str, target: Path, limit: int, headers: dict | None = None) -> str:
        """Download one plain URL to target and return its content type."""
        from yt_dlp.networking import Request

        response = self.ydl.urlopen(Request(url, headers=headers or {}))
        try:
            size = int(response.headers.get("Content-Length") or 0)
            if size > limit:
                raise too_large(limit)
            done, last = 0, 0.0
            with target.open("wb") as handle:
                while chunk := response.read(256 * 1024):
                    done += len(chunk)
                    if done > limit:
                        raise too_large(limit)
                    handle.write(chunk)
                    if self.spec["task"] == "job" and time.monotonic() - last > 0.2:
                        last = time.monotonic()
                        emit("progress", phase="downloading", received=done, total=size or None,
                             percent=done * 100 / size if size else None, speed=None, eta=None)
            return (response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        finally:
            response.close()

    def direct_image(self, url: str) -> str | None:
        """Extension when the URL itself is an image. Only asked for sites yt-dlp has no extractor for."""
        for name, extractor in self.ydl._ies.items():
            if name != "Generic" and extractor.suitable(url):
                return None
        from yt_dlp.networking import Request

        try:
            response = self.ydl.urlopen(Request(url, headers=self.image_headers))
        except Exception as exc:
            body = getattr(exc, "response", None)
            if body is not None and b"robot policy" in body.read(4096):
                raise DropError("contact_required", "This site asks automated tools to say who runs them. "
                                "Add DROP_CONTACT with your email or website to the .env file, then restart DROP.") from exc
            return None  # let yt-dlp produce the real error for this URL
        try:
            return IMAGE_TYPES.get((response.headers.get("Content-Type") or "").split(";")[0].strip().lower())
        finally:
            response.close()

    def extract(self, url: str) -> dict:
        try:
            info = self.ydl.extract_info(url, download=False)
        except Exception as exc:
            if "Unable to extract" not in str(exc):
                raise
            time.sleep(1)  # some sites, LinkedIn among them, now and then answer with a page that lacks its media
            info = self.ydl.extract_info(url, download=False)
        if not info:
            raise DropError("unsupported", "No downloadable media was found at this link.")
        if info.get("_type") == "playlist":
            entries = [e for e in info.get("entries") or [] if e]
            if not entries:
                raise DropError("unsupported", "No downloadable media was found at this link.")
            if self.spec.get("item"):
                return entries[0]
            if len(entries) == 1:
                only = entries[0]
                if only.get("formats"):
                    return self._tidy(only)
                return self.ydl.extract_info(only["url"], download=False)
            info["entries"] = entries
            return info
        return self._tidy(info)

    # -- posts ----------------------------------------------------------------

    def get_text(self, url: str, limit: int = 12 * 1024 * 1024) -> str:
        from yt_dlp.networking import Request

        response = self.ydl.urlopen(Request(url, headers={"User-Agent": AGENT, "Accept-Language": "en"}))
        try:
            body = response.read(limit)
            return body.decode(response.headers.get_content_charset() or "utf-8", "replace")
        finally:
            response.close()

    def expand(self, url: str) -> str:
        """Follow a short link, then apply the same rules to where it leads."""
        if not posts.is_short(url):
            return url
        from yt_dlp.networking import Request

        try:
            response = self.ydl.urlopen(Request(url, headers={"User-Agent": AGENT}))
        except Exception as exc:
            if posts.is_shared(url) and getattr(exc, "redirect_loop", False) and "/login" in exc.response.url:  # fb.watch does that on some networks
                raise posts.LOGIN from exc
            print(f"short link not followed: {exc}", file=sys.stderr)
            return url
        final = posts.unwrap(response.url)
        response.close()
        return validate_url(final, resolve=False)

    def read(self, url: str) -> tuple[dict | None, dict]:
        """(post, {}) for a post with pictures, GIFs or several files, or (None, yt-dlp info) for the rest."""
        if self.spec.get("item"):
            return None, self.extract(url)
        url = self.expand(url)
        web = posts.Web(self.get_text, lambda: self.ydl)
        broken: Exception | None = None
        try:
            if found := posts.read(web, url):
                return self.prepare(found), {}
        except DropError:
            raise
        except Exception as exc:
            # A reader that breaks must not take away what yt-dlp can still do.
            print(f"reader failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            broken = exc
        try:
            info = self.extract(url)
            if self.is_gallery(info):
                return self.gather(info, url), {}
            if info.get("_type") != "playlist":
                self.measure(info)
            return None, info
        except Exception as exc:
            code = exc.code if isinstance(exc, DropError) else explain(str(exc))[0]
            if code == "unsupported" and not broken and not self.known_site(url):
                try:
                    if found := posts.declared(web, url):
                        return self.prepare(found), {}
                except Exception as other:
                    print(f"page not readable: {other}", file=sys.stderr)
            if broken and code == "unsupported":
                raise broken from exc
            if code == "unsupported" and posts.is_shared(url):  # not even where it leads is told to visitors
                raise posts.LOGIN from exc
            raise

    @staticmethod
    def is_gallery(info: dict) -> bool:
        """Several files on one page, as opposed to a playlist of links to other pages."""
        entries = info.get("entries") if info.get("_type") == "playlist" else None
        return bool(entries) and all(formats.usable(e.get("formats") or []) for e in entries)

    def gather(self, info: dict, url: str) -> dict:
        site = site_name(info.get("extractor_key"), urlsplit(url).hostname)
        items = [{"kind": formats.kind(e["formats"]), "url": None, "title": e.get("title"), "width": e.get("width"), "height": e.get("height"),
                  "thumb": next((t["url"] for t in reversed(e.get("thumbnails") or []) if t.get("url")), None), "info": self.ydl.sanitize_info(e)}
                 for e in info["entries"]]
        first = info["entries"][0]
        return self.measure_all({"title": info.get("title") or first.get("title") or "Post", "uploader": info.get("uploader") or first.get("uploader"),
                                 "site": site, "url": url, "note": None, "items": items})

    def known_site(self, url: str) -> bool:
        return any(name != "Generic" and ie.suitable(url) for name, ie in self.ydl._ies.items())

    def prepare(self, found: dict) -> dict:
        """Run clips through yt-dlp's own clean-up, so they download like any other video."""
        ready = []
        for item in found["items"][:self.spec["max_playlist"]]:
            if item["info"]:
                info = self.ydl.process_ie_result({
                    **item["info"], "id": str(item["info"].get("id") or "clip"), "title": item["info"].get("title") or found["title"],
                    "extractor": found["site"], "extractor_key": found["site"], "webpage_url": found["url"],
                }, download=False)
                info["title"], info["uploader"] = found["title"], found["uploader"]
                if not formats.usable(info.get("formats") or []):
                    continue
                info = self.ydl.sanitize_info(info)
                # A long silent clip is a video in all but name, and would make an enormous GIF.
                lasting = item["kind"] == "gif" and (info.get("duration") or 0) > MAX_GIF_SECONDS / 2
                item = {**item, "info": info, "kind": "video" if lasting else item["kind"]}
            ready.append(item)
        if not ready:
            raise DropError("unsupported", "No downloadable media was found at this link.")
        return self.measure_all({**found, "items": ready})

    def measure_all(self, found: dict) -> dict:
        picks = self.spec.get("picks")
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(self.measure, [i["info"] for n, i in enumerate(found["items"], 1) if i["info"] and (not picks or n in picks)]))
        return found

    def measure(self, info: dict) -> None:
        """Read size, length and sound from the start of a file when the site does not state them."""
        options = [f for f in info.get("formats") or [] if (f.get("protocol") or "https") in ("http", "https")]
        probing = self.spec["task"] == "probe"
        if len(options) > 1:
            # Facebook among others does not say what its plain files hold.
            unsure = [f for f in options if f.get("acodec") is None]
            plain = [f for f in unsure if not f.get("vcodec") and not formats.quality(f)]
            codecs = {formats.codec_family(f.get("vcodec")) for f in options} - {None}
            unheard = not any((f.get("acodec") or "none") != "none" for f in options)
            listen = probing and unheard
            if plain and codecs and "h264" not in codecs and (probing or self.options.get("mode") in ("video", "auto")):
                best = plain[-1]  # H.264, which plays in more places than AV1 and VP9
                if (src := self.sample(best, 1)[1]) and src.vcodec:
                    best.update(width=src.width, height=src.height, fps=src.fps, vcodec=src.vcodec, acodec=src.acodec or "none")
                    unsure = [f for f in unsure if f is not best]
                    listen = unheard and not src.acodec
            if listen:  # audio must not be offered for a silent clip
                self.hear(unsure)
        if not probing or len(options) != 1:
            return
        chosen = options[0]
        if formats.quality(chosen) and info.get("duration"):
            return
        head, src = self.sample(chosen)
        if not src:
            return
        chosen.update(width=chosen.get("width") or src.width, height=chosen.get("height") or src.height, fps=src.fps)
        chosen["vcodec"], chosen["acodec"] = src.vcodec or "none", src.acodec or "none"
        info["duration"] = info.get("duration") or src.duration
        if src.vcodec:
            info["_still"] = self.make_thumb(head, name=f"still{next(self._numbers)}.jpg")

    def hear(self, unsure: list[dict]) -> None:
        """Look for a file with sound. After three silent ones the others count as silent too."""
        for f in unsure[:3]:
            src = self.sample(f)[1]
            if not src:
                return
            f["acodec"] = src.acodec or "none"
            if src.acodec:
                return
        for f in unsure[3:]:
            f["acodec"] = "none"

    def sample(self, chosen: dict, most: int = 3) -> tuple[Path, media.Source | None]:
        """The first megabytes of a file, and what is in it."""
        from yt_dlp.networking import Request

        head, deadline = self.work / f"head{next(self._numbers)}", time.monotonic() + 8
        try:
            response = self.ydl.urlopen(Request(chosen["url"], headers={**(chosen.get("http_headers") or {}), "User-Agent": AGENT}))
            try:
                length = response.headers.get("Content-Length") or ""
                with head.open("wb") as handle:
                    while handle.tell() < most * media_mb and time.monotonic() < deadline and (chunk := response.read(64 * 1024)):
                        handle.write(chunk)
            finally:
                response.close()
            src = media.probe(self.spec["ffprobe"], head)
            if not chosen.get("filesize") and length.isdigit():  # now it is known to be a file and not a page about an error
                chosen["filesize"] = int(length)
            return head, src
        except Exception as exc:
            print(f"not measured: {exc}", file=sys.stderr)
            return head, None

    @staticmethod
    def _tidy(info: dict) -> dict:
        """yt-dlp numbers videos found inside a page, which is noise when there is only one."""
        if info.get("extractor_key") in ("Generic", "HTML5MediaEmbed"):
            info["title"] = re.sub(r" \(1\)$", "", info.get("title") or "")
        elif str(info.get("extractor_key", "")).startswith("Facebook"):
            # Facebook puts counters in front: "9.9K views · 339 reactions | The title | The page"
            info["title"] = re.sub(r"^[\d.,]+[KMB]? (views|reactions)[^|]*\| *", "", info.get("title") or "")
        return info

    def check(self, info: dict) -> None:
        if info.get("is_live") or info.get("live_status") == "is_live":
            raise DropError("live", "This is a live stream. Wait until it ends and the recording is published.")
        if info.get("live_status") == "is_upcoming":
            raise DropError("not_started", "This has not been released yet. Try again after it airs.")
        if (info.get("duration") or 0) > self.spec["max_duration"]:
            raise DropError("too_long", f"This is longer than the {self.spec['max_duration'] // 60} minute limit.")

    # -- describing sources ---------------------------------------------------

    @staticmethod
    def subtitle_list(info: dict) -> list[dict]:
        found = []
        for lang, tracks in (info.get("subtitles") or {}).items():
            if lang != "live_chat" and any(t.get("ext") in SUBTITLE_EXTS for t in tracks):
                found.append({"lang": lang, "name": tracks[0].get("name") or lang, "auto": False})
        manual = {s["lang"] for s in found}
        automatic = info.get("automatic_captions") or {}
        # Sites list hundreds of machine translations. Offer the spoken language and English.
        spoken = info.get("language") or ""
        for lang, tracks in automatic.items():
            keep = lang.endswith("-orig") or lang in (spoken, "en") or len(automatic) <= 3
            if keep and lang not in manual and f"{lang}-orig" not in automatic:
                found.append({"lang": lang, "name": tracks[0].get("name") or lang, "auto": True})
        return found[:80]

    def make_thumb(self, source: Path, at: float = 0, name: str = "thumb.jpg") -> str | None:
        target = self.work / name
        seek = ["-ss", f"{at:.2f}"] if at else []
        try:
            media.run(self.spec["ffmpeg"], [
                *media.SAFE_INPUT, *seek, "-i", str(source), "-map", "0:v:0", "-frames:v", "1",
                "-vf", "scale='min(640,iw)':-2", "-c:v", "mjpeg", "-q:v", "4", "-pix_fmt", "yuvj420p", "-f", "image2pipe",
            ], target, self.work)
            return target.name
        except (RuntimeError, OSError):
            return None

    def still(self, info: dict) -> Path | None:
        path = self.work / info["_still"] if info.get("_still") else None
        return path if path and path.is_file() else None

    def fetch_thumbnail(self, info: dict) -> Path | None:
        """Best thumbnail that downloads. Larger listed sizes often do not exist, so try in order."""
        listed = [t for t in reversed(info.get("thumbnails") or []) if str(t.get("url", "")).startswith("http")]

        def attempt(thumb: dict) -> Path | None:
            target = self.work / f"cover{next(self._numbers)}"
            try:
                self.fetch(thumb["url"], target, 30 * media_mb, thumb.get("http_headers") or info.get("http_headers"))
                media.probe(self.spec["ffprobe"], target)
                return target
            except Exception as exc:
                print(f"thumbnail skipped: {exc}", file=sys.stderr)
                return None

        # The best one usually exists. If not, ask for the rest a few at a time, since an old video has only its smallest.
        # A preview is small, so there any size that the site states, and which therefore exists, will do.
        listed = listed[:16]
        sure = [t for t in listed if 320 <= (t.get("width") or 0)][-1:] if self.spec["task"] == "probe" else []
        with ThreadPoolExecutor(5) as pool:
            for group in (sure, listed[:1], listed[1:6], listed[6:11], listed[11:]):
                if found := next((path for path in pool.map(attempt, group) if path), None):
                    return found
        return None

    def describe_file(self, path: Path, name: str) -> dict:
        src = media.probe(self.spec["ffprobe"], path)
        kind = kind_of(src)
        if kind == "audio" and not src.acodec:
            raise DropError("unreadable", "This file has no video, audio or image that DROP can use.")
        thumb = None
        if kind in ("video", "gif"):
            thumb = self.make_thumb(path, min((src.duration or 0) * 0.1, 30))
        elif kind == "image" or src.has_cover:
            thumb = self.make_thumb(path)
        short = min(src.width or 0, src.height or 0)
        ladder = [h for h in (2160, 1440, 1080, 720, 480, 360, 240) if h < short]
        return {
            "kind": kind, "title": src.title or name, "uploader": src.artist, "site": "Local file",
            "duration": src.duration, "thumbnail": thumb,
            "qualities": [{"height": h, "fps": round(src.fps) if src.fps else None,
                           "codecs": [src.vcodec], "size": src.size if h == short else None}
                          for h in ([short, *ladder] if kind in ("video", "gif") and short else [])],
            "audio": {"bitrate": src.audio_kbps, "codec": src.acodec, "size": None} if src.acodec else None,
            "image": {"width": src.width, "height": src.height, "format": src.vcodec, "size": src.size}
            if kind == "image" else None,
            "subtitles": [{"lang": f"{s['lang']}#{s['index']}", "name": s["name"] or s["lang"], "auto": False}
                          for s in src.subtitles or []],
        }

    def describe_remote(self, info: dict) -> dict:
        self.check(info)
        summary = formats.describe(info.get("formats") or [], info.get("duration"))
        if not summary["has_video"] and not summary["audio"]:
            raise DropError("unsupported", "No downloadable media was found at this link.")
        listed = [t for t in info.get("thumbnails") or [] if t.get("url")]
        best = listed[-1] if listed else {}
        cover = self.fetch_thumbnail(info) or self.still(info)
        return {
            "kind": "video" if summary["has_video"] else "audio",
            "title": info.get("title") or "Untitled",
            "uploader": info.get("uploader") or info.get("channel") or info.get("artist"),
            "site": site_name(info.get("extractor_key"), urlsplit(info.get("webpage_url") or "").hostname),
            "duration": info.get("duration"), "thumbnail": self.make_thumb(cover) if cover else None,
            "qualities": summary["qualities"], "audio": summary["audio"],
            "image": {"width": best.get("width"), "height": best.get("height"), "format": None, "size": None} if cover else None,
            "subtitles": self.subtitle_list(info),
        }

    def describe_playlist(self, info: dict, url: str) -> dict:
        entries = []
        for position, entry in enumerate(info["entries"], 1):
            link = entry.get("webpage_url") or entry.get("url") or ""
            own_page = entry.get("_type") in ("url", "url_transparent") and link.startswith("http")
            entries.append({
                "url": link if own_page else url, "item": None if own_page else position,
                "title": entry.get("title") or f"Item {position}", "duration": entry.get("duration"),
            })
        return {
            "kind": "playlist", "title": info.get("title") or "Playlist",
            "uploader": info.get("uploader") or info.get("channel"), "site": site_name(info.get("extractor_key"), urlsplit(url).hostname),
            "duration": None, "thumbnail": None, "qualities": [], "audio": None, "image": None, "subtitles": [],
            "entries": entries, "total": info.get("playlist_count") or len(entries),
        }

    def describe_single(self, item: dict) -> dict:
        """A post with one item reads like any other link."""
        if item["info"]:
            return {**self.describe_remote(item["info"]), "kind": item["kind"]}
        target = self.work / "image"
        self.fetch(item["url"], target, min(self.limit, 200 * media_mb), PICTURE_HEADERS)
        return self.describe_file(target, "Image")

    def describe_post(self, found: dict) -> dict:
        items = found["items"]

        def preview(numbered: tuple[int, dict]) -> bool:
            number, item = numbered
            if not item["thumb"]:
                still = self.still(item["info"] or {})
                return bool(still and shutil.copyfile(still, self.work / f"thumb{number}.jpg"))
            raw = self.work / f"raw{number}"
            try:
                self.fetch(item["thumb"], raw, 30 * media_mb, PICTURE_HEADERS)
                return bool(self.make_thumb(raw, name=f"thumb{number}.jpg"))
            except Exception as exc:
                print(f"thumbnail {number} skipped: {exc}", file=sys.stderr)
                return False
            finally:
                raw.unlink(missing_ok=True)

        with ThreadPoolExecutor(4) as pool:
            shown = list(pool.map(preview, enumerate(items, 1)))
        if any(shown):
            shutil.copyfile(self.work / f"thumb{shown.index(True) + 1}.jpg", self.work / "thumb.jpg")
        for item in items:
            if item["info"]:
                self.check(item["info"])
        clips = [formats.describe(i["info"].get("formats") or [], i["info"].get("duration")) for i in items if i["info"]]
        heights = sorted({q["height"] for c in clips for q in c["qualities"]}, reverse=True)
        return {
            "kind": "post", "duration": None, "thumbnail": any(shown),
            "qualities": [{"height": h, "fps": None, "codecs": [], "size": None} for h in heights],
            "audio": next((c["audio"] for c in clips if c["audio"]), None), "image": None, "subtitles": [],
            "entries": [{"pick": n, "kind": i["kind"], "title": i["title"] or f"Item {n}", "thumbnail": shown[n - 1], "url": None, "item": None,
                         "width": i["width"], "height": i["height"], "duration": (i["info"] or {}).get("duration")} for n, i in enumerate(items, 1)],
            "total": len(items),
        }

    # -- tasks ----------------------------------------------------------------

    def run_probe(self) -> None:
        if self.spec.get("path"):
            emit("result", media=self.describe_file(Path(self.spec["path"]), self.spec.get("name") or "File"))
            return
        url = self.spec["url"]
        if not posts.reader_for(url) and self.direct_image(url):
            target = self.work / "image"
            self.fetch(url, target, min(self.limit, 200 * media_mb), self.image_headers)
            result = self.describe_file(target, image_title(url))
            result["site"] = urlsplit(url).hostname
            emit("result", media=result)
            return
        found, info = self.read(url)
        if found:
            result = self.describe_single(found["items"][0]) if len(found["items"]) == 1 else self.describe_post(found)
            result.update({k: found[k] for k in ("title", "uploader", "site", "note")})
            (self.work / "info.json").write_text(json.dumps({"_post": found}), encoding="utf-8")
            emit("result", media=result)
            return
        if info.get("_type") == "playlist":
            emit("result", media=self.describe_playlist(info, url))
            return
        result = self.describe_remote(info)
        (self.work / "info.json").write_text(json.dumps(self.ydl.sanitize_info(info)), encoding="utf-8")
        emit("result", media=result)

    def load(self) -> tuple[dict | None, dict]:
        """Reuse the preview's extraction when there is one, because extracting is the slow part."""
        cached = self.spec.get("info_path")
        if cached and Path(cached).is_file():
            try:
                info = json.loads(Path(cached).read_text(encoding="utf-8"))
                return (info["_post"], {}) if "_post" in info else (None, self.ydl.process_ie_result(info, download=False))
            except Exception as exc:
                print(f"cached info unusable: {exc}", file=sys.stderr)
        self.spec["info_path"] = None
        found, info = self.read(self.spec["url"])
        if info.get("_type") == "playlist":
            raise DropError("playlist", "This link is a playlist. Paste it on its own to choose items from it.")
        return found, info

    def download(self, info: dict, chosen: list[dict]) -> list[Path]:
        sizes = [formats.size_of(f, info.get("duration")) for f in chosen]
        exact = [f.get("filesize") for f in chosen if f.get("filesize")]
        if sum(exact) > self.limit:
            raise too_large(self.limit)
        progress = Progress(sizes, self.limit)
        self.ydl._progress_hooks = [progress.hook]
        paths = []
        # yt-dlp's own pick of formats would make its segment downloader write two tracks into one file.
        base = {k: v for k, v in info.items() if k not in ("requested_formats", "requested_downloads", "formats")}
        for i, fmt in enumerate(chosen):
            # A failed attempt can leave its file open for a moment on Windows, so every attempt gets a new name.
            path = self.work / f"source{next(self._numbers)}-{i}.{fmt.get('ext') or 'bin'}"
            ok, _ = self.ydl.dl(str(path), {**base, **fmt})
            if ok is False or not path.is_file() or path.stat().st_size == 0:
                raise RuntimeError("The download ended without producing a file (connection reset)")
            progress.finish_file(path.stat().st_size)
            paths.append(path)
        self.ydl._progress_hooks = []
        return paths

    def remote_subtitles(self, info: dict, langs: list[str]) -> list[dict]:
        found = []
        for i, lang in enumerate(langs):
            tracks = (info.get("subtitles") or {}).get(lang) or (info.get("automatic_captions") or {}).get(lang) or []
            order = (self.options.get("subtitle_format") or "srt", *SUBTITLE_EXTS)
            track = next((t for ext in order for t in tracks if t.get("ext") == ext), None)
            if not track:
                self.warnings.append(f"No {lang} subtitles were found.")
                continue
            raw = self.work / f"sub{i}.{track['ext']}"
            try:
                if track.get("data"):
                    raw.write_text(track["data"], encoding="utf-8")
                else:
                    ok, _ = self.ydl.dl(str(raw), {**track, "http_headers": track.get("http_headers") or info.get("http_headers")}, subtitle=True)
                    # Segmented subtitles report None on success, so the file itself is the evidence.
                    if ok is False or not raw.is_file() or raw.stat().st_size == 0:
                        raise RuntimeError("no data")
                if raw.suffix in (".srt", ".vtt"):
                    raw.write_text(media.clean_cues(raw.read_text(encoding="utf-8", errors="replace")), encoding="utf-8")
                found.append({"lang": lang, "path": str(raw)})
            except Exception as exc:
                print(f"subtitle {lang} failed: {exc}", file=sys.stderr)
                self.warnings.append(f"The {lang} subtitles could not be downloaded: {explain(str(exc))[1]}")
        return found

    def local_subtitles(self, source: Path, langs: list[str]) -> list[dict]:
        found = []
        for i, token in enumerate(langs):
            lang, _, index = token.partition("#")
            if not index.isdigit():
                continue
            raw = self.work / f"sub{i}.srt"
            try:
                media.run(self.spec["ffmpeg"], [*media.SAFE_INPUT, "-i", str(source), "-map", f"0:{int(index)}", "-f", "srt"], raw, self.work)
                found.append({"lang": lang, "path": str(raw)})
            except RuntimeError as exc:
                print(exc, file=sys.stderr)
                self.warnings.append(f"The {lang} subtitles could not be extracted.")
        return found

    def execute(self, plan: media.Plan, name: str, length: float | None, phase: str, deliver: bool = True) -> Path:
        output = self.work / f"out.{plan.ext}"
        count = len(plan.passes)
        last = 0.0
        emit("progress", phase=phase, percent=0 if length else None, received=None, total=None, speed=None, eta=None)
        for step, arguments in enumerate(plan.passes):
            def report(fraction: float, speed: float | None) -> None:
                nonlocal last
                if time.monotonic() - last < 0.2:
                    return
                last = time.monotonic()
                left = (1 - fraction) * (length or 0) / speed if speed else None
                emit("progress", phase=phase, percent=(step + fraction) * 100 / count, received=None, total=None,
                     speed=None, eta=int(left + (count - step - 1) * (length or 0) / speed) if left is not None and speed else None)

            final = step == count - 1
            media.run(self.spec["ffmpeg"], arguments, output if final else None, self.work, length=length,
                      max_bytes=self.limit if final else None, on_progress=report)
        return self.deliver(output, f"{name}.{plan.ext}", "media") if deliver else output

    def deliver(self, path: Path, name: str, kind: str) -> Path:
        out = Path(self.spec["out_dir"])
        target = out / name
        stem, suffix, n = target.stem, target.suffix, 2
        while target.exists():
            target = out / f"{stem} ({n}){suffix}"
            n += 1
        shutil.move(str(path), target)
        size = target.stat().st_size
        if _span[1] > 1:
            self.limit = max(1, self.limit - size)  # one limit covers everything a post delivers
        emit("file", name=target.name, size=size, kind=kind)
        return target

    def run_job(self) -> None:
        url = self.spec.get("url")
        if self.spec.get("path"):
            self.file_job(Path(self.spec["path"]), self.spec.get("name"), None)
        elif not self.spec.get("info_path") and not self.spec.get("picks") and not posts.reader_for(url) and self.direct_image(url):
            local = self.work / "image"
            self.fetch(url, local, min(self.limit, 200 * media_mb), self.image_headers)
            self.file_job(local, image_title(url), urlsplit(url).hostname)
        else:
            found, info = self.load()
            if found:
                self.post_job(found)
            else:
                self.link_job(info)
        emit("done", warnings=self.warnings)

    def file_job(self, local: Path, name: str | None, site: str | None) -> None:
        described = self.describe_file(local, name or "File")
        title = described["title"] if described["kind"] == "image" else name or described["title"]
        emit("meta", title=title, uploader=described["uploader"], site=site or described["site"],
             duration=described["duration"], thumbnail=described["thumbnail"])
        self.name = safe_name(title)
        self.process(described["kind"], local, {})

    def link_job(self, info: dict) -> None:
        self.check(info)
        title = info.get("title") or "Untitled"
        thumb = None
        if not self.spec.get("has_thumb"):
            cover = self.fetch_thumbnail(info)
            thumb = self.make_thumb(cover) if cover else None
        emit("meta", title=title, uploader=info.get("uploader") or info.get("channel"),
             site=site_name(info.get("extractor_key"), urlsplit(self.spec["url"]).hostname),
             duration=info.get("duration"), thumbnail=thumb)
        self.name = safe_name(title)
        self.process(formats.kind(info.get("formats") or []), None, info)

    def post_job(self, found: dict) -> None:
        items, base, options = found["items"], self.work, self.options
        picks = self.spec.get("picks") or list(range(1, len(items) + 1))
        chosen = [n for n in dict.fromkeys(picks) if n <= len(items)]
        if not chosen:
            raise DropError("not_found", "Those items are no longer in this post.")
        thumb = None
        if not self.spec.get("has_thumb") and items[chosen[0] - 1]["thumb"]:
            try:
                self.fetch(items[chosen[0] - 1]["thumb"], base / "cover", 30 * media_mb, PICTURE_HEADERS)
                thumb = self.make_thumb(base / "cover")
            except Exception as exc:
                print(f"thumbnail skipped: {exc}", file=sys.stderr)
        emit("meta", title=found["title"], uploader=found["uploader"], site=found["site"], duration=None, thumbnail=thumb)
        if found.get("note") and not self.spec.get("picks"):
            self.warnings.append(found["note"])

        failures: list[tuple[str, str]] = []
        for index, number in enumerate(chosen):
            _span[:] = [index, len(chosen)]
            self.work, self.options = base / f"item{number}", options
            self.work.mkdir()
            self.name = safe_name(found["title"], f" - {number:02}" if len(items) > 1 else "")
            try:
                self.post_item(items[number - 1], number)
            except Exception as exc:
                code, message = translate(exc)
                if len(chosen) == 1 or code in ("too_large", "disk_full"):
                    raise
                failures.append((code, message))
                self.warnings.append(f"Item {number}: {message}")
            finally:
                shutil.rmtree(self.work, ignore_errors=True)
                self.work = base
        if len(failures) == len(chosen):
            raise DropError(*failures[0])

    def post_item(self, item: dict, number: int) -> None:
        def again() -> dict:
            self.spec["info_path"] = None
            fresh, _ = self.read(self.spec["url"])
            if not fresh or number > len(fresh["items"]):
                raise DropError("not_found", "This item is no longer in the post.")
            return fresh["items"][number - 1]

        if item["info"]:
            self.refresh = lambda: again()["info"] or {}
            self.process(item["kind"], None, item["info"])
            return
        local = self.work / "image"
        limit = min(self.limit, 200 * media_mb)
        try:
            self.fetch(item["url"], local, limit, PICTURE_HEADERS)
        except DropError:
            raise
        except Exception:
            if not self.spec.get("info_path"):
                raise
            self.fetch(again()["url"], local, limit, PICTURE_HEADERS)  # preview links expire
        self.process(kind_of(media.probe(self.spec["ffprobe"], local)), local, {})

    def process(self, kind: str, local: Path | None, info: dict) -> None:
        """Produce the files asked for from one picture, GIF, clip or recording."""
        automatic = self.options["mode"] == "auto"
        if automatic:
            mode, container = {
                "image": ("image", "jpg" if self.spec.get("path") else "original"),
                "gif": ("video", "gif"), "video": ("video", "mp4"), "audio": ("audio", "mp3"),
            }[kind]
            length = info.get("duration") or 0
            self.options = {**self.options, "mode": mode, "container": "mp4" if container == "gif" and length > MAX_GIF_SECONDS else container}
        mode = self.options["mode"]
        if kind == "image" and mode != "image":
            raise DropError("wrong_mode", "This is a picture, so it can only be saved in a picture format.")
        if mode == "image":
            self.image_job(local, info, kind == "image")
        elif mode == "subtitles":
            self.subtitle_job(local, info)
        else:
            self.media_job(mode, local, info)

    def sources(self, mode: str, local: Path | None, info: dict) -> list[Path]:
        if local:
            return [local]
        for attempt in (1, 2):
            chosen = formats.select(info.get("formats") or [], mode, self.options["container"],
                                    self.options.get("height"), self.options.get("video_codec"))
            if not chosen:
                raise DropError("no_audio" if mode == "audio" else "no_video",
                                f"This link has no {'audio' if mode == 'audio' else 'video'} to download.")
            try:
                return self.download(info, chosen)
            except DropError:
                raise
            except Exception as exc:
                print(f"download attempt {attempt} failed: {type(exc).__name__}: {exc}", file=sys.stderr)
                # Preview links expire. Extract again once before giving up.
                if attempt == 2 or not self.spec.get("info_path"):
                    raise
                self.spec["info_path"] = None
                fresh = self.refresh()
                info.clear()
                info.update(fresh)
        raise AssertionError("unreachable")

    def media_job(self, mode: str, local: Path | None, info: dict) -> None:
        opts = self.options
        ffprobe = self.spec["ffprobe"]
        paths = self.sources(mode, local, info)
        langs = opts.get("subtitles") or []
        subs: list[dict] = []
        if langs:
            emit("progress", phase="subtitles", percent=None, received=None, total=None, speed=None, eta=None)
            subs = self.local_subtitles(paths[0], langs) if local else self.remote_subtitles(info, langs)
        cover = None
        wants_cover = mode == "audio" and opts.get("embed_cover", True) and opts["container"] in ("mp3", "m4a", "flac", "original")
        if opts.get("thumbnail") or wants_cover:
            cover = self.cover(local, info)

        meta: dict | None = None if not opts.get("embed_metadata", True) else {}
        if meta is not None and not local:
            meta = {"title": info.get("title"), "artist": info.get("artist") or info.get("uploader") or info.get("channel"),
                    "comment": info.get("webpage_url")}

        probed = [media.probe(ffprobe, p) for p in paths]
        main = probed[0]
        self.enforce_length(main.duration)
        _, length = media.trim_window(opts, main.duration)
        start = opts.get("trim_start") or 0
        out_length = length or ((main.duration - start) if main.duration else None)
        if subs and (start or length):
            subs = self.retime_subtitles(subs, start, length)

        if mode == "audio":
            art = None
            if wants_cover and cover:
                art = self.work / "art.jpg"
                try:
                    media.run(self.spec["ffmpeg"], media.plan_image(media.probe(ffprobe, cover), {"container": "jpg", "image_max": 1200},
                                                                    input_path=str(cover)).passes[0], art, self.work)
                except RuntimeError:
                    art = None
            plan = media.plan_audio(main, opts, input_path=str(paths[0]), cover=str(art) if art else None, meta=meta)
            phase = "finishing" if plan.copies_all else "converting"
            suffix = ""
        else:
            if not main.vcodec:
                raise DropError("no_video", "This media has no video track. Choose Audio instead.")
            embed = subs if opts.get("embed_subtitles") else []
            if embed and opts["container"] == "webm":
                embed = self.convert_subtitles(embed, "vtt")
            if opts["container"] == "gif" and not (out_length and out_length <= MAX_GIF_SECONDS):
                raise DropError("bad_options", f"GIFs can be up to {MAX_GIF_SECONDS} seconds long. Trim it, or choose MP4.")
            plan = media.plan_gif(main, opts, input_path=str(paths[0])) if opts["container"] == "gif" else \
                media.plan_video(main, probed[-1], opts, inputs=[str(p) for p in paths], subtitles=embed, meta=meta,
                                    scale_to=opts.get("height") if local else None)
            if opts["container"] != "gif" and plan.copies_all and media.below_target(main, probed[-1], opts):
                self.warnings.append(f"This file was already below {opts['target_mb']:g} MB, so it was not compressed.")
            phase = "converting" if plan.reencodes_video else "finishing"
            short = min(main.width or 0, main.height or 0)
            shown = min(short, opts["height"]) if local and opts.get("height") else short
            suffix = f" [{shown}p]" if shown and opts["container"] != "gif" else ""
        trimmed = " (trimmed)" if start or length else ""
        self.execute(plan, f"{self.name}{suffix}{trimmed}", out_length, phase)

        if subs and not (mode == "video" and opts.get("embed_subtitles")):
            self.deliver_subtitles(subs)
        if opts.get("thumbnail"):
            if cover:
                plan = media.plan_image(media.probe(ffprobe, cover), {"container": "jpg", "image_quality": 95}, input_path=str(cover))
                output = self.work / "thumbnail.jpg"
                media.run(self.spec["ffmpeg"], plan.passes[0], output, self.work)
                self.deliver(output, f"{self.name} - thumbnail.jpg", "thumbnail")
            else:
                self.warnings.append("No thumbnail was available.")

    def enforce_length(self, duration: float | None) -> None:
        if (duration or 0) > self.spec["max_duration"]:
            raise DropError("too_long", f"This is longer than the {self.spec['max_duration'] // 60} minute limit.")

    def cover(self, local: Path | None, info: dict) -> Path | None:
        if not local:
            return self.fetch_thumbnail(info)
        src = media.probe(self.spec["ffprobe"], local)
        if not (src.vcodec or src.has_cover):
            return None
        target = self.work / "cover.img"
        at = ["-ss", f"{min((src.duration or 0) * 0.1, 30):.2f}"] if src.vcodec else []
        try:
            media.run(self.spec["ffmpeg"], [*media.SAFE_INPUT, *at, "-i", str(local), "-map", "0:v:0", "-frames:v", "1",
                                            "-c:v", "png" if src.vcodec else "copy", "-f", "image2pipe"], target, self.work)
            return target
        except RuntimeError:
            return None

    def retime_subtitles(self, subs: list[dict], start: float, length: float | None) -> list[dict]:
        """Shift cues to match a trimmed video. FFmpeg's own seeking lands on the wrong cue for text tracks."""
        moved = []
        for i, sub in enumerate(self.convert_subtitles(subs, "srt")):
            text = media.shift_srt(Path(sub["path"]).read_text(encoding="utf-8", errors="replace"), start, length)
            if not text:
                self.warnings.append(f"There are no {sub['lang'].partition('#')[0]} subtitles in the trimmed part.")
                continue
            target = self.work / f"moved{i}.srt"
            target.write_text(text, encoding="utf-8")
            moved.append({"lang": sub["lang"], "path": str(target)})
        return moved

    def convert_subtitles(self, subs: list[dict], ext: str) -> list[dict]:
        converted = []
        for i, sub in enumerate(subs):
            source = Path(sub["path"])
            if source.suffix == f".{ext}":
                converted.append(sub)
                continue
            target = self.work / f"converted{i}.{ext}"
            try:
                media.run(self.spec["ffmpeg"], [*media.SAFE_INPUT, "-i", str(source), "-f", {"vtt": "webvtt"}.get(ext, ext)], target, self.work)
                converted.append({"lang": sub["lang"], "path": str(target)})
            except RuntimeError as exc:
                print(exc, file=sys.stderr)
                self.warnings.append(f"The {sub['lang']} subtitles could not be converted.")
        return converted

    def deliver_subtitles(self, subs: list[dict]) -> int:
        ext = self.options.get("subtitle_format") or "srt"
        ready = self.convert_subtitles(subs, ext)
        for sub in ready:
            self.deliver(Path(sub["path"]), f"{self.name}.{safe_name(sub['lang'])}.{ext}", "subtitle")
        return len(ready)

    def subtitle_job(self, local: Path | None, info: dict) -> None:
        langs = self.options.get("subtitles") or []
        emit("progress", phase="subtitles", percent=None, received=None, total=None, speed=None, eta=None)
        if not langs and not local:
            # Batch jobs are queued before anyone knows which languages exist.
            listed = self.subtitle_list(info)
            manual = [s for s in listed if not s["auto"]]
            preferred = [s for s in manual or listed if s["lang"].startswith("en")] or manual or listed
            langs = [s["lang"] for s in preferred[:1]]
        subs = self.local_subtitles(local, langs) if local else self.remote_subtitles(info, langs)
        if not subs or not self.deliver_subtitles(subs):
            detail = self.warnings[0] if self.warnings else "This media has no subtitles."
            raise DropError("no_subtitles", detail)

    def image_job(self, local: Path | None, info: dict, is_image: bool) -> None:
        at = self.options.get("frame_at")
        if is_image:
            assert local
            source, at = local, None
        elif at is not None:
            source = self.sources("image", local, info)[0]
        elif local:
            found = self.cover(local, info)
            if not found:
                raise DropError("no_image", "This file has no picture to extract.")
            source = found
        else:
            found = self.fetch_thumbnail(info)
            if not found:
                raise DropError("no_image", "This link has no thumbnail. Try a frame from the video instead.")
            source = found
        src = media.probe(self.spec["ffprobe"], source)
        resized = any(self.options.get(k) for k in ("image_max", "image_width", "image_height"))
        suffix = f" at {at:.0f}s" if at is not None else "" if is_image else " - thumbnail"
        details = self.options.get("embed_metadata", True)
        if at is None and self.options["container"] == "original" and not resized:
            ext = {"mjpeg": "jpg", "png": "png", "webp": "webp", "gif": "gif", "bmp": "bmp", "tiff": "tiff", "av1": "avif"}.get(src.vcodec or "")
            bare = None if details else picture_tags.strip(source.read_bytes())
            if ext and (details or bare):
                copy = self.work / f"copy.{ext}"
                if bare:
                    copy.write_bytes(bare)
                else:
                    shutil.copyfile(source, copy)
                self.deliver(copy, f"{self.name}{suffix}.{ext}", "media")
                return
        plan = media.plan_image(src, self.options, input_path=str(source), at=at)
        result = self.execute(plan, f"{self.name}{suffix}", None, "finishing", deliver=False)
        raw = result.read_bytes()
        bare = picture_tags.strip(raw) or raw  # some encoders copy a few details over by themselves
        exif = picture_tags.read(source.read_bytes()) if is_image and details else None
        if exif:
            made = media.probe(self.spec["ffprobe"], result)
            bare = picture_tags.write(bare, exif, made.width or 1, made.height or 1)
        result.write_bytes(bare)
        self.deliver(result, f"{self.name}{suffix}.{plan.ext}", "media")


media_mb = 1024 * 1024


def kind_of(src: media.Source) -> str:
    if src.is_image:
        return "image"
    return "gif" if src.vcodec == "gif" else "video" if src.vcodec else "audio"


def translate(exc: Exception) -> tuple[str, str]:
    """(error code, message for the user) for anything that can go wrong in a task."""
    if isinstance(exc, DropError):
        return exc.code, exc.message
    raw = re.sub(r"\x1b\[[0-9;]*m", "", str(exc))
    print(f"{type(exc).__name__}: {raw}", file=sys.stderr)
    if raw.startswith("ffmpeg") and "No space left" not in raw:
        return "processing", "FFmpeg could not process this media with those settings. Try another format or turn off compression."
    if "any player response" in raw:  # YouTube gave no answer at all, and only the warnings before it say why
        raw = " ".join([raw, *_Logger.said[-5:]])
    return explain(raw)


def image_title(url: str) -> str:
    return Path(unquote(urlsplit(url).path)).stem or "Image"


def main() -> int:
    spec = json.loads(sys.stdin.readline())
    try:
        worker = Worker(spec)
        worker.run_probe() if spec["task"] == "probe" else worker.run_job()
        return 0
    except Exception as exc:
        code, message = translate(exc)
        emit("error", code=code, message=message)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
