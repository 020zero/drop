"""Fixtures: a real DROP server and a local website that hosts real and hostile media."""

from __future__ import annotations

import json
import subprocess
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import security
from app.config import Settings
from app.main import create_app

REAL_RULE = security.is_public_ip


def ffmpeg(*args: str) -> None:
    subprocess.run([Settings().ffmpeg, "-v", "error", "-y", *args], check=True)


@pytest.fixture(scope="session")
def site_dir(tmp_path_factory) -> Path:
    root = tmp_path_factory.mktemp("site")
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=15:d=8", "-f", "lavfi", "-i", "sine=440:d=8", "-c:v", "libx264",
           "-preset", "ultrafast", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
           "-movflags", "+faststart", str(root / "clip.mp4"))
    ffmpeg("-f", "lavfi", "-i", "sine=440:d=6", "-c:a", "libmp3lame", "-b:a", "192k", "-metadata", "title=Tone", str(root / "tone.mp3"))
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=1600x900", "-frames:v", "1", str(root / "photo.png"))
    for height, rate in ((240, "300k"), (480, "900k")):
        ffmpeg("-i", str(root / "clip.mp4"), "-vf", f"scale=-2:{height}", "-c:v", "libx264", "-preset", "ultrafast", "-b:v", rate,
               "-c:a", "aac", "-hls_time", "2", "-hls_playlist_type", "vod", str(root / f"v{height}.m3u8"))
    (root / "master.m3u8").write_text(
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=450000,RESOLUTION=426x240,CODECS=\"avc1.64001f,mp4a.40.2\"\nv240.m3u8\n"
        "#EXT-X-STREAM-INF:BANDWIDTH=1100000,RESOLUTION=854x480,CODECS=\"avc1.64001f,mp4a.40.2\"\nv480.m3u8\n")
    (root / "subs.vtt").write_text("WEBVTT\n\n00:00:00.500 --> 00:00:02.000\nHello from DROP\n\n00:00:03.000 --> 00:00:05.000\nSecond line\n")
    (root / "subs.m3u8").write_text("#EXTM3U\n#EXT-X-TARGETDURATION:8\n#EXTINF:8,\nsubs.vtt\n#EXT-X-ENDLIST\n")
    (root / "withsubs.m3u8").write_text(
        "#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"s\",NAME=\"English\",LANGUAGE=\"en\",URI=\"subs.m3u8\"\n"
        "#EXT-X-STREAM-INF:BANDWIDTH=450000,RESOLUTION=426x240,CODECS=\"avc1.64001f,mp4a.40.2\",SUBTITLES=\"s\"\nv240.m3u8\n")
    (root / "page.html").write_text(
        "<html><head><title>Watch</title></head><body><video poster='photo.png'><source src='clip.mp4' type='video/mp4'>"
        "<track kind='subtitles' srclang='en' src='subs.vtt'></video></body></html>")
    ffmpeg("-i", str(root / "clip.mp4"), "-t", "3", "-an", "-vf", "scale=320:-2", "-c:v", "libx264", "-preset", "ultrafast", str(root / "short.mp4"))
    ffmpeg("-i", str(root / "clip.mp4"), "-t", "4", "-c", "copy", "-f", "dash", "-seg_duration", "1", (root / "stream.mpd").as_posix())
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=200x120:r=10:d=2", str(root / "moving.gif"))
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=200x120", "-frames:v", "1", str(root / "still.gif"))
    (root / "gallery.html").write_text(
        "<html><head><title>Two clips</title></head><body><video src='clip.mp4'></video><video src='short.mp4'></video></body></html>")
    for name, picture in (("photo", "photo.png"), ("trap", "http://10.0.0.1/photo.png")):  # a page that says it is one photo
        (root / f"{name}.html").write_text(
            f"<html><head><title>P</title><link rel='alternate' type='application/json+oembed' href='{name}.json'></head><body>Hi</body></html>")
        (root / f"{name}.json").write_text(json.dumps({"type": "photo", "title": "A declared photo", "author_name": "Ann", "url": picture}))
    (root / "article.html").write_text(
        "<html><head><title>News</title><meta property='og:type' content='article'><meta property='og:image' content='photo.png'></head><body>Text</body></html>")
    (root / "empty.html").write_text("<html><head><title>Nothing</title></head><body>No media</body></html>")
    (root / "secret.txt").write_text("TOP-SECRET")
    (root / "disguised.mp4").write_text(f"#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nfile:///{(root / 'secret.txt').as_posix()}\n#EXT-X-ENDLIST\n")
    return root


