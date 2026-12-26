"""Every setting in the interface, checked in the file it produces."""

import json
import struct
import subprocess

import pytest

from app import media, picture_tags
from app.config import Settings
from tests.conftest import ffmpeg

SETTINGS = Settings()
# Orientation 6 (turned), camera maker "DROPCAM"
EXIF = b"II*\x00\x08\x00\x00\x00\x02\x00" + struct.pack("<HHII", 0x010F, 2, 8, 38) + struct.pack("<HHIHH", 0x0112, 3, 1, 6, 0) + b"\0\0\0\0" + b"DROPCAM\0"


def inspect(path):
    return media.probe(SETTINGS.ffprobe, path)


def raw(path):
    out = subprocess.run([SETTINGS.ffprobe, "-v", "error", "-of", "json", "-show_streams", "-show_format", str(path)], capture_output=True, check=True)
    return json.loads(out.stdout)


def loudness(path) -> float:
    out = subprocess.run([SETTINGS.ffmpeg, "-hide_banner", "-i", str(path), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True, errors="replace")
    return float(out.stderr.rsplit("I:", 1)[1].split("LUFS")[0])


@pytest.fixture(scope="module")
def tone(drop, site_dir):
    path = site_dir / "quiet.wav"
    ffmpeg("-f", "lavfi", "-i", "sine=440:d=6:r=48000", "-af", "volume=-20dB,aformat=channel_layouts=stereo", "-c:a", "pcm_s24le", "-metadata", "title=Quiet", str(path))
    return {"upload_id": drop.upload(path)["upload_id"], "title": "Quiet"}


def sound(drop, item, **options):
    _, (path,) = drop.run(item, mode="audio", **options)
    streams = raw(path)["streams"]
    assert [s["codec_type"] for s in streams if not s["disposition"]["attached_pic"]] == ["audio"]
    return path, next(s for s in streams if s["codec_type"] == "audio")


@pytest.mark.parametrize("container,codec,rate", [("mp3", "mp3", 256), ("m4a", "aac", 192), ("aac", "aac", 128), ("opus", "opus", 96)])
def test_lossy_formats_and_bitrates(drop, tone, container, codec, rate):
    path, stream = sound(drop, tone, container=container, audio_bitrate=rate)
    assert path.suffix == f".{container}" and stream["codec_name"] == codec
    if container == "mp3":  # the others vary with the sound, and a plain tone needs very little
        assert int(stream["bit_rate"]) == pytest.approx(rate * 1000, rel=0.03)


def test_aac_is_copied_when_it_already_is_aac(drop, site):
    path, stream = sound(drop, {"url": f"{site}/clip.mp4"}, container="aac")
    assert stream["codec_name"] == "aac" and path.read_bytes()[0] == 0xFF


@pytest.mark.parametrize("container,depth,bits", [("wav", None, 24), ("wav", 16, 16), ("flac", None, 24), ("flac", 16, 16), ("flac", 24, 24)])
def test_bit_depth(drop, tone, container, depth, bits):
    path, _ = sound(drop, tone, container=container, bit_depth=depth)
    assert inspect(path).bits == bits


def test_rate_channels_and_loudness(drop, tone, site_dir):
    path, stream = sound(drop, tone, container="mp3", sample_rate=22050, channels=1)
    assert (stream["sample_rate"], stream["channels"]) == ("22050", 1)
    path, stream = sound(drop, tone, container="m4a", normalize=True)
    assert stream["sample_rate"] == "48000" and loudness(site_dir / "quiet.wav") < -30 and loudness(path) == pytest.approx(-14, abs=1.5)
    _, stream = sound(drop, tone, container="opus", normalize=True, channels=1)
    assert stream["channels"] == 1


def test_tags_and_artwork_are_separate_choices(drop, site):
    item = {"url": f"{site}/page.html"}
    plain = inspect(sound(drop, item, container="mp3", embed_metadata=False, embed_cover=False)[0])
    assert plain.title is None and not plain.has_cover
    only_art = inspect(sound(drop, item, container="mp3", embed_metadata=False)[0])
    assert only_art.title is None and only_art.has_cover
    only_tags = inspect(sound(drop, item, container="m4a", embed_cover=False)[0])
    assert only_tags.title == "Watch" and not only_tags.has_cover


def test_tags_already_in_a_file_are_removed_on_request(drop, tone):
    assert inspect(sound(drop, tone, container="mp3")[0]).title == "Quiet"
    assert inspect(sound(drop, tone, container="mp3", embed_metadata=False)[0]).title is None


@pytest.mark.parametrize("options", [
    {"mode": "audio", "container": "wav", "audio_bitrate": 320}, {"mode": "audio", "container": "opus", "audio_bitrate": 320},
    {"mode": "audio", "container": "opus", "sample_rate": 44100}, {"mode": "audio", "container": "mp3", "bit_depth": 24},
    {"mode": "audio", "container": "original", "normalize": True}, {"mode": "audio", "container": "mp4"},
    {"mode": "video", "container": "mp3"}, {"mode": "video", "container": "mp4", "normalize": True}, {"mode": "image", "container": "mp4"},
    {"mode": "video", "container": "mp4", "image_width": 100}, {"mode": "image", "container": "jpg", "image_width": 1}, {"mode": "image", "container": "jpg", "image_quality": 5},
])
def test_combinations_that_make_no_sense_are_refused(drop, options):
    response = drop.client.post("/api/jobs", json={"items": [{"url": "https://example.com/a.mp4"}], "options": options})
    assert response.status_code == 422 and len(response.json()["error"]["message"]) > 10


@pytest.fixture(scope="module")
def photo(site_dir):
    """A photo the way a phone writes it: sideways pixels plus a note saying how to turn them."""
    path = site_dir / "phone.jpg"
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=800x600", "-frames:v", "1", "-bitexact", str(path))
    data = path.read_bytes()
    path.write_bytes(data[:2] + b"\xff\xe1" + struct.pack(">H", len(EXIF) + 8) + b"Exif\0\0" + EXIF + data[2:])
    return path


def picture(drop, item, **options):
    _, (path,) = drop.run(item, mode="image", **options)
    return path, inspect(path)


def test_original_is_the_same_file(drop, site, photo):
    path, _ = picture(drop, {"url": f"{site}/phone.jpg"}, container="original")
    assert path.read_bytes() == photo.read_bytes()


def test_details_can_be_removed_without_changing_the_picture(drop, site, photo):
    path, _ = picture(drop, {"url": f"{site}/phone.jpg"}, container="original", embed_metadata=False)
    data = path.read_bytes()
    assert b"DROPCAM" not in data and picture_tags._orientation(picture_tags.read(data)) == 6
    assert data[-20_000:] == photo.read_bytes()[-20_000:]


@pytest.mark.parametrize("container", ["jpg", "png", "webp"])
@pytest.mark.parametrize("keep", [True, False])
def test_details_follow_the_choice_through_a_conversion(drop, site, photo, container, keep):
    path, out = picture(drop, {"url": f"{site}/phone.jpg"}, container=container, embed_metadata=keep)
    data = path.read_bytes()
    exif = picture_tags.read(data)
    assert (out.width, out.height) == (600, 800)  # turned upright once, not twice
    assert (b"DROPCAM" in data) is keep and picture_tags._orientation(exif or b"") == 1


def test_resizing(drop, site):
    item = {"url": f"{site}/photo.png"}  # 1600 x 900
    size = lambda **o: (lambda s: (s.width, s.height))(picture(drop, item, container="jpg", **o)[1])
    assert size(image_width=800) == (800, 450)
    assert size(image_width=800, image_height=100) == (178, 100)
    assert size(image_width=4000) == (1600, 900)
    assert size(image_width=400, image_height=400, keep_aspect=False) == (400, 400)
    path, out = picture(drop, item, container="original", image_width=320)
    assert path.suffix == ".png" and out.width == 320


def test_quality_changes_size_and_full_quality_webp_is_exact(drop, site, site_dir, tmp_path):
    item = {"url": f"{site}/photo.png"}
    for container in ("jpg", "webp"):
        sizes = [picture(drop, item, container=container, image_quality=q)[0].stat().st_size for q in (20, 50, 75, 90)]
        assert sizes == sorted(sizes) and sizes[0] < sizes[-1]
    exact, _ = picture(drop, item, container="webp", image_quality=100)
    pixels = [subprocess.run([SETTINGS.ffmpeg, "-v", "error", "-i", str(p), "-pix_fmt", "rgb24", "-f", "md5", "-"], capture_output=True).stdout for p in (exact, site_dir / "photo.png")]
    assert pixels[0] == pixels[1]


def test_thumbnail_original_and_frame_are_different_things(drop, site, site_dir):
    path, _ = picture(drop, {"url": f"{site}/page.html"}, container="original")
    assert path.read_bytes() == (site_dir / "photo.png").read_bytes() and "thumbnail" in path.name
    path, out = picture(drop, {"url": f"{site}/page.html"}, container="original", frame_at=2)
    assert "at 2s" in path.name and out.vcodec == "png" and out.width == 1280


def test_resolution_is_a_limit(drop, site):
    _, (path,) = drop.run({"url": f"{site}/master.m3u8"}, mode="video", container="mp4", height=360)
    assert inspect(path).height == 240
    # A plain file does not say how large its picture is before it is here, and nothing smaller is on offer.
    _, (path,) = drop.run({"url": f"{site}/clip.mp4"}, mode="video", container="mp4", height=360)
    assert inspect(path).height == 360 and "[360p]" in path.name


def test_a_rebuilt_interface_keeps_working(tmp_path):
    """The page's scripts are allowed by hash. Old hashes would block every control on the page."""
    from fastapi.testclient import TestClient
    from app.main import create_app

    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<script>first()</script>")
    with TestClient(create_app(Settings(data_dir=tmp_path / "data", web_dir=web)), base_url="http://localhost") as client:
        before = client.get("/").headers["content-security-policy"]
        (web / "index.html").write_text("<script>second_build()</script>")
        after = client.get("/").headers["content-security-policy"]
    assert before != after and "sha256-" in after


def test_localhost_answers_on_both_addresses():
    import run
    ready = run.listeners("127.0.0.1", 0)
    assert ready[0].getsockname()[0] == "127.0.0.1" and all(s.getsockname()[0] in ("127.0.0.1", "::1") for s in ready)
    for listener in ready:
        listener.close()


def make_worker(folder, task="probe", mode="video"):
    from app.worker import Worker

    return Worker({"task": task, "work_dir": str(folder), "max_file_bytes": 10**8, "ffprobe": SETTINGS.ffprobe, "ffmpeg": SETTINGS.ffmpeg,
                   "proxy": "", "cache_dir": str(folder), "max_playlist": 5, "options": {"mode": mode}})


def plain_file(address):
    """What a site offers without a word about it."""
    return {"url": address, "vcodec": None, "acodec": None, "protocol": "http", "ext": "mp4"}


NEWER = [{"url": "x", "vcodec": "av01.0.04M.08", "acodec": "none", "width": height * 16 // 9, "height": height, "protocol": "https"} for height in (720, 1080)]


@pytest.mark.parametrize("task", ["probe", "download"])
def test_a_file_that_plays_everywhere_is_found_when_a_site_does_not_describe_it(site, tmp_path, task):
    from app.formats import select

    small, plain = (plain_file(f"{site}/{name}") for name in ("short.mp4", "clip.mp4"))
    info = {"duration": 8, "formats": [small, plain, *NEWER]}
    make_worker(tmp_path, task).measure(info)
    assert (plain["vcodec"], plain["height"], plain["acodec"]) == ("h264", 720, "aac") and plain["filesize"] > 1000
    assert select(info["formats"], "video", "mp4", 720, None) == [plain]
    assert select(info["formats"], "video", "mp4", None, None)[0] is NEWER[1]


@pytest.mark.parametrize("name,sound", [("clip.mp4", True), ("short.mp4", False)])
def test_sound_is_checked_when_a_site_does_not_say(site, tmp_path, name, sound):
    from app.formats import has_audio

    info = {"duration": 8, "formats": [*(plain_file(f"{site}/{name}") for _ in range(5)), {"url": "x", "vcodec": "h264", "acodec": "none", "height": 480, "protocol": "https"}]}
    make_worker(tmp_path).measure(info)
    assert [has_audio(f) for f in info["formats"]] == [sound] * 5 + [False]


@pytest.mark.parametrize("task,mode", [("probe", "video"), ("job", "video"), ("job", "audio")])
def test_a_silent_file_says_nothing_about_the_others(site, tmp_path, task, mode):
    from app.formats import select

    loud, silent = (plain_file(f"{site}/{name}") for name in ("clip.mp4", "short.mp4"))
    info = {"duration": 8, "formats": [loud, silent, *NEWER]}
    make_worker(tmp_path, task, mode).measure(info)
    assert loud in select(info["formats"], "audio", "mp3", None, None) and silent["acodec"] == (None if mode == "audio" else "none")


def test_only_files_that_matter_are_looked_at(site, tmp_path, monkeypatch):
    worker, seen = make_worker(tmp_path, "job"), []
    monkeypatch.setattr(worker, "sample", lambda chosen, most=3: (seen.append(chosen["url"]), (None, None))[1])
    items = [{"info": {"duration": 8, "formats": [plain_file(f"{site}/{n}.mp4"), *NEWER]}} for n in (1, 2, 3)]
    worker.spec["picks"] = [2]
    worker.measure_all({"items": items})
    assert seen == [f"{site}/2.mp4"]
    worker.options["mode"] = "audio"  # which of the videos plays in more places does not matter then
    worker.measure_all({"items": items})
    assert len(seen) == 1


def test_the_size_of_an_error_page_is_not_the_size_of_a_video(site, tmp_path):
    page = plain_file(f"{site}/empty.html")
    make_worker(tmp_path).measure({"formats": [page]})
    assert "filesize" not in page
