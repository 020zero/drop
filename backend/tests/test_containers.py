"""End to end: real downloads and conversions, checked with ffprobe."""

import pytest

from app import media
from app.config import Settings

SETTINGS = Settings()


def inspect(path):
    return media.probe(SETTINGS.ffprobe, path)


@pytest.mark.parametrize("container,vcodec,acodec", [("mp4", "h264", "aac"), ("mkv", "h264", "aac"), ("mov", "h264", "aac"), ("webm", "vp9", "opus")])
def test_video_containers(drop, site, container, vcodec, acodec):
    _, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="video", container=container)
    out = inspect(path)
    assert (out.vcodec, out.acodec, out.height) == (vcodec, acodec, 720)


@pytest.mark.parametrize("codec", ["h265", "av1"])
def test_video_codecs(drop, site, codec):
    _, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="video", container="mp4", video_codec=codec)
    assert inspect(path).vcodec == codec


def test_precise_trim(drop, site):
    _, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="video", container="mp4", trim_start=1.5, trim_end=4.0)
    # The test clip has 15 frames a second, so allow two frames.
    assert inspect(path).duration == pytest.approx(2.5, abs=2 / 15 + 0.01) and "(trimmed)" in path.name


def test_fast_trim(drop, site):
    _, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="video", container="mp4", trim_start=2, trim_end=6, precise_trim=False)
    assert inspect(path).duration == pytest.approx(4, abs=0.6)


def test_compression_shrinks(drop, site, site_dir):
    sizes = [drop.run({"url": f"{site}/clip.mp4"}, mode="video", container="mp4", compression=c)[1][0].stat().st_size for c in ("light", "strong")]
    assert sizes[1] < sizes[0] < (site_dir / "clip.mp4").stat().st_size