@pytest.fixture(scope="session")
def site(site_dir):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(site_dir), **kwargs)

        def log_message(self, *args): ...

        def do_GET(self):
            route = self.path.split("?")[0]
            if route == "/to-private":
                self.send_response(302)
                self.send_header("Location", "http://10.0.0.1/clip.mp4")
                self.end_headers()
            elif route in ("/status-403.mp4", "/status-404.mp4", "/status-429.mp4"):
                self.send_error(int(route[8:11]))
            elif route == "/slow.mp4":  # trickles so a test can cancel it midway
                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(50_000_000))
                self.end_headers()
                try:
                    for _ in range(600):
                        self.wfile.write(b"\0" * 20_000)
                        time.sleep(0.05)
                except OSError:
                    pass
            elif route == "/huge.mp4":
                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(900 * 1024 * 1024))
                self.end_headers()
                try:
                    self.wfile.write(b"\0" * 1_000_000)
                except OSError:
                    pass
            else:
                try:
                    super().do_GET()
                except ConnectionError:
                    pass  # DROP hangs up early when it only needs the headers

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture(scope="session")
def api(site, tmp_path_factory):
    """The full app. The test website's address is the only private one treated as public."""
    patch = pytest.MonkeyPatch()
    port = int(site.rsplit(":", 1)[1])
    patch.setattr(security, "is_public_ip", lambda ip: str(ip) == "127.0.0.1" or REAL_RULE(ip))
    patch.setattr(security, "ALLOWED_PORTS", security.ALLOWED_PORTS | {port})
    settings = Settings(data_dir=tmp_path_factory.mktemp("data"), max_file_bytes=100 * 1024 * 1024,
                        probes_per_minute=1000, jobs_per_minute=1000, uploads_per_minute=1000)
    with TestClient(create_app(settings), base_url="http://localhost:8000") as client:
        yield client
    patch.undo()


class Drop:
    """Small helper that talks to the API the way the interface does."""

    def __init__(self, client: TestClient):
        self.client = client
        self.manager = client.app.state.manager
        self.settings = client.app.state.settings

    def probe(self, url: str) -> dict:
        response = self.client.post("/api/probe", json={"url": url})
        assert response.status_code == 200, response.text
        return response.json()

    def probe_error(self, url: str) -> str:
        response = self.client.post("/api/probe", json={"url": url})
        assert response.status_code >= 400, response.text
        return response.json()["error"]["code"]

    def upload(self, path: Path) -> dict:
        response = self.client.post("/api/uploads", params={"name": path.name}, content=path.read_bytes())
        assert response.status_code == 200, response.text
        return response.json()

    def start(self, item: dict, **options) -> str:
        response = self.client.post("/api/jobs", json={"items": [item], "options": options})
        assert response.status_code == 201, response.text
        return response.json()["jobs"][0]["id"]

    def wait(self, job_id: str, timeout: float = 240) -> dict:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            job = self.manager.job(job_id)
            if job["status"] in ("done", "failed", "cancelled"):
                return job
            time.sleep(0.05)
        raise AssertionError(f"job did not finish: {job}")

    def run(self, item: dict, **options) -> tuple[dict, list[Path]]:
        job = self.wait(self.start(item, **options))
        assert job["status"] == "done", job["error_message"]
        return job, [self.manager.file_path(job["id"], f["position"])[0] for f in job["files"]]

    def fail(self, item: dict, **options) -> dict:
        job = self.wait(self.start(item, **options))
        assert job["status"] == "failed", job
        return job


@pytest.fixture(scope="session")
def drop(api) -> Drop:
    return Drop(api)
