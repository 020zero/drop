"""End to end: real downloads and conversions, checked with ffprobe."""

import pytest

from app import media
from app.config import Settings

SETTINGS = Settings()


def inspect(path):
    return media.probe(SETTINGS.ffprobe, path)


@pytest.mark.parametrize("container,codec", [("mp4", "h264"), ("mp4", "h265"), ("webm", "vp9")])
def test_target_size(drop, site, container, codec):
    _, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="video", container=container, video_codec=codec, compression="target", target_mb=1)
    assert 0.4 * 1_000_000 < path.stat().st_size <= 1.12 * 1_000_000


def test_subtitles_beside_and_inside(drop, site):
    assert drop.probe(f"{site}/page.html")["subtitles"] == [{"lang": "en", "name": "en", "auto": False}]
    job, paths = drop.run({"url": f"{site}/page.html"}, mode="video", container="mp4", subtitles=["en"], thumbnail=True)
    assert [f["kind"] for f in job["files"]] == ["media", "subtitle", "thumbnail"]
    assert "Hello from DROP" in paths[1].read_text("utf-8") and "00:00:00,500" in paths[1].read_text("utf-8")
    for container in ("mp4", "mkv", "webm"):
        _, (path,) = drop.run({"url": f"{site}/page.html"}, mode="video", container=container, subtitles=["en"], embed_subtitles=True)
        assert len(inspect(path).subtitles) == 1


def test_segmented_subtitles(drop, site):
    _, (path,) = drop.run({"url": f"{site}/withsubs.m3u8"}, mode="subtitles", container="srt", subtitles=["en"])
    assert "Hello from DROP" in path.read_text("utf-8")


def test_subtitles_follow_the_trim(drop, site):
    _, (_, subs) = drop.run({"url": f"{site}/page.html"}, mode="video", container="mp4", subtitles=["en"], trim_start=2.5, trim_end=6)
    text = subs.read_text("utf-8")
    assert "00:00:00,500 --> 00:00:02,500" in text and "Hello" not in text


def test_embedded_subtitles_follow_the_trim(drop, site):
    probe = drop.upload(drop.run({"url": f"{site}/page.html"}, mode="video", container="mp4", subtitles=["en"], embed_subtitles=True,
                                 trim_start=2.5, trim_end=6)[1][0])
    _, (subs,) = drop.run({"upload_id": probe["upload_id"]}, mode="subtitles", container="srt", subtitles=[probe["subtitles"][0]["lang"]])
    assert "00:00:00,500" in subs.read_text("utf-8")
