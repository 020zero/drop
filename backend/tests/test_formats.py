import dataclasses

import pytest

from app import formats, media
from app.errors import DropError
from app.media import Source


def video(fid, w, h, codec, tbr=1000, **extra):
    return {"format_id": fid, "url": "https://x/" + fid, "width": w, "height": h, "vcodec": codec, "acodec": "none", "tbr": tbr, **extra}


def audio(fid, codec, abr, **extra):
    return {"format_id": fid, "url": "https://x/" + fid, "vcodec": "none", "acodec": codec, "abr": abr, **extra}


CATALOGUE = [
    {"format_id": "sb0", "url": "https://x", "ext": "mhtml", "vcodec": "none", "acodec": "none"},
    audio("140", "mp4a.40.2", 129), audio("251", "opus", 135), audio("251-drc", "opus", 136),
    {"format_id": "18", "url": "https://x/18", "width": 640, "height": 360, "vcodec": "avc1.42001E", "acodec": "mp4a.40.2", "tbr": 500},
    video("136", 1280, 720, "avc1.4d401f"), video("247", 1280, 720, "vp9", 900), video("137", 1920, 1080, "avc1.640028", 2500),
    video("248", 1920, 1080, "vp9", 1800), video("313", 3840, 2160, "vp9", 12000), video("401", 3840, 2160, "av01.0.12M.08", 9000),
    video("337", 3840, 2160, "vp9.2", 15000, dynamic_range="HDR10"), video("rtmp", 7680, 4320, "avc1", protocol="rtmp"),
    video("drm", 7680, 4320, "avc1", has_drm=True),
]


@pytest.mark.parametrize("container,height,expected", [
    ("mp4", 1080, ["137", "140"]), ("webm", 1080, ["248", "251"]), ("mkv", None, ["313", "251"]), ("mp4", None, ["401", "140"]),
    ("mp4", 900, ["136", "140"]), ("mp4", 360, ["18"]), ("mp4", 144, ["18"]),
])
def test_video_selection(container, height, expected):
    assert [f["format_id"] for f in formats.select(CATALOGUE, "video", container, height, None)] == expected


@pytest.mark.parametrize("container,expected", [("m4a", "140"), ("opus", "251"), ("mp3", "251"), ("original", "251")])
def test_audio_selection(container, expected):
    assert formats.select(CATALOGUE, "audio", container, None, None)[0]["format_id"] == expected


def test_original_language_wins():
    tracks = [audio("dub", "opus", 160, language_preference=-1), audio("orig", "opus", 128, language_preference=10)]
    assert formats.pick_audio(tracks)["format_id"] == "orig"


def test_two_cuts_of_one_video_count_as_the_same_size():
    """YouTube calls all of these 480p."""
    short = [video("135", 854, 470, "avc1.4D401F"), video("780", 872, 480, "vp9"), video("788", 872, 480, "av01.0.04M.08"), video("134", 640, 352, "avc1.4D401E")]
    assert formats.pick_video(short)["format_id"] == formats.pick_video(short, 480)["format_id"] == "135"  # plays everywhere
    assert formats.pick_video(short, None, "webm")["format_id"] == "780"
    assert formats.pick_video(short, None, "mp4", "av1")["format_id"] == "788"
    assert formats.pick_video([video("a", 872, 480, "avc1"), video("b", 854, 470, "avc1")])["format_id"] == "a"


def test_describe_lists_only_what_exists():
    summary = formats.describe(CATALOGUE, 100)
    assert [q["height"] for q in summary["qualities"]] == [2160, 1080, 720, 360]
    assert summary["audio"]["bitrate"] == 135
    assert summary["qualities"][1]["size"] == (2500 + 129) * 125 * 100 or summary["qualities"][1]["size"] == 2500 * 125 * 100


def test_vertical_video_uses_short_side():
    assert formats.quality({"width": 1080, "height": 1920}) == 1080


H264 = Source(duration=100, size=1, vcodec="h264", width=1920, height=1080, acodec="aac")


def plan(options, src=H264, **kwargs):
    return media.plan_video(src, src, {"container": "mp4", **options}, inputs=["in"], subtitles=[], meta={}, **kwargs)


