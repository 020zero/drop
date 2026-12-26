"""Readers for posts: one link that holds pictures, GIFs, clips or a mix of them.

yt-dlp looks for video and drops everything else, so the readers here ask each site's own public
endpoint for the whole post. Every reader returns the same shape, or None when the post has nothing
yt-dlp cannot handle by itself:

    {"title", "uploader", "site", "url", "note", "items": [
        {"kind": "image" | "gif" | "video", "url", "thumb", "width", "height", "title", "info"}]}

A picture or a real .gif has "url". A clip has "info", which is a yt-dlp style dictionary with formats.
Readers identify themselves as DROP, send no cookies, and only see what a signed-out visitor sees.
"""

from __future__ import annotations

import html
import json
import re
from html.parser import HTMLParser
from typing import Any, Callable, Iterator
from urllib.parse import parse_qs, quote, unquote, urljoin, urlsplit

from .errors import DropError
from .formats import usable

Item = dict[str, Any]
Post = dict[str, Any]

LOGIN = DropError("login_required", "The site only shows this post to signed-in accounts. DROP works with public posts. "
                  "If the media is yours, save it in the app and add the file here.")


# -- small helpers ----------------------------------------------------------------

def first_line(text: str | None, limit: int = 100) -> str:
    """The first line of a caption, cut at a word, for use as a title."""
    line = next((s.strip() for s in (text or "").splitlines() if s.strip()), "")
    line = re.sub(r"\s*https?://t\.co/\w+", "", line).strip()
    return line if len(line) <= limit else line[:limit].rsplit(" ", 1)[0].rstrip(" ,.;:-") + "…"


def picture(url: str, *, width: int | None = None, height: int | None = None, thumb: str | None = None,
            title: str | None = None) -> Item:
    kind = "gif" if urlsplit(url).path.lower().endswith((".gif", ".gifv")) else "image"
    return {"kind": kind, "url": url, "thumb": thumb or url, "width": width, "height": height, "title": first_line(title) or None, "info": None}


def clip(url: str, *, width: int | None = None, height: int | None = None, thumb: str | None = None, duration: float | None = None,
         silent: bool = False, gif: bool = False, formats: list[dict] | None = None) -> Item:
    """A video file whose address the site gives directly."""
    listed = formats or [{"url": url, "format_id": "0", "ext": "mp4", "width": width, "height": height}]
    if silent or gif:
        listed = [{**f, "acodec": "none"} for f in listed]
    return {"kind": "gif" if gif else "video", "url": None, "thumb": thumb, "width": width, "height": height, "title": None,
            "info": {"id": "clip", "formats": listed, "duration": duration, "thumbnails": [{"url": thumb}] if thumb else []}}


def post(url: str, site: str, uploader: str | None, text: str | None, items: list[Item], note: str | None = None) -> Post | None:
    if not items:
        return None
    return {"title": first_line(text) or (f"Post by {uploader}" if uploader else "Post"), "uploader": uploader,
            "site": site, "url": url, "note": note, "items": items}


class Page(HTMLParser):
    """A flat list of ("tag", name, attributes) and ("text", data) in document order."""

    def __init__(self, text: str):
        super().__init__(convert_charrefs=True)
        self.events: list[tuple] = []
        self._raw = False
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        self._raw = tag in ("script", "style")
        self.events.append(("tag", tag, {k: v or "" for k, v in attrs}))

    def handle_endtag(self, tag):
        self._raw = False

    def handle_data(self, data):
        if not self._raw and data.strip():
            self.events.append(("text", data))

    def meta(self) -> dict[str, list[str]]:
        found: dict[str, list[str]] = {}
        for event in self.events:
            if event[0] == "tag" and event[1] == "meta":
                name = event[2].get("property") or event[2].get("name")
                if name and event[2].get("content"):
                    found.setdefault(name.lower(), []).append(event[2]["content"])
        return found


class Web:
    """What a reader may do. get() returns text, and ydl is there for yt-dlp's own site clients."""

    def __init__(self, get: Callable[[str], str], ydl: Callable[[], Any]):
        self.text = get
        self._ydl = ydl

    @property
    def ydl(self):
        return self._ydl()

    def json(self, url: str) -> Any:
        try:
            return json.loads(self.text(url))
        except ValueError as exc:
            raise DropError("unsupported", "The site answered with something DROP could not read.") from exc

    def page(self, url: str) -> Page:
        return Page(self.text(url))


