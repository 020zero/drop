"""Queue behaviour, limits, isolation, cleanup and the request guards."""

import json
import time

import pytest

from app.limits import RateLimiter


def test_private_redirect_is_blocked(drop, site):
    assert drop.probe_error(f"{site}/to-private") == "blocked_address"
    assert drop.fail({"url": f"{site}/to-private"}, mode="video", container="mp4")["error_code"] == "blocked_address"


@pytest.mark.parametrize("path,code", [("status-403.mp4", "forbidden"), ("status-404.mp4", "not_found"), ("status-429.mp4", "rate_limited_upstream"), ("empty.html", "unsupported")])
def test_clear_errors(drop, site, path, code):
    assert drop.probe_error(f"{site}/{path}") == code


def test_size_limit(drop, site):
    job = drop.fail({"url": f"{site}/huge.mp4"}, mode="video", container="mp4")
    assert job["error_code"] == "too_large" and "100 MB" in job["error_message"]


def test_progress_then_cancel(drop, site):
    job_id = drop.start({"url": f"{site}/slow.mp4"}, mode="video", container="mp4")
    seen = []
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline and len(seen) < 3:
        progress = drop.manager.job(job_id)["progress"]
        if progress and progress.get("received") and progress["received"] not in seen:
            seen.append(progress["received"])
        time.sleep(0.05)
    assert len(seen) == 3 and seen == sorted(seen) and progress["total"] == 50_000_000
    assert drop.client.delete(f"/api/jobs/{job_id}").status_code == 409
    drop.client.post(f"/api/jobs/{job_id}/cancel")
    assert drop.wait(job_id, 10)["status"] == "cancelled"
    time.sleep(1)
    assert not (drop.settings.work_dir / job_id).exists() and not (drop.settings.files_dir / job_id).exists()


def test_batch_runs_in_order_and_isolates_failures(drop, site):
    items = [{"url": f"{site}/{p}"} for p in ("tone.mp3", "status-404.mp4", "clip.mp4")]
    response = drop.client.post("/api/jobs", json={"items": items, "options": {"mode": "audio", "container": "mp3"}})
    jobs = [drop.wait(j["id"]) for j in response.json()["jobs"]]
    assert [j["status"] for j in jobs] == ["done", "failed", "done"]
    assert [j["title"] for j in (jobs[0], jobs[2])] == ["tone", "clip"]


def test_waiting_jobs_cancel_immediately(drop, site):
    ids = [drop.start({"url": f"{site}/slow.mp4"}, mode="video", container="mp4") for _ in range(4)]
    assert drop.client.post(f"/api/jobs/{ids[3]}/cancel").json()["status"] == "cancelled"
    for job_id in ids[:3]:
        drop.client.post(f"/api/jobs/{job_id}/cancel")
    assert all(drop.wait(i, 15)["status"] == "cancelled" for i in ids)


def test_retry_history_expiry_and_delete(drop, site):
    job, (path,) = drop.run({"url": f"{site}/tone.mp3"}, mode="audio", container="mp3")
    found = drop.client.get("/api/history", params={"q": "tone"}).json()
    assert job["id"] in [j["id"] for j in found["jobs"]]
    assert drop.client.get("/api/history", params={"q": "100%_nope"}).json()["total"] == 0

    drop.manager.sweep(now=time.time() + drop.settings.retention + 5)
    assert not path.exists()
    gone = drop.client.get(f"/api/jobs/{job['id']}/files/0")
    assert gone.status_code == 410 and gone.json()["error"]["code"] == "expired"

    drop.client.post(f"/api/jobs/{job['id']}/retry")
    assert drop.wait(job["id"])["status"] == "done"
    drop.client.post("/api/jobs/dismiss")
    assert job["id"] not in [j["id"] for j in drop.client.get("/api/jobs").json()["jobs"]]
    assert drop.client.delete(f"/api/jobs/{job['id']}").status_code == 204
    assert drop.client.get(f"/api/jobs/{job['id']}/files/0").status_code == 404
    assert not (drop.settings.files_dir / job["id"]).exists()