def test_copies_when_nothing_needs_encoding():
    p = plan({})
    assert p.copies_all and not p.reencodes_video


@pytest.mark.parametrize("options,kwargs", [
    ({"compression": "balanced"}, {}), ({"trim_start": 5.0}, {}), ({"video_codec": "h265"}, {}), ({"container": "webm"}, {}), ({}, {"scale_to": 720}),
])
def test_encodes_when_needed(options, kwargs):
    assert plan(options, **kwargs).reencodes_video


def test_fast_trim_copies():
    assert plan({"trim_start": 5.0, "trim_end": 9.0, "precise_trim": False}).copies_all


def test_target_size_budget():
    video_kbps, audio_kbps = media.target_bitrates(10, 60, True)
    assert (video_kbps + audio_kbps) * 60 / 8000 <= 10
    with pytest.raises(DropError):
        media.target_bitrates(1, 3600, True)


def test_target_size_is_a_limit():
    """A file below the target stays as it is. A cut one gets no more data than it had."""
    small = dataclasses.replace(H264, size=9_000_000)
    assert plan({"compression": "target", "target_mb": 25}, small).copies_all
    assert plan({"compression": "target", "target_mb": 5}, small).reencodes_video
    louder = plan({"compression": "target", "target_mb": 25, "audio_bitrate": 320}, small).passes[1]
    assert int(louder[louder.index("-b:a") + 1].rstrip("k")) <= media.target_bitrates(25, small.duration, True)[1]
    cut = plan({"compression": "target", "target_mb": 25, "trim_start": 5.0}, small)
    rate = int(cut.passes[1][cut.passes[1].index("-b:v") + 1].rstrip("k"))
    assert rate <= small.size * 8 / 1000 / small.duration * 1.1


def test_trim_past_the_end():
    with pytest.raises(DropError):
        media.trim_window({"trim_start": 200.0}, 100)
    assert media.trim_window({"trim_start": 0.0, "trim_end": 500.0}, 100) == (None, None)


def test_progress_percent_with_unknown_sizes(monkeypatch):
    from app import worker

    events = []
    monkeypatch.setattr(worker, "emit", lambda _event, **data: events.append(data))
    progress = worker.Progress([1000, None], limit=10**9)
    progress.hook({"status": "downloading", "downloaded_bytes": 500, "total_bytes": 1000})
    progress.finish_file(1000)
    progress._last = 0
    progress.hook({"status": "downloading", "downloaded_bytes": 50, "total_bytes": 100})
    assert events[0]["percent"] == 45 and events[0]["total"] is None
    assert events[1]["percent"] == pytest.approx(1050 * 100 / 1100)


def test_shift_srt():
    text = "1\n00:00:00,500 --> 00:00:02,000\nGone\n\n2\n00:00:02,200 --> 00:00:03,000\nCut at start\n\n3\n01:00:00,000 --> 01:00:05,000 X1:1\nTwo\nlines\n"
    assert media.shift_srt(text, 2.5, 1) == "1\n00:00:00,000 --> 00:00:00,500\nCut at start\n"
    assert media.shift_srt(text, 3599, None) == "1\n00:00:01,000 --> 00:00:06,000\nTwo\nlines\n"
    assert media.shift_srt(text, 10, 5) == ""


def test_clean_cues():
    broken = "WEBVTT\n\n00:00.000 --> 00:01.000\n \n00:02.000 --> 00:03.000\nHi\nthere\n00:04.000 --> 00:05.000\nBye\n"
    assert media.clean_cues(broken) == (
        "WEBVTT\n\n00:00.000 --> 00:01.000\n\n00:02.000 --> 00:03.000\nHi\nthere\n\n00:04.000 --> 00:05.000\nBye\n")
    # Rolling captions put a space line inside a cue, and numbered cues must keep their label.
    assert media.clean_cues("00:00.000 --> 00:01.000\n \nword\n") == "00:00.000 --> 00:01.000\nword\n"
    fine = "1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n"
    assert media.clean_cues(fine) == fine