# -- Instagram ----------------------------------------------------------------------

def _candidates(media: dict) -> list[dict]:
    return [c for c in (media.get("image_versions2") or {}).get("candidates") or [] if c.get("url")]


def instagram_item(media: dict, info: dict) -> Item | None:
    """media is Instagram's own record, info is what yt-dlp made of it."""
    candidates = _candidates(media)
    best = max(candidates, key=lambda c: c.get("width") or 0) if any(c.get("width") for c in candidates) else (candidates or [{}])[0]
    small = next((c["url"] for c in reversed(candidates) if re.search(r"[sp](320|360|480|640)x", c["url"])), best.get("url"))
    size = {"width": media.get("original_width"), "height": media.get("original_height")}
    if usable(info.get("formats") or []):
        return {"kind": "video", "url": None, "thumb": small, "title": None, "info": info, **size}
    if media.get("media_type") == 2 or media.get("video_versions") or not best:
        return None  # a clip Instagram keeps back from signed-out visitors; its cover is not the media
    return picture(best["url"], thumb=small, title=media.get("accessibility_caption"), **size)


def read_instagram(web: Web, url: str, _: re.Match) -> Post | None:
    ydl = web.ydl
    extractor = ydl.get_info_extractor("Instagram")
    records: list[dict] = []
    original = extractor._extract_product_media

    def record(media: dict) -> dict:
        records.append(media)
        return original(media)

    extractor._extract_product_media = record
    ydl.params["ignore_no_formats_error"] = True  # a photo is not a failed video
    try:
        info = ydl.extract_info(url, download=False, process=False)
    finally:
        extractor._extract_product_media = original
        ydl.params["ignore_no_formats_error"] = False
    if not info or not records:
        return None
    entries = list(info.get("entries") or []) if info.get("_type") == "playlist" else [info]
    items = [instagram_item(media, entry) for media, entry in zip(records, entries)]
    found = [i for i in items if i]
    if not found:
        raise LOGIN
    hidden = len(items) - len(found)
    note = f"Instagram keeps {hidden} of the {len(items)} items in this post back from signed-out visitors." if hidden else None
    return post(url, "Instagram", info.get("channel") or info.get("uploader"), info.get("description"), found, note)


# -- Threads --------------------------------------------------------------------------

_THREADS_MEDIA = ("MediaScrollImageContainer", "MediaScrollVideoContainer", "SingleInnerMediaContainer")


def parse_threads(page: Page, url: str, user: str) -> Post | None:
    items: list[Item] = []
    text: list[str] = []
    inside = reading = clip_open = False
    for event in page.events:
        if event[0] == "text":
            if reading:
                text.append(event[1])
            continue
        _, tag, attrs = event
        names = attrs.get("class", "").split()
        if any("Quote" in n for n in names):
            break  # someone else's post, quoted by this one
        if "BodyTextContainer" in names:
            reading = True
        elif tag == "div":
            reading = False
            if any(n.startswith("Media") or n.startswith("SingleInner") or n.startswith("ActionBar") for n in names):
                inside = any(n.startswith(_THREADS_MEDIA) for n in names)
        source = attrs.get("src", "")
        if tag == "video":
            clip_open = inside
        if not inside or not source.startswith("https://"):
            continue
        if tag == "img":
            items.append(picture(source, title=attrs.get("alt")))
        elif tag in ("source", "video") and clip_open:
            items.append(clip(source, thumb=attrs.get("poster") or None))
            clip_open = False
    return post(url, "Threads", user, "".join(text), items)


def read_threads(web: Web, url: str, match: re.Match) -> Post | None:
    # The embed page is what Threads publishes for showing a post elsewhere, and it lists every item.
    user, code = match["user"], match["code"]
    found = parse_threads(web.page(f"https://www.threads.com/@{user}/post/{code}/embed"), url, user)
    if not found:
        raise DropError("no_media", "This Threads post has no photo or video that is visible without signing in.")
    return found


