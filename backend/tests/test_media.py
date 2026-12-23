"""End to end: real downloads and conversions, checked with ffprobe."""

import json

import pytest

from app import media
from app.config import Settings

SETTINGS = Settings()


def inspect(path):
    return media.probe(SETTINGS.ffprobe, path)


def test_probe_direct_video(drop, site):
    result = drop.probe(f"{site}/clip.mp4")
    assert result["kind"] == "video" and result["title"] == "clip"


def test_probe_hls_lists_real_qualities(drop, site):
    assert [q["height"] for q in drop.probe(f"{site}/master.m3u8")["qualities"]] == [480, 240]


def test_download_hls_at_chosen_quality(drop, site):
    probe = drop.probe(f"{site}/master.m3u8")
    job, (path,) = drop.run({"url": probe["url"], "probe_id": probe["probe_id"]}, mode="video", container="mp4", height=240)
    out = inspect(path)
    assert (out.vcodec, out.height, out.acodec) == ("h264", 240, "aac") and out.duration == pytest.approx(8, abs=0.3)
    assert path.name == "master [240p].mp4"


def test_subtitles_only(drop, site):
    _, (path,) = drop.run({"url": f"{site}/page.html"}, mode="subtitles", container="vtt", subtitle_format="vtt")
    assert path.read_text("utf-8").startswith("WEBVTT") and path.name.endswith(".en.vtt")
    assert drop.fail({"url": f"{site}/clip.mp4"}, mode="subtitles", container="srt")["error_code"] == "no_subtitles"


def test_playlist_disguised_as_video_cannot_read_local_files(drop, site, site_dir):
    response = drop.client.post("/api/uploads", params={"name": "x.mp4"}, content=(site_dir / "disguised.mp4").read_bytes())
    assert response.json()["error"]["code"] == "unreadable"
    job = drop.fail({"url": f"{site}/disguised.mp4"}, mode="video", container="mp4")
    assert "SECRET" not in json.dumps(job)


def test_filenames_survive_the_download_header(drop, site):
    job, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="video", container="mp4")
    response = drop.client.get(f"/api/jobs/{job['id']}/files/0")
    assert response.content == path.read_bytes() and "attachment" in response.headers["content-disposition"]
    assert response.headers["x-content-type-options"] == "nosniff"
    partial = drop.client.get(f"/api/jobs/{job['id']}/files/0", headers={"Range": "bytes=0-9"})
    assert partial.status_code == 206 and len(partial.content) == 10
