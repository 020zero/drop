"""End to end: real downloads and conversions, checked with ffprobe."""

import pytest

from app import media
from app.config import Settings

SETTINGS = Settings()


def inspect(path):
    return media.probe(SETTINGS.ffprobe, path)


@pytest.mark.parametrize("container,codec", [("mp3", "mp3"), ("m4a", "aac"), ("opus", "opus"), ("flac", "flac"), ("wav", "pcm"), ("original", "aac")])
def test_audio_formats(drop, site, container, codec):
    _, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="audio", container=container)
    out = inspect(path)
    assert out.acodec == codec and out.vcodec is None and out.duration == pytest.approx(8, abs=0.2)


def test_audio_bitrate(drop, site):
    _, (path,) = drop.run({"url": f"{site}/tone.mp3"}, mode="audio", container="mp3", audio_bitrate=96)
    assert inspect(path).audio_kbps == pytest.approx(96, abs=4)


def test_audio_trim(drop, site):
    _, (path,) = drop.run({"url": f"{site}/tone.mp3"}, mode="audio", container="mp3", trim_start=1, trim_end=3)
    assert inspect(path).duration == pytest.approx(2, abs=0.1)


@pytest.mark.parametrize("container,codec", [("jpg", "mjpeg"), ("webp", "webp"), ("png", "png"), ("original", "png")])
def test_images(drop, site, container, codec):
    assert drop.probe(f"{site}/photo.png")["image"]["width"] == 1600
    _, (path,) = drop.run({"url": f"{site}/photo.png"}, mode="image", container=container)
    out = inspect(path)
    assert (out.vcodec, out.width) == (codec, 1600)


def test_image_resize_and_thumbnail_and_frame(drop, site):
    _, (small,) = drop.run({"url": f"{site}/photo.png"}, mode="image", container="jpg", image_max=640)
    assert inspect(small).width == 640
    _, (thumb,) = drop.run({"url": f"{site}/page.html"}, mode="image", container="jpg")
    assert inspect(thumb).width == 1600
    _, (frame,) = drop.run({"url": f"{site}/clip.mp4"}, mode="image", container="png", frame_at=3.0)
    assert inspect(frame).width == 1280


def test_upload_and_convert(drop, site_dir):
    probe = drop.upload(site_dir / "clip.mp4")
    assert probe["kind"] == "video" and probe["thumbnail"] and [q["height"] for q in probe["qualities"]][:2] == [720, 480]
    _, (path,) = drop.run({"upload_id": probe["upload_id"], "title": "My clip"}, mode="video", container="mp4", height=480)
    assert inspect(path).height == 480 and path.name == "My clip [480p].mp4"
    _, (audio,) = drop.run({"upload_id": probe["upload_id"], "title": "My clip"}, mode="audio", container="mp3")
    assert inspect(audio).acodec == "mp3"


def test_uploaded_subtitle_tracks(drop, site, site_dir, tmp_path):
    _, (mkv,) = drop.run({"url": f"{site}/page.html"}, mode="video", container="mkv", subtitles=["en"], embed_subtitles=True)
    probe = drop.upload(mkv)
    _, (path,) = drop.run({"upload_id": probe["upload_id"]}, mode="subtitles", container="srt", subtitles=[probe["subtitles"][0]["lang"]])
    assert "Second line" in path.read_text("utf-8")


def test_metadata_is_embedded(drop, site):
    _, (path,) = drop.run({"url": f"{site}/page.html"}, mode="audio", container="mp3")
    out = inspect(path)
    assert out.title == "Watch" and out.has_cover