# -- X -----------------------------------------------------------------------------------

def x_item(media: dict) -> Item | None:
    size = media.get("original_info") or {}
    width, height, still = size.get("width"), size.get("height"), media.get("media_url_https")
    if media.get("type") == "photo" and still:
        return {**picture(f"{still}?name=orig", width=width, height=height, thumb=f"{still}?name=small", title=media.get("ext_alt_text")), "kind": "image"}
    details = media.get("video_info") or {}
    formats = []
    for i, variant in enumerate(details.get("variants") or []):
        if variant.get("content_type") != "video/mp4":
            continue
        shape = re.search(r"/(\d+)x(\d+)/", variant["url"])
        formats.append({"url": variant["url"], "format_id": str(i), "ext": "mp4", "tbr": (variant.get("bitrate") or 0) / 1000 or None,
                        "width": int(shape[1]) if shape else width, "height": int(shape[2]) if shape else height})
    if not formats:
        return None
    return clip("", width=width, height=height, thumb=f"{still}?name=small" if still else None, formats=formats,
                duration=(details.get("duration_millis") or 0) / 1000 or None, gif=media.get("type") == "animated_gif")


def parse_x(status: dict, url: str) -> Post | None:
    media = (status.get("extended_entities") or {}).get("media") or []
    if len(media) < 2 and all(m.get("type") == "video" for m in media):
        return None  # yt-dlp knows more about a single video, and about cards and broadcasts
    user = (status.get("user") or {}).get("name") or (status.get("user") or {}).get("screen_name")
    return post(url, "X", user, status.get("full_text") or status.get("text"), [i for m in media if (i := x_item(m))])


def read_x(web: Web, url: str, match: re.Match) -> Post | None:
    status = web.ydl.get_info_extractor("Twitter")._extract_status(match["id"])
    return parse_x(status or {}, url)


# -- Pinterest -----------------------------------------------------------------------------

def _pin_image(images: dict | None, title: str | None = None) -> Item | None:
    images = images or {}
    best = images.get("orig") or images.get("originals") or max(
        (i for i in images.values() if isinstance(i, dict) and i.get("url")), key=lambda i: i.get("width") or 0, default=None)
    small = images.get("474x") or images.get("236x") or images.get("736x") or {}
    if not best or not best.get("url"):
        return None
    return picture(best["url"], width=best.get("width"), height=best.get("height"), thumb=small.get("url"), title=title)


def _pin_clip(videos: dict | None, images: dict | None) -> Item | None:
    files = [v for v in (videos or {}).values() if isinstance(v, dict) and str(v.get("url", "")).split("?")[0].endswith(".mp4")]
    if not files:
        return None
    still = (_pin_image(images) or {}).get("thumb")
    best = max(files, key=lambda v: v.get("width") or 0)
    return clip("", width=best.get("width"), height=best.get("height"), thumb=still, duration=(best.get("duration") or 0) / 1000 or None,
                formats=[{"url": v["url"], "format_id": str(i), "ext": "mp4", "width": v.get("width"), "height": v.get("height")}
                         for i, v in enumerate(files)])


def parse_pin(data: dict, url: str) -> Post | None:
    items: list[Item | None] = []
    slots = (data.get("carousel_data") or {}).get("carousel_slots") or []
    pages = (data.get("story_pin_data") or {}).get("pages") or []
    for slot in slots:
        items.append(_pin_clip((slot.get("videos") or {}).get("video_list"), slot.get("images")) or _pin_image(slot.get("images"), slot.get("title")))
    if not slots:
        for page in pages:
            for block in page.get("blocks") or []:
                video, image = block.get("video") or {}, block.get("image") or {}
                if video:
                    items.append(_pin_clip(video.get("video_list"), data.get("images")))
                elif image.get("images"):
                    items.append(_pin_image(image["images"]))
    found = [i for i in items if i]
    if len(found) < 2:
        # One video is yt-dlp's job. It also offers the streaming versions and follows embedded players.
        player = str((data.get("embed") or {}).get("src") or "")
        if data.get("videos") or any(i["kind"] == "video" for i in found) or (player and not urlsplit(player).path.endswith(".gif")):
            return None
        single = _pin_image(data.get("images"))
        found = [single] if single else []
    uploader = (data.get("closeup_attribution") or {}).get("full_name") or (data.get("pinner") or {}).get("full_name")
    text = data.get("title") or data.get("grid_title") or data.get("seo_title") or data.get("description")
    return post(url, "Pinterest", uploader, text, found)