def test_cross_site_and_rebinding_requests_are_refused(drop):
    c = drop.client
    assert c.get("/api/jobs", headers={"Host": "evil.example"}).status_code == 421
    assert c.post("/api/jobs/dismiss", headers={"Origin": "https://evil.example"}).status_code == 403
    assert c.post("/api/jobs/dismiss", headers={"Origin": "null"}).status_code == 403
    assert c.get("/api/history", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert c.post("/api/jobs/dismiss", headers={"Origin": "http://localhost:8000"}).status_code == 200


@pytest.mark.parametrize("options", [
    {"mode": "video", "container": "exe"}, {"mode": "video", "container": "webm", "video_codec": "h264"},
    {"mode": "video", "container": "mp4", "trim_start": 5, "trim_end": 2}, {"mode": "video", "container": "mp4", "compression": "target"},
    {"mode": "video", "container": "mp4", "extra_args": "--exec calc"}, {"mode": "audio", "container": "mp3", "audio_bitrate": 9999},
])
def test_bad_options(drop, options):
    response = drop.client.post("/api/jobs", json={"items": [{"url": "https://example.com/a"}], "options": options})
    assert response.status_code == 422 and response.json()["error"]["message"]


def test_paths_cannot_escape(drop):
    for path in ("/api/jobs/..%2f..%2fdrop.sqlite3/files/0", "/api/probes/..%2f..%2f/thumbnail", "/..%2f..%2fbackend/run.py", "/%2e%2e/%2e%2e/README.md"):
        assert drop.client.get(path).status_code in (404, 410, 503), path


def test_rate_limit_over_http(drop, monkeypatch):
    monkeypatch.setattr(drop.settings, "probes_per_minute", 1)
    codes = [drop.client.post("/api/probe", json={"url": "http://10.0.0.1/"}) for _ in range(2)]
    assert codes[-1].status_code == 429 and int(codes[-1].headers["retry-after"]) >= 1


def test_oversized_upload_is_refused(drop, monkeypatch):
    monkeypatch.setattr(drop.settings, "max_file_bytes", 1000)
    response = drop.client.post("/api/uploads", content=b"x" * 2000)
    assert response.status_code == 413
    assert drop.client.post("/api/uploads", content=iter([b"x" * 600] * 3)).status_code == 413


def test_no_temporary_files_remain(drop):
    for _ in range(40):
        if not list(drop.settings.work_dir.iterdir()):
            return
        time.sleep(0.25)
    raise AssertionError(list(drop.settings.work_dir.iterdir()))


def test_env_file(tmp_path, monkeypatch):
    from app.config import load_env_file

    monkeypatch.setenv("DROP_TEST_A", "real")
    monkeypatch.delenv("DROP_TEST_B", raising=False)
    (tmp_path / ".env").write_text('# note\nDROP_TEST_A=file\nDROP_TEST_B="two"\nOTHER=x\n')
    load_env_file(tmp_path / ".env")
    import os
    assert (os.environ["DROP_TEST_A"], os.environ.pop("DROP_TEST_B")) == ("real", "two") and "OTHER" not in os.environ


def test_refused_links_fail_alone_in_a_batch(drop, site):
    items = [{"url": "https://www.netflix.com/title/1"}, {"url": "http://192.168.0.1/a.mp4"}, {"url": f"{site}/tone.mp3"}]
    jobs = drop.client.post("/api/jobs", json={"items": items, "options": {"mode": "audio", "container": "mp3"}}).json()["jobs"]
    assert [j["error_code"] for j in jobs[:2]] == ["drm", "blocked_address"]
    assert drop.wait(jobs[2]["id"])["status"] == "done"
    assert drop.client.post(f"/api/jobs/{jobs[1]['id']}/retry").json()["error"]["code"] == "blocked_address"
