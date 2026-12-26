"""Pure selection logic over yt-dlp format lists. No I/O, so it is easy to test."""

from __future__ import annotations

from typing import Any

Format = dict[str, Any]

# Protocols yt-dlp can fetch itself through the egress proxy. RTMP, RTSP, MMS and
# others would open their own sockets, so they are never offered.
ALLOWED_PROTOCOLS = frozenset({"http", "https", "m3u8", "m3u8_native", "http_dash_segments", "ism"})
_VIDEO_EXTS = frozenset({"mp4", "webm", "mkv", "mov", "m4v", "flv", "avi", "ts", "ogv", "3gp", "mpg", "mpeg", "wmv"})

_VIDEO_PREFERENCE = {
    "mp4": ("h264", "h265", "av1", "vp9"),
    "mov": ("h264", "h265"),
    "webm": ("vp9", "av1", "vp8"),
    "mkv": ("vp9", "av1", "h265", "h264"),
}
_AUDIO_PREFERENCE = {
    "mp4": ("aac",), "mov": ("aac",), "webm": ("opus", "vorbis"), "mkv": ("opus", "aac"),
    "m4a": ("aac",), "aac": ("aac",), "opus": ("opus",), "mp3": ("mp3",), "flac": ("flac",), "wav": ("flac", "pcm"),
}


def codec_family(codec: str | None) -> str | None:
    """Collapse codec strings such as 'avc1.64001F' into one name per codec."""
    if not codec or codec == "none":
        return None
    c = codec.lower()
    for prefixes, name in (
        (("avc", "h264", "x264"), "h264"), (("hev", "hvc", "h265", "hevc", "dvh"), "h265"),
        (("av01", "av1"), "av1"), (("vp9", "vp09"), "vp9"), (("vp8", "vp08"), "vp8"),
        (("mp4a.40.34", "mp3", "mp4a.6b", "mp4a.69"), "mp3"), (("mp4a", "aac"), "aac"),
        (("opus",), "opus"), (("vorbis",), "vorbis"), (("flac", "fLaC".lower()), "flac"),
        (("alac",), "alac"), (("ac-3", "ac3"), "ac3"), (("ec-3", "eac3"), "eac3"), (("pcm",), "pcm"),
    ):
        if c.startswith(prefixes):
            return name
    return c.split(".")[0]


def has_video(f: Format) -> bool:
    if f.get("vcodec") == "none":
        return False
    if f.get("vcodec"):
        return True
    return bool(f.get("height") or f.get("width") or f.get("ext") in _VIDEO_EXTS)


def has_audio(f: Format) -> bool:
    if f.get("acodec") == "none":
        return False
    # An unknown audio codec on a combined or audio-only file still means audio is likely.
    return True


def is_video_only(f: Format) -> bool:
    return has_video(f) and f.get("acodec") == "none"


def usable(formats: list[Format]) -> list[Format]:
    return [
        f for f in formats
        if f.get("url") and not f.get("has_drm") and f.get("ext") != "mhtml"
        and (f.get("protocol") or "https") in ALLOWED_PROTOCOLS
        and (has_video(f) or has_audio(f))
        and not (f.get("vcodec") == "none" and f.get("acodec") == "none")
    ]


def kind(formats: list[Format]) -> str:
    return "video" if any(has_video(f) for f in usable(formats)) else "audio"


def quality(f: Format) -> int | None:
    """The 'p' number people expect: the short side, so vertical video reads as 1080p too."""
    sides = [s for s in (f.get("width"), f.get("height")) if s]
    return min(sides) if len(sides) == 2 else (f.get("height") or None)


def size_of(f: Format | None, duration: float | None) -> int | None:
    if not f:
        return None
    size = f.get("filesize") or f.get("filesize_approx")
    if size:
        return int(size)
    rate = f.get("tbr") or ((f.get("vbr") or 0) + (f.get("abr") or 0))
    return int(rate * 125 * duration) if rate and duration else None


def _rank(name: str | None, order: tuple[str, ...]) -> int:
    return len(order) - order.index(name) if name in order else 0