def read_pinterest(web: Web, url: str, match: re.Match) -> Post | None:
    pin = match["id"]
    data = web.ydl.get_info_extractor("Pinterest")._call_api("Pin", pin, {"field_set_key": "unauth_react_main_pin", "id": pin})["data"]
    return parse_pin(data, url)


# -- Bluesky and Mastodon, which publish open APIs ---------------------------------------------

def parse_bluesky(thread: dict, url: str) -> Post | None:
    record = (thread.get("thread") or {}).get("post") or {}
    embed = record.get("embed") or {}
    embed = embed.get("media") or embed  # a post that quotes another keeps its own media one level down
    items = [picture(i["fullsize"], thumb=i.get("thumb"), title=i.get("alt"), width=(i.get("aspectRatio") or {}).get("width"),
                     height=(i.get("aspectRatio") or {}).get("height")) for i in embed.get("images") or [] if i.get("fullsize")]
    link = (embed.get("external") or {}).get("uri", "")
    if re.match(r"https://(media\d*\.tenor\.com|media\d*\.giphy\.com|t\.gifs\.bsky\.app|static\.klipy\.com)/", link) and urlsplit(link).path.endswith(".gif"):
        items.append(picture(link, thumb=embed["external"].get("thumb"), title=embed["external"].get("title")))
    author = record.get("author") or {}
    return post(url, "Bluesky", author.get("displayName") or author.get("handle"), (record.get("record") or {}).get("text"), items)


def read_bluesky(web: Web, url: str, match: re.Match) -> Post | None:
    uri = quote(f"at://{match['actor']}/app.bsky.feed.post/{match['id']}", safe="")
    return parse_bluesky(web.json(f"https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri={uri}&depth=0&parentHeight=0"), url)


def parse_mastodon(status: dict, url: str) -> Post | None:
    items = []
    for m in status.get("media_attachments") or []:
        size = (m.get("meta") or {}).get("original") or {}
        source, shape = m.get("url") or m.get("remote_url"), {"width": size.get("width"), "height": size.get("height")}
        if not source:
            continue
        if m.get("type") == "image":
            items.append({**picture(source, thumb=m.get("preview_url"), title=m.get("description"), **shape)})
        elif m.get("type") in ("video", "gifv"):
            items.append(clip(source, thumb=m.get("preview_url"), duration=size.get("duration"), gif=m["type"] == "gifv", **shape))
        elif m.get("type") == "audio":
            info = {"id": "audio", "duration": size.get("duration"), "thumbnails": [],
                    "formats": [{"url": source, "format_id": "0", "ext": source.rsplit(".", 1)[-1][:4], "vcodec": "none"}]}
            items.append({"kind": "audio", "url": None, "thumb": None, "width": None, "height": None, "title": None, "info": info})
    text = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br ?/?>|</p>", "\n", status.get("content") or "")))
    account = status.get("account") or {}
    return post(url, "Mastodon", account.get("display_name") or account.get("username"), text, items)


def read_mastodon(web: Web, url: str, match: re.Match) -> Post | None:
    try:
        status = web.json(f"https://{urlsplit(url).netloc}/api/v1/statuses/{match['id']}")
    except Exception:
        return None  # not a Mastodon server after all, or it wants an account
    return parse_mastodon(status, url) if isinstance(status, dict) and "media_attachments" in status else None


# -- Tumblr --------------------------------------------------------------------------------------

def _largest(attrs: dict) -> tuple[str, int | None]:
    """The widest address in an img tag's srcset, or its src."""
    sizes = []
    for part in attrs.get("srcset", "").split(","):
        bits = part.split()
        if len(bits) == 2 and bits[1].endswith("w") and bits[1][:-1].isdigit():
            sizes.append((int(bits[1][:-1]), bits[0]))
    return (max(sizes)[1], max(sizes)[0]) if sizes else (attrs.get("src", ""), None)


