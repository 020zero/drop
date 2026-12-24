"""FFmpeg planning and execution. Plans are pure functions over probe data; run() executes them."""

from __future__ import annotations

import json
import math
import re
import subprocess
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from .errors import DropError
from .formats import codec_family

# Demuxers are allow-listed so a crafted "video" cannot be parsed as a playlist that
# reads other local files or opens connections.
_DEMUXERS = ",".join((
    "mov", "mp4", "m4a", "3gp", "3g2", "mj2", "matroska", "webm", "avi", "flv", "mpegts", "mpeg",
    "mpegvideo", "asf", "ogg", "mp3", "aac", "flac", "wav", "w64", "aiff", "amr", "ac3", "eac3", "caf",
    "m4v", "h264", "hevc", "ivf", "gif", "srt", "webvtt", "ass",
    "png_pipe", "jpeg_pipe", "webp_pipe", "bmp_pipe", "tiff_pipe", "avif", "heif", "image2",
))
SAFE_INPUT = ["-protocol_whitelist", "file,pipe", "-format_whitelist", _DEMUXERS]

CONTAINER_VIDEO = {
    "mp4": {"h264", "h265", "av1", "vp9"}, "mov": {"h264", "h265"},
    "webm": {"vp8", "vp9", "av1"}, "mkv": {"h264", "h265", "av1", "vp9", "vp8"},
}
CONTAINER_AUDIO = {
    "mp4": {"aac", "mp3", "ac3", "eac3", "alac"}, "mov": {"aac", "mp3", "alac"},
    "webm": {"opus", "vorbis"}, "mkv": {"aac", "mp3", "opus", "vorbis", "flac", "ac3", "eac3", "alac"},
}
DEFAULT_VIDEO = {"mp4": "h264", "mov": "h264", "webm": "vp9", "mkv": "h264"}
SUBTITLE_CODEC = {"mp4": "mov_text", "mov": "mov_text", "webm": "webvtt", "mkv": "srt"}
TEXT_SUBTITLES = {"subrip", "srt", "webvtt", "ass", "ssa", "mov_text", "text"}

# Quality per compression level: lower means better quality and larger files.
_CRF = {
    "h264": {"off": 19, "light": 23, "balanced": 27, "strong": 32},
    "h265": {"off": 22, "light": 26, "balanced": 30, "strong": 34},
    "vp9": {"off": 28, "light": 33, "balanced": 38, "strong": 45},
    "av1": {"off": 28, "light": 34, "balanced": 40, "strong": 48},
}
_AUDIO_KBPS = {"off": 192, "light": 160, "balanced": 128, "strong": 96, "target": 128}
_AUDIO_ENCODER = {"aac": "aac", "opus": "libopus", "mp3": "libmp3lame", "flac": "flac"}
AUDIO_FORMATS = {
    "mp3": ("mp3", "mp3"), "m4a": ("aac", "m4a"), "aac": ("aac", "aac"), "opus": ("opus", "opus"),
    "flac": ("flac", "flac"), "wav": ("pcm", "wav"),
}
_ORIGINAL_EXT = {"aac": "m4a", "alac": "m4a", "mp3": "mp3", "opus": "opus", "vorbis": "ogg", "flac": "flac"}


@dataclass
class Source:
    """What ffprobe reports about a file, reduced to what planning needs."""

    duration: float | None
    size: int
    vcodec: str | None = None
    width: int | None = None
    height: int | None = None
    fps: float | None = None
    acodec: str | None = None
    audio_kbps: int | None = None
    sample_rate: int | None = None
    bits: int | None = None
    subtitles: list[dict[str, Any]] | None = None
    is_image: bool = False
    title: str | None = None
    artist: str | None = None
    has_cover: bool = False