def _direct(f: Format) -> int:
    return 1 if (f.get("protocol") or "https") in ("http", "https") else 0


def pick_video(formats: list[Format], height: int | None = None, container: str = "mp4",
               codec: str | None = None) -> Format | None:
    """Best format at or below height. Falls back to the smallest one above it."""
    candidates = [f for f in usable(formats) if has_video(f)]
    if not candidates:
        return None
    if height:
        within = [f for f in candidates if (quality(f) or 0) <= height]
        if not within:
            lowest = min(quality(f) or 0 for f in candidates)
            within = [f for f in candidates if (quality(f) or 0) == lowest]
        candidates = within
    top = max(quality(f) or 0 for f in candidates)
    # YouTube cuts some Shorts twice, as 854 × 470 and as 872 × 480. What plays in more places matters more than ten lines.
    candidates = [f for f in candidates if (quality(f) or 0) >= top * 0.97]
    order = _VIDEO_PREFERENCE.get(container, _VIDEO_PREFERENCE["mp4"])
    if codec:
        order = (codec, *(c for c in order if c != codec))

    def score(f: Format):
        return (
            (f.get("dynamic_range") or "SDR") == "SDR",
            _rank(codec_family(f.get("vcodec")), order),
            quality(f) or 0,
            f.get("fps") or 0,
            _direct(f),
            f.get("tbr") or f.get("vbr") or 0,
        )

    return max(candidates, key=score)


def pick_audio(formats: list[Format], container: str = "mp4") -> Format | None:
    candidates = [f for f in usable(formats) if has_audio(f) and not has_video(f)]
    combined = False
    if not candidates:
        candidates = [f for f in usable(formats) if has_audio(f)]
        combined = True
    if not candidates:
        return None
    order = _AUDIO_PREFERENCE.get(container, ())

    def score(f: Format):
        rate = f.get("abr") or (0 if combined else f.get("tbr")) or 0
        return (
            f.get("language_preference") or -1,
            (f.get("audio_channels") or 2) <= 2,  # surround tracks are large and rarely wanted
            "drc" not in str(f.get("format_id", "")).lower(),
            _rank(codec_family(f.get("acodec")), order),
            rate,
            _direct(f),
            # When only combined files exist, the smallest picture wastes the least data.
            -(quality(f) or 0) if combined else 0,
        )

    return max(candidates, key=score)


def select(formats: list[Format], mode: str, container: str, height: int | None,
           codec: str | None) -> list[Format]:
    """Formats to fetch: one combined file, one audio file, or a video and audio pair."""
    if mode == "audio":
        audio = pick_audio(formats, container)
        return [audio] if audio else []
    video = pick_video(formats, height, container, codec)
    if not video:
        return []
    if is_video_only(video) and mode == "video":
        audio = pick_audio(formats, container)
        if audio:
            return [video, audio]
    return [video]


def describe(formats: list[Format], duration: float | None) -> dict[str, Any]:
    """Summarise what is really available, for the quality pickers."""
    options = usable(formats)
    audio = pick_audio(options, "")
    qualities = []
    for q in sorted({quality(f) for f in options if has_video(f) and quality(f)}, reverse=True):
        video = pick_video(options, q, "mp4")
        size = size_of(video, duration)
        if video and is_video_only(video) and audio:
            extra = size_of(pick_audio(options, "mp4"), duration)
            size = size + extra if size and extra else size
        same = [f for f in options if has_video(f) and quality(f) == q]
        qualities.append({
            "height": q,
            "fps": round(max((f.get("fps") or 0) for f in same)) or None,
            "codecs": sorted({c for f in same if (c := codec_family(f.get("vcodec")))}),
            "size": size,
        })
    audio_info = None
    if audio:
        # The bitrate of a combined file describes the picture too, so do not report it.
        rate = audio.get("abr") or (audio.get("tbr") if not has_video(audio) else None)
        audio_info = {
            "bitrate": round(rate) if rate else None,
            "codec": codec_family(audio.get("acodec")),
            "size": size_of(audio, duration) if not has_video(audio) else None,
        }
    return {"qualities": qualities, "audio": audio_info, "has_video": any(has_video(f) for f in options)}