def _number(value: Any) -> int | None:
    return int(value) if str(value or "").isdigit() else None


def parse_tumblr(data: dict, url: str) -> Post | None:
    entry = (data.get("posts") or [{}])[0]
    items: list[Item] = []
    photos = entry.get("photos") or ([entry] if entry.get("photo-url-1280") else [])
    for p in photos:
        items.append(picture(p["photo-url-1280"], thumb=p.get("photo-url-500"), width=_number(p.get("width")), height=_number(p.get("height"))))
    body = " ".join(str(entry.get(k) or "") for k in ("video-player", "regular-body"))
    poster: dict = {}
    for event in Page(body).events:
        if event[0] != "tag":
            continue
        _, tag, attrs = event
        if tag == "video":
            poster = attrs
        source = attrs.get("src", "")
        if tag == "img":
            best, width = _largest(attrs)
            if re.match(r"https://\d+\.media\.tumblr\.com/", best) and "avatar" not in best:
                full_width, full_height = _number(attrs.get("data-orig-width")), _number(attrs.get("data-orig-height"))
                if width and full_width and full_height:  # the original's shape, at the size Tumblr hands out
                    full_width, full_height = width, round(full_height * width / full_width)
                label = attrs.get("alt", "")
                items.append(picture(best, thumb=source, width=full_width or width, height=full_height, title="" if label == "image" else label))
        elif tag in ("source", "video") and re.match(r"https://(\w+\.media|ve?\w*)\.tumblr\.com/|https://va\.media\.tumblr\.com/", source):
            items.append(clip(source, thumb=poster.get("poster") or None))
    text = entry.get("regular-title") or re.sub(r"<[^>]+>", " ", str(entry.get("photo-caption") or entry.get("video-caption") or "")) \
        or (entry.get("slug") or "").replace("-", " ").capitalize()
    blog = (entry.get("tumblelog") or {}).get("title") or (entry.get("tumblelog") or {}).get("name")
    return post(url, "Tumblr", blog, html.unescape(text), items)


def read_tumblr(web: Web, url: str, match: re.Match) -> Post | None:
    blog = match["blog"] or match["sub"]
    raw = web.text(f"https://{blog}.tumblr.com/api/read/json?id={match['id']}")
    try:
        return parse_tumblr(json.loads(raw[raw.index("{"):raw.rindex("}") + 1]), url)
    except ValueError:
        return None


# -- Facebook photos -----------------------------------------------------------------------------------

# Meta's file paths say what a picture is for. These are photos in posts, not profile pictures or video covers.
_FB_PHOTO = re.compile(r"/v/(t39\.30808-6|t1\.6435-9)/")


def _records(text: str) -> list[Any]:
    """The JSON that Facebook's own scripts read from a public page."""
    found = []
    for raw in re.findall(r'<script type="application/json"[^>]*>(.*?)</script>', text, re.DOTALL):
        if '"Photo"' in raw or "node_v2" in raw:
            try:
                found.append(json.loads(raw))
            except ValueError:
                continue
    return found


def _walk(value: Any) -> Iterator[dict]:
    stack = [value]
    while stack:
        current = stack.pop()
        if isinstance(current, dict):
            yield current
            stack.extend(reversed(list(current.values())))
        elif isinstance(current, list):
            stack.extend(reversed(current))


def _fb_picture(media: dict) -> Item | None:
    sizes = [media[k] for k in ("viewer_image", "image", "photo_image") if isinstance(media.get(k), dict) and media[k].get("uri")]
    if not sizes:
        return None
    best, small = max(sizes, key=lambda i: i.get("width") or 0), min(sizes, key=lambda i: i.get("width") or 0)
    return picture(best["uri"], width=best.get("width"), height=best.get("height"), thumb=small["uri"], title=media.get("accessibility_caption"))


def facebook_photo(records: list[Any], photo_id: str) -> dict | None:
    """The record of one photo at full size, on that photo's own page."""
    return next((d for r in records for d in _walk(r) if d.get("__typename") == "Photo" and str(d.get("id")) == photo_id
                 and (d.get("image") or {}).get("uri") and d["image"].get("width")), None)