def probe(ffprobe: str, path: Path) -> Source:
    command = [ffprobe, "-v", "error", *SAFE_INPUT, "-of", "json", "-show_format", "-show_streams", "-i", str(path)]
    try:
        result = subprocess.run(command, capture_output=True, timeout=60, stdin=subprocess.DEVNULL)
        data = json.loads(result.stdout or b"{}")
    except (subprocess.TimeoutExpired, ValueError) as exc:
        raise DropError("unreadable", "This file could not be read as media.") from exc
    streams, fmt = data.get("streams") or [], data.get("format") or {}
    if not streams:
        raise DropError("unreadable", "This file is not a media format DROP can read, or it is damaged.")

    def is_cover(s: dict) -> bool:
        return bool((s.get("disposition") or {}).get("attached_pic"))

    video = next((s for s in streams if s.get("codec_type") == "video" and not is_cover(s)), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    name = fmt.get("format_name", "")
    is_image = bool(video and not audio and (name.endswith("_pipe") or name == "image2" or (
        video.get("codec_name") in ("mjpeg", "png", "webp", "bmp", "tiff", "gif") and not float(fmt.get("duration") or 0) > 0.1
    )))
    tags = {k.lower(): v for k, v in (fmt.get("tags") or {}).items()}
    duration = float(fmt.get("duration") or 0) or None
    width, height = (video or {}).get("width"), (video or {}).get("height")
    rotation = next((abs(int(d["rotation"])) for d in (video or {}).get("side_data_list") or [] if "rotation" in d), 0)
    if rotation % 180 == 90:
        width, height = height, width
    fps = None
    if video:
        top, _, bottom = (video.get("avg_frame_rate") or "0/1").partition("/")
        fps = round(int(top) / int(bottom), 2) if int(bottom or 0) and int(top) else None
    subtitles = [
        {"index": s["index"], "lang": (s.get("tags") or {}).get("language", "und"),
         "name": (s.get("tags") or {}).get("title"), "codec": s.get("codec_name")}
        for s in streams if s.get("codec_type") == "subtitle" and s.get("codec_name") in TEXT_SUBTITLES
    ]
    rate = int((audio or {}).get("bit_rate") or 0)
    if audio and not rate and not video:
        rate = int(fmt.get("bit_rate") or 0)
    return Source(
        duration=None if is_image else duration, size=int(fmt.get("size") or path.stat().st_size),
        vcodec=codec_family(video.get("codec_name")) if video else None, width=width, height=height, fps=fps,
        acodec=codec_family(audio.get("codec_name")) if audio else None,
        audio_kbps=round(rate / 1000) or None, sample_rate=int((audio or {}).get("sample_rate") or 0) or None,
        bits=int((audio or {}).get("bits_per_raw_sample") or (audio or {}).get("bits_per_sample") or 0) or None, subtitles=subtitles, is_image=is_image,
        title=tags.get("title"), artist=tags.get("artist"), has_cover=any(is_cover(s) for s in streams),
    )


@dataclass
class Plan:
    passes: list[list[str]]
    ext: str
    reencodes_video: bool = False
    copies_all: bool = False


def trim_window(options: dict, duration: float | None) -> tuple[float | None, float | None]:
    """Validated (start, length) for the requested trim. None means untouched."""
    start, end = options.get("trim_start"), options.get("trim_end")
    if duration:
        if start is not None and start >= duration:
            raise DropError("bad_trim", "The trim start is past the end of the media.")
        if end is not None and end >= duration:
            end = None
    start = start or None
    if end is None:
        return start, None
    return start, end - (start or 0)


_CUE = re.compile(r"(\d+):(\d\d):(\d\d)[,.](\d{3})\s*-->\s*(\d+):(\d\d):(\d\d)[,.](\d{3})[^\n]*\n(.*?)(?=\n\s*\n|\Z)", re.DOTALL)


def clean_cues(text: str) -> str:
    """Repair SRT or VTT whose cues run together.

    Some sites write a line with only a space where the format needs an empty line,
    and parsers then read the next cue's timing as text.
    """
    lines: list[str] = []
    for line in text.replace("\r\n", "\n").split("\n"):
        if line and not line.strip():
            continue
        if "-->" in line and lines and lines[-1]:
            is_label = len(lines) < 2 or not lines[-2]  # a cue number or name directly above its timing
            if "-->" in lines[-1] or not is_label:
                lines.append("")
        lines.append(line)
    return "\n".join(lines)


def shift_srt(text: str, start: float, length: float | None) -> str:
    """Keep the cues inside [start, start + length] and move them so the window begins at zero."""
    def stamp(seconds: float) -> str:
        ms = round(seconds * 1000)
        return f"{ms // 3_600_000:02}:{ms // 60_000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"

    kept: list[str] = []
    for match in _CUE.finditer(text.replace("\r\n", "\n")):
        h1, m1, s1, ms1, h2, m2, s2, ms2 = (int(g) for g in match.groups()[:8])
        begin = h1 * 3600 + m1 * 60 + s1 + ms1 / 1000 - start
        end = h2 * 3600 + m2 * 60 + s2 + ms2 / 1000 - start
        if length is not None:
            end = min(end, length)
        begin = max(begin, 0)
        if end - begin >= 0.001 and match[9].strip():
            kept.append(f"{len(kept) + 1}\n{stamp(begin)} --> {stamp(end)}\n{match[9].strip()}\n")
    return "\n".join(kept)


def _metadata(meta: dict | None) -> list[str]:
    if meta is None:  # asked for a file without tags
        return ["-map_metadata", "-1"]
    args = ["-map_metadata", "0"]
    for key in ("title", "artist", "comment"):
        if meta.get(key):
            args += ["-metadata", f"{key}={str(meta[key])[:500]}"]
    return args


def target_bitrates(target_mb: float, length: float | None, has_audio: bool) -> tuple[int, int]:
    """Split a size budget into (video, audio) kbps, leaving 3% for container overhead."""
    if not length:
        raise DropError("bad_target", "A target size needs media with a known duration.")
    total = target_mb * 8000 / length * 0.97
    audio = 0
    if has_audio:
        audio = 128 if total > 900 else 96 if total > 400 else 48
    video = int(total - audio)
    if video < 60:
        smallest = math.ceil((60 + audio) * length / 8000 / 0.97)
        raise DropError("bad_target", f"That target is too small for this length. Try {max(1, smallest)} MB or more.")
    return video, audio


def below_target(video: Source, audio: Source | None, options: dict) -> bool:
    """A target size is a limit. A file that is already below it moves over as it is instead of growing towards it, unless something in it has to be converted."""
    container, sound = options["container"], audio.acodec if audio else None
    if options.get("compression") != "target" or trim_window(options, video.duration) != (None, None):
        return False
    size = video.size + (audio.size if audio and audio is not video else 0)
    return (size <= options["target_mb"] * 1024 * 1024 and video.vcodec in CONTAINER_VIDEO[container] and options.get("video_codec") in (None, video.vcodec)
            and (not sound or (sound in CONTAINER_AUDIO[container] and not options.get("audio_bitrate"))))


def _encoder(codec: str, level: str) -> list[str]:
    crf = _CRF[codec].get(level, _CRF[codec]["balanced"])
    if codec == "h264":
        return ["-c:v", "libx264", "-preset", "veryfast" if level == "off" else "fast", "-crf", str(crf), "-pix_fmt", "yuv420p"]
    if codec == "h265":
        return ["-c:v", "libx265", "-preset", "veryfast" if level == "off" else "fast", "-crf", str(crf),
                "-pix_fmt", "yuv420p", "-x265-params", "log-level=error"]
    if codec == "vp9":
        return ["-c:v", "libvpx-vp9", "-crf", str(crf), "-b:v", "0", "-deadline", "good", "-cpu-used", "5",
                "-row-mt", "1", "-pix_fmt", "yuv420p"]
    # libaom rather than SVT-AV1, because the common Windows FFmpeg builds leave SVT-AV1 out.
    return ["-c:v", "libaom-av1", "-crf", str(crf), "-b:v", "0", "-cpu-used", "8", "-row-mt", "1",
            "-tiles", "2x2", "-pix_fmt", "yuv420p"]


def _bitrate_encoder(codec: str, kbps: int, step: int, log: str) -> list[str]:
    rate = ["-b:v", f"{kbps}k"]
    if codec == "h265":
        return ["-c:v", "libx265", "-preset", "fast", *rate, "-pix_fmt", "yuv420p",
                "-x265-params", f"log-level=error:pass={step}:stats={log}.x265"]
    base = ["-pass", str(step), "-passlogfile", log, "-pix_fmt", "yuv420p"]
    if codec == "vp9":
        return ["-c:v", "libvpx-vp9", *rate, "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", *base]
    return ["-c:v", "libx264", "-preset", "fast", *rate, *base]


def plan_video(video: Source, audio: Source | None, options: dict, *, inputs: list[str], subtitles: list[dict],
               meta: dict | None, scale_to: int | None = None) -> Plan:
    """Copy streams when the container allows it, and re-encode only when something requires it."""
    container = options["container"]
    wanted = options.get("video_codec")
    start, length = trim_window(options, video.duration)
    trimming = start is not None or length is not None
    precise = trimming and options.get("precise_trim", True)

    short = min(video.width or 0, video.height or 0)
    scaling = bool(scale_to and short and short > scale_to)
    compression = "off" if not scaling and below_target(video, audio, options) else options.get("compression") or "off"
    copy_video = (
        video.vcodec in CONTAINER_VIDEO[container] and wanted in (None, video.vcodec)
        and compression == "off" and not precise and not scaling
    )
    codec = wanted or DEFAULT_VIDEO[container]
    if codec not in CONTAINER_VIDEO[container]:
        raise DropError("bad_options", f"{codec.upper()} video cannot be stored in {container.upper()}.")

    acodec = audio.acodec if audio else None
    audio_kbps = options.get("audio_bitrate")
    copy_audio = (
        acodec in CONTAINER_AUDIO[container] and not audio_kbps and not precise and compression in ("off", "light")
    )

    window: list[str] = []
    if start is not None:
        window += ["-ss", f"{start:.3f}"]
    if length is not None:
        window += ["-t", f"{length:.3f}"]
    elif len(inputs) == 2 and audio and video.duration and (audio.duration or 0) > 2 * video.duration:
        window += ["-t", f"{video.duration:.3f}"]  # a short loop published with a whole song, as on Coub

    head: list[str] = []
    for path in inputs:
        head += [*SAFE_INPUT, *window, "-i", path]
    for sub in subtitles:
        head += [*SAFE_INPUT, "-i", sub["path"]]  # already retimed by the worker

    # Lowercase v excludes cover art; the last input carries audio when tracks are separate.
    maps = ["-map", "0:V:0"]
    if acodec:
        maps += ["-map", f"{len(inputs) - 1}:a:0"]
    for i in range(len(subtitles)):
        maps += ["-map", f"{len(inputs) + i}:s:0"]

    filters = []
    if scaling:
        portrait = (video.width or 0) < (video.height or 0)
        filters.append(f"scale={scale_to}:-2" if portrait else f"scale=-2:{scale_to}")
    elif not copy_video:
        filters.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")

    tail: list[str] = []
    if subtitles:
        tail += ["-c:s", SUBTITLE_CODEC[container]]
        for i, sub in enumerate(subtitles):
            tail += [f"-metadata:s:s:{i}", f"language={sub['lang'][:16]}"]
    tail += _metadata(meta)
    if container in ("mp4", "mov"):
        tail += ["-movflags", "+faststart"]
    if trimming and copy_video:  # copied video starts at the keyframe before the cut
        tail += ["-avoid_negative_ts", "make_zero"]
    tail += ["-f", {"mkv": "matroska"}.get(container, container)]

    def audio_args(kbps: int | None) -> list[str]:
        if not acodec:
            return []
        if copy_audio:
            return ["-c:a", "copy"]
        encoder = "libopus" if container == "webm" else "aac"
        return ["-c:a", encoder, "-b:a", f"{kbps or audio_kbps or _AUDIO_KBPS[compression]}k"]

    if copy_video:
        tag = ["-tag:v", "hvc1"] if video.vcodec == "h265" and container in ("mp4", "mov") else []
        return Plan([[*head, *maps, "-c:v", "copy", *tag, *audio_args(None), *tail]], container,
                    copies_all=copy_audio or not acodec)

    tag = ["-tag:v", "hvc1"] if codec == "h265" and container in ("mp4", "mov") else []
    vf = ["-vf", ",".join(filters)] if filters else []
    if compression == "target":
        if codec == "av1":
            raise DropError("bad_options", "Target size is not available with AV1. Choose H.264, H.265 or VP9.")
        out_length = length or ((video.duration or 0) - (start or 0)) or None
        video_kbps, budget_audio = target_bitrates(options["target_mb"], out_length, bool(acodec))
        if video.duration:  # more than the source has would only add size, though an older codec may need twice as much
            older = 2 if codec == "h264" and video.vcodec not in ("h264", "vp8") else 1.1
            video_kbps = min(video_kbps, max(100, int(video.size * 8 / 1000 / video.duration * older)))
        first = [*head, "-map", "0:V:0", *vf, *_bitrate_encoder(codec, video_kbps, 1, "passlog"), "-an", "-sn", "-f", "null"]
        second = [*head, *maps, *vf, *_bitrate_encoder(codec, video_kbps, 2, "passlog"), *tag,
                  *audio_args(min(budget_audio, audio_kbps or budget_audio)), *tail]
        return Plan([first, second], container, reencodes_video=True)
    return Plan([[*head, *maps, *vf, *_encoder(codec, compression), *tag, *audio_args(None), *tail]],
                container, reencodes_video=True)


def plan_gif(source: Source, options: dict, *, input_path: str) -> Plan:
    """An animated GIF with its own palette, which is what keeps colours close to the source."""
    start, length = trim_window(options, source.duration)
    window = [*(["-ss", f"{start:.3f}"] if start is not None else []), *(["-t", f"{length:.3f}"] if length is not None else [])]
    height, portrait = options.get("height"), (source.width or 0) < (source.height or 0)
    scaling = bool(height and min(source.width or 0, source.height or 0) > height)
    if source.vcodec == "gif" and not window and not scaling:
        return Plan([[*SAFE_INPUT, "-i", input_path, "-map", "0:v:0", "-c:v", "copy", "-f", "gif"]], "gif", copies_all=True)
    # GIF timing is in hundredths of a second, so rates above 25 play unevenly and only add size.
    steps = [f"fps={min(source.fps or 25, 25):g}"]
    if scaling:
        steps.append((f"scale={height}:-2" if portrait else f"scale=-2:{height}") + ":flags=lanczos")
    shape = ",".join(steps)
    head = [*SAFE_INPUT, *window, "-i", input_path]
    # Two passes, because doing both at once keeps every uncompressed frame in memory.
    palette = [*head, "-map", "0:v:0", "-vf", f"{shape},palettegen=stats_mode=diff", "-frames:v", "1", "-update", "1", "palette.png",
               "-map", "0:v:0", "-frames:v", "1", "-f", "null"]
    paint = [*head, "-i", "palette.png", "-lavfi", f"[0:v:0]{shape}[v];[v][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle",
             "-loop", "0", "-f", "gif"]
    return Plan([palette, paint], "gif", reencodes_video=True)


def plan_audio(source: Source, options: dict, *, input_path: str, cover: str | None, meta: dict | None) -> Plan:
    if not source.acodec:
        raise DropError("no_audio", "This media has no audio track.")
    wanted = options["container"]
    start, length = trim_window(options, source.duration)
    window: list[str] = []
    if start is not None:
        window += ["-ss", f"{start:.3f}"]
    if length is not None:
        window += ["-t", f"{length:.3f}"]

    kbps = options.get("audio_bitrate")
    if wanted == "original":
        codec, ext, copy = source.acodec, _ORIGINAL_EXT.get(source.acodec, "mka"), True
    else:
        codec, ext = AUDIO_FORMATS[wanted]
        changed = any(options.get(k) for k in ("normalize", "sample_rate", "channels", "bit_depth"))
        copy = codec == source.acodec and not kbps and not changed and codec != "pcm"

    head = [*SAFE_INPUT, *window, "-i", input_path]
    maps = ["-map", "0:a:0"]
    art: list[str] = []
    if cover and ext in ("mp3", "m4a", "flac"):
        head += [*SAFE_INPUT, "-i", cover]
        maps += ["-map", "1:v:0"]
        art = ["-c:v", "copy", "-disposition:v:0", "attached_pic"]

    if copy:
        encode = ["-c:a", "copy"]
    elif codec in ("pcm", "flac"):
        # Lossy sources have no bit depth of their own, so more than 16 would only add size.
        deep = (options.get("bit_depth") or source.bits or 16) > 16
        if codec == "pcm":
            encode = ["-c:a", "pcm_s24le" if deep else "pcm_s16le"]
        else:
            encode = ["-c:a", "flac", "-sample_fmt", "s32" if deep else "s16"]
    else:
        # Without an explicit choice, stay close to the source instead of inflating the file.
        auto = min((r for r in (128, 192, 256, 320) if r >= (source.audio_kbps or 192)), default=320)
        if codec == "opus":
            auto = min(auto, 256)  # the most a single channel can hold
        encode = ["-c:a", _AUDIO_ENCODER[codec], "-b:a", f"{kbps or auto}k"]
        if codec == "mp3":
            encode += ["-id3v2_version", "3"]
    if not copy:
        rate = options.get("sample_rate")
        if options.get("normalize"):
            encode = ["-af", "loudnorm=I=-14:TP=-1.5:LRA=11", *encode]
            # The filter works at 192 kHz and would leave the file that way.
            rate = rate or (48000 if codec == "opus" else min(source.sample_rate or 48000, 48000))
        encode += ["-ar", str(rate)] if rate else []
        encode += ["-ac", str(options["channels"])] if options.get("channels") else []
    muxer = {"m4a": "ipod", "aac": "adts", "mka": "matroska", "opus": "opus", "ogg": "ogg"}.get(ext, ext)
    return Plan([[*head, *maps, *encode, *art, *_metadata(meta), "-f", muxer]], ext, copies_all=copy)


def plan_image(source: Source, options: dict, *, input_path: str, at: float | None = None) -> Plan:
    ext = options["container"]
    if ext == "original":
        ext = {"mjpeg": "jpg", "png": "png", "webp": "webp"}.get(source.vcodec or "", "png")
    if at is not None and source.duration and at >= source.duration:
        raise DropError("bad_trim", "That frame time is past the end of the video.")
    seek = ["-ss", f"{at:.3f}"] if at else []
    limit = options.get("image_max")
    wide, high = options.get("image_width") or limit, options.get("image_height") or limit
    filters = []
    if (wide or high) and options.get("keep_aspect", True):  # fits inside the box and never enlarges
        filters = [f"scale='min({wide or 'iw'},iw)':'min({high or 'ih'},ih)':force_original_aspect_ratio=decrease:flags=lanczos"]
    elif wide or high:
        filters = [f"scale={wide or 'iw'}:{high or 'ih'}:flags=lanczos", "setsar=1"]
    vf = ["-vf", ",".join(filters)] if filters else []
    level = options.get("image_quality") or 90
    encode = {
        "jpg": ["-c:v", "mjpeg", *(["-qmin", "1", "-q:v", "1", "-pix_fmt", "yuvj444p"] if level == 100 else
                                    ["-q:v", str(round(2 + (100 - level) * 0.29)), "-pix_fmt", "yuvj420p"])],
        "png": ["-c:v", "png"],
        "webp": ["-c:v", "libwebp", *(["-lossless", "1"] if level == 100 else ["-quality", str(level)])],
    }[ext]
    muxer = "webp" if ext == "webp" else "image2pipe"
    return Plan([[*SAFE_INPUT, *seek, "-i", input_path, "-map", "0:v:0", *vf, "-frames:v", "1", *encode, "-f", muxer]], ext)


def run(ffmpeg: str, arguments: list[str], output: Path | None, cwd: Path, *, length: float | None = None,
        max_bytes: int | None = None, on_progress: Callable[[float, float | None], None] | None = None) -> None:
    """Run one FFmpeg pass, reporting (fraction, speed) as it goes."""
    command = [ffmpeg, "-hide_banner", "-nostdin", "-v", "error", "-nostats", "-progress", "pipe:1", "-y", *arguments]
    if max_bytes and output:
        command += ["-fs", str(max_bytes)]
    command.append(str(output) if output else "-")
    process = subprocess.Popen(command, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    tail: deque[str] = deque(maxlen=12)
    speed: float | None = None
    assert process.stdout
    for line in process.stdout:
        key, _, value = line.strip().partition("=")
        if key == "speed" and value.rstrip("x").replace(".", "", 1).strip().isdigit():
            speed = float(value.rstrip("x"))
        elif key == "out_time_us" and value.lstrip("-").isdigit():
            if on_progress and length:
                on_progress(min(1.0, max(0.0, int(value) / 1_000_000 / length)), speed)
        elif not _is_progress_key(key):
            tail.append(line.strip())
    if process.wait() != 0:
        raise RuntimeError("ffmpeg: " + " | ".join(tail))
    if output and (not output.exists() or output.stat().st_size == 0):
        raise RuntimeError("ffmpeg produced an empty file: " + " | ".join(tail))
    if max_bytes and output and output.stat().st_size >= max_bytes * 0.999:
        raise DropError("too_large", f"The converted file went over the {max_bytes // (1024 * 1024)} MB limit.")


def _is_progress_key(key: str) -> bool:
    return key in {"frame", "fps", "bitrate", "total_size", "out_time_us", "out_time_ms", "out_time",
                   "dup_frames", "drop_frames", "speed", "progress"} or key.startswith("stream_")