def facebook_media(records: list[Any]) -> list[dict]:
    """The photos and videos of the post a page is about. The same page also carries other people's posts."""
    for record in records:
        for holder in _walk(record):
            story = holder.get("node_v2")
            if not isinstance(story, dict) or not story.get("attachments"):
                continue
            found: dict[str, dict] = {}
            for attachment in story["attachments"]:
                shape = ((attachment or {}).get("styles") or {}).get("attachment") or {}
                nodes = (shape.get("all_subattachments") or {}).get("nodes") or [shape]
                for node in nodes:
                    media = node.get("media") or {}
                    if media.get("id") and media.get("__typename") in ("Photo", "Video"):
                        found.setdefault(str(media["id"]), media)
            if found:
                return list(found.values())
    return []


def read_facebook(web: Web, url: str, _: re.Match) -> Post | None:
    text, parts = web.text(url), urlsplit(url)
    records, meta = _records(text), Page(re.sub(r"<script\b.*?</script>", "", text, flags=re.DOTALL)).meta()
    uploader, _dash, caption = (meta.get("og:title") or [""])[0].partition(" - ")
    uploader = re.sub(r"\.\.\.$", "", uploader).strip() or None
    caption = (meta.get("og:description") or [""])[0] or caption

    if "/photo" in parts.path:
        photo_id = parse_qs(parts.query).get("fbid", [""])[0] or next((p for p in reversed(parts.path.split("/")) if p.isdigit()), "")
        found = facebook_photo(records, photo_id)
        if not found:
            raise LOGIN
        owner = (found.get("owner") or {}).get("name") or uploader
        return post(url, "Facebook", owner, caption or "Facebook photo", [i for i in [_fb_picture(found)] if i])

    media = facebook_media(records)
    if not any(m["__typename"] == "Photo" for m in media):
        return None  # a video post, which yt-dlp reads
    items, missing = [], 0
    for entry in media:
        item = None
        if entry["__typename"] == "Video":
            try:
                info = web.ydl.extract_info(f"https://www.facebook.com/watch/?v={entry['id']}", download=False, process=False)
                item = {"kind": "video", "url": None, "thumb": next((t["url"] for t in info.get("thumbnails") or []), None) or info.get("thumbnail"),
                        "width": None, "height": None, "title": None, "info": info}
            except Exception:
                item = None
        else:
            if not (entry.get("viewer_image") or {}).get("uri"):  # a post with one photo states its full size without linking it
                page = _records(web.text(f"https://www.facebook.com/photo/?fbid={entry['id']}"))
                full, preview = facebook_photo(page, str(entry["id"])), (meta.get("og:image") or [None])[0]
                entry = full or entry
                if not full and preview and _FB_PHOTO.search(preview):
                    items.append(picture(preview, title=entry.get("accessibility_caption")))
                    continue
            item = _fb_picture(entry)
        if item:
            items.append(item)
        else:
            missing += 1
    note = f"{missing} of the {len(media)} items in this post are not visible without signing in." if missing else None
    return post(url, "Facebook", uploader, caption, items, note)


# -- GIF libraries, Imgur, Flickr, Telegram --------------------------------------------------------------------

def parse_gif_page(page: Page, url: str, site: str) -> Post | None:
    meta = page.meta()
    gif = next((i for i in meta.get("og:image", []) if urlsplit(i).path.endswith(".gif")), None)
    if not gif:
        return None
    title = re.sub(r"\s*(GIF\b.*|[-|] (Find|Discover|GIPHY|Tenor).*)$", "", (meta.get("og:title") or [""])[0]).strip()
    return post(url, site, None, title or f"{site} GIF",
                [picture(gif, width=_number((meta.get("og:image:width") or [None])[0]), height=_number((meta.get("og:image:height") or [None])[0]))])


def read_gif_page(web: Web, url: str, _: re.Match) -> Post | None:
    host = urlsplit(url).hostname or ""
    return parse_gif_page(web.page(url), url, "GIPHY" if host.endswith("giphy.com") else "Tenor")


def parse_imgur(data: dict, url: str) -> Post | None:
    items = []
    for m in data.get("media") or []:
        shape = {"width": m.get("width"), "height": m.get("height")}
        info, source = m.get("metadata") or {}, m.get("url") or ""
        still = f"https://i.imgur.com/{m.get('id')}m.jpg" if m.get("id") else None
        if m.get("type") == "image":
            items.append(picture(source, thumb=still, title=info.get("title") or info.get("description"), **shape))
        elif m.get("type") == "video" and source:
            silent = not info.get("has_sound")
            items.append(clip(source, thumb=still, duration=info.get("duration"), silent=silent, gif=silent and bool(info.get("is_looping", True)), **shape))
    return post(url, "Imgur", (data.get("account") or {}).get("username"), data.get("title") or data.get("description") or "Imgur post", items)


def read_imgur(web: Web, url: str, match: re.Match) -> Post | None:
    client = web.ydl.get_info_extractor("Imgur")
    for endpoint in ("albums", "media") if match["album"] else ("media", "albums"):
        try:
            data = client._call_api(endpoint, match["id"])
        except Exception:
            continue
        if found := parse_imgur(data or {}, url):
            return found
    return None


def parse_oembed(data: dict, url: str, site: str | None = None) -> Post | None:
    """oEmbed is how a site says "this page is a photo, and here is the file"."""
    source = data.get("url")
    if data.get("type") != "photo" or not isinstance(source, str):
        return None
    host = (urlsplit(url).hostname or "").removeprefix("www.")
    return post(url, site or data.get("provider_name") or host, data.get("author_name"), data.get("title"),
                [picture(urljoin(url, source), width=_number(data.get("width")), height=_number(data.get("height")), thumb=data.get("thumbnail_url"))])


def read_flickr(web: Web, url: str, _: re.Match) -> Post | None:
    return parse_oembed(web.json(f"https://www.flickr.com/services/oembed/?format=json&url={quote(url, safe='')}"), url, "Flickr")


def parse_telegram(page: Page, url: str, channel: str) -> Post | None:
    items: list[Item] = []
    text: list[str] = []
    reading, uploader = False, None
    for event in page.events:
        if event[0] == "text":
            if reading == "text":
                text.append(event[1])
            elif reading == "name":
                uploader, reading = uploader or event[1].strip(), False
            continue
        _, tag, attrs = event
        names = attrs.get("class", "").split()
        style = re.search(r"background-image:\s*url\(['\"]?(https://[^'\")]+)", attrs.get("style", ""))
        if tag == "div":
            reading = "text" if "tgme_widget_message_text" in names else False
        if "tgme_widget_message_owner_name" in names:
            reading = "name"
        elif "tgme_widget_message_photo_wrap" in names and style:
            items.append(picture(style[1]))
        elif tag == "video" and attrs.get("src", "").startswith("https://"):
            items.append(clip(attrs["src"]))
    return post(url, "Telegram", uploader or channel, "".join(text), items)


def read_telegram(web: Web, url: str, match: re.Match) -> Post | None:
    return parse_telegram(web.page(f"https://t.me/{match['channel']}/{match['id']}?embed=1"), url, match["channel"])


# -- routing -------------------------------------------------------------------------------------------------------

_READERS: list[tuple[str, Callable[[Web, str, re.Match], Post | None]]] = [
    (r"(?:www\.|m\.)?instagram\.com/(?:[\w.]+/)?(?:p|reels?|tv)/[\w-]+", read_instagram),
    (r"(?:www\.)?threads\.(?:com|net)/@(?P<user>[\w.]+)/post/(?P<code>[\w-]+)", read_threads),
    (r"(?:www\.|mobile\.|m\.)?(?:x|twitter)\.com/(?:\w+|i/web)/status(?:es)?/(?P<id>\d+)", read_x),
    (r"(?:[a-z]{2,3}\.|www\.)?pinterest\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})/pin/(?:[^/?#]+--)?(?P<id>\d+)", read_pinterest),
    (r"bsky\.app/profile/(?P<actor>[\w.:-]+)/post/(?P<id>\w+)", read_bluesky),
    (r"(?:www\.|m\.|web\.)?facebook\.com/(?:photo(?:\.php)?/?\?|[\w.%-]+/(?:photos|posts)/|permalink\.php\?|story\.php\?)", read_facebook),
    (r"(?:www\.)?tumblr\.com/(?P<blog>[\w-]+)/(?P<id>\d{6,})(?P<sub>)", read_tumblr),
    (r"(?P<sub>(?!www\.|\d+\.media\.)[\w-]+)\.tumblr\.com/(?:post|image)/(?P<id>\d{6,})(?P<blog>)", read_tumblr),
    (r"(?:www\.)?giphy\.com/(?:gifs|stickers|clips)/[\w-]+", read_gif_page),
    (r"(?:www\.)?tenor\.com/(?:[a-zA-Z-]{2,5}/)?view/[\w-]+", read_gif_page),
    (r"(?:www\.|m\.)?imgur\.com/(?P<album>a/|gallery/|t/\w+/|r/\w+/)?(?:[^/?#]+-)?(?P<id>[a-zA-Z0-9]{5,8})/?(?:[?#]|$)", read_imgur),
    (r"(?:www\.|m\.)?flickr\.com/photos/[\w@-]+/\d+", read_flickr),
    (r"flic\.kr/p/\w+", read_flickr),
    (r"t\.me/(?:s/)?(?P<channel>\w{4,})/(?P<id>\d+)", read_telegram),
    (r"[\w.-]+\.[a-z]{2,}/@[\w.-]+(?:@[\w.-]+)?/(?P<id>\d{15,20})/?(?:[?#]|$)", read_mastodon),
]


def reader_for(url: str) -> tuple[Callable[[Web, str, re.Match], Post | None], re.Match] | None:
    bare = re.sub(r"^https?://", "", url, flags=re.IGNORECASE)
    host, slash, rest = bare.partition("/")
    for pattern, reader in _READERS:
        if match := re.match(pattern, host.lower() + slash + rest):
            return reader, match
    return None


def read(web: Web, url: str) -> Post | None:
    """The post at this link, or None when yt-dlp should handle it."""
    found = reader_for(url)
    return found[0](web, url, found[1]) if found else None


# Short links that hide what they lead to. Other redirects are followed by yt-dlp.
_SHORT = re.compile(r"^https?://(?:pin\.it/|t\.co/|(?:www\.|m\.)?facebook\.com/share/|(?:www\.)?instagram\.com/share/|fb\.watch/|gph\.is/)", re.IGNORECASE)


def is_short(url: str) -> bool:
    return bool(_SHORT.match(url))


def is_shared(url: str) -> bool:
    """The links Facebook's app hands out. They only lead somewhere for visitors when the post is public."""
    return bool(re.match(r"https?://(?:(?:www\.|m\.)?facebook\.com/share/|fb\.watch/)", url, re.IGNORECASE))


def unwrap(url: str) -> str:
    """Sites send signed-out visitors to a login page that carries the real address."""
    parts = urlsplit(url)
    if re.search(r"/(login|accounts/login)", parts.path):
        target = parse_qs(parts.query).get("next", [""])[0]
        if target:
            return urljoin(url, unquote(target) if "%3A" in target else target)
    return url


def declared(web: Web, url: str) -> Post | None:
    """For sites with no reader: a page that itself says it is a single photo.

    A preview picture alone proves nothing, because nearly every article has one.
    """
    page = web.page(url)
    for event in page.events:
        if event[0] == "tag" and event[1] == "link" and event[2].get("type") == "application/json+oembed" and event[2].get("href"):
            try:
                if found := parse_oembed(web.json(urljoin(url, event[2]["href"])), url):
                    return found
            except Exception:
                break
    meta = page.meta()
    kind, images = (meta.get("og:type") or [""])[0].lower(), meta.get("og:image", [])
    if images and re.search(r"(^|[:._])(photo|image|picture|gif)$", kind):
        site = (meta.get("og:site_name") or [(urlsplit(url).hostname or "").removeprefix("www.")])[0]
        return post(url, site, None, (meta.get("og:title") or ["Photo"])[0], [picture(urljoin(url, images[0]))])
    return None
