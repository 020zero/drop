"""Public mode: strangers share the server but never see each other's downloads."""

import json
import time

import pytest
from fastapi.testclient import TestClient

from app import security
from app.config import Settings
from app.db import Database
from app.jobs import Manager
from app.main import address_of, create_app
from tests.conftest import REAL_RULE, Drop

HOST = "https://drop.example"


@pytest.fixture(scope="module")
def app(site, tmp_path_factory):
    patch = pytest.MonkeyPatch()
    patch.setattr(security, "is_public_ip", lambda ip: str(ip) == "127.0.0.1" or REAL_RULE(ip))
    patch.setattr(security, "ALLOWED_PORTS", security.ALLOWED_PORTS | {int(site.rsplit(":", 1)[1])})
    settings = Settings(data_dir=tmp_path_factory.mktemp("public"), public=True, behind_proxy=True, allowed_hosts=("drop.example",),
                        client_jobs=2, probes_per_minute=1000, jobs_per_minute=1000, uploads_per_minute=1000, retention=3600, abuse_contact="a@b.example")
    app = create_app(settings)
    with TestClient(app, base_url=HOST):
        yield app
    patch.undo()


def visitor(app, address):
    client = TestClient(app, base_url=HOST, headers={"X-Forwarded-For": address})  # not entered: the app is already running
    assert client.get("/").status_code == 200
    return client


@pytest.fixture
def ann(app):
    return visitor(app, "203.0.113.1")


@pytest.fixture
def bob(app):
    return visitor(app, "203.0.113.2")


def test_the_cookie(app, ann):
    header = visitor(app, "203.0.113.9").get("/").headers["set-cookie"]
    assert all(part in header for part in ("HttpOnly", "Secure", "SameSite=lax"))
    first = ann.cookies["drop_visitor"]
    ann.get("/history")
    assert ann.cookies["drop_visitor"] == first
    stranger = TestClient(app, base_url=HOST)
    for method, path in (("GET", "/api/jobs"), ("GET", "/api/history"), ("GET", "/api/events"), ("DELETE", "/api/history"), ("POST", "/api/uploads"), ("POST", "/api/jobs/dismiss")):
        assert stranger.request(method, path).status_code == 401, path
    assert stranger.get("/api/jobs", headers={"Cookie": "drop_visitor=' OR 1=1"}).status_code == 401
    assert stranger.get("/api/health").json()["abuse_contact"] == "a@b.example"
    # The website is served by something else, so it gets its cookie by asking for the server's health. Nothing else hands one out.
    fresh = TestClient(app, base_url=HOST)
    assert "set-cookie" not in fresh.get("/api/jobs").headers and "set-cookie" not in fresh.get("/api/platforms").headers
    header = fresh.get("/api/health").headers["set-cookie"]
    assert all(part in header for part in ("HttpOnly", "Secure", "SameSite=lax"))
    token = fresh.cookies["drop_visitor"]
    assert fresh.get("/api/jobs").json() == {"jobs": []} and fresh.get("/api/health").status_code == 200 and fresh.cookies["drop_visitor"] == token
    assert "set-cookie" not in fresh.get("/api/health", headers={"Origin": "https://evil.example"}).headers


def test_nobody_reaches_someone_elses_download(app, ann, bob, site):
    drop = Drop(ann)
    job = drop.start({"url": f"{site}/gallery.html"}, mode="auto", container="original")
    assert app.state.manager and drop.wait(job)["status"] == "done"
    mine = ann.get("/api/jobs").json()["jobs"]
    assert [j["id"] for j in mine] == [job] and "owner" not in mine[0]
    assert bob.get("/api/jobs").json()["jobs"] == [] and bob.get("/api/history").json() == {"jobs": [], "total": 0}
    for method, path in (("GET", "files/0"), ("GET", "archive"), ("GET", "thumbnail"), ("POST", "cancel"), ("POST", "retry"), ("DELETE", "")):
        answer = bob.request(method, f"/api/jobs/{job}/{path}".rstrip("/"))
        assert (answer.status_code, answer.json()["error"]["code"]) == (404, "not_found"), path
    assert bob.post("/api/jobs/dismiss").json() == {"dismissed": 0} and bob.delete("/api/history").json() == {"deleted": 0}
    assert ann.get(f"/api/jobs/{job}/files/0").status_code == 200 and ann.get(f"/api/jobs/{job}/archive").status_code == 200

    manager = app.state.manager
    owners = [manager.db.get(job)["owner"], "someone else"]
    assert ann.cookies["drop_visitor"] not in owners[0]  # only a hash is stored
    assert [j["id"] for j in manager.changes(0, owners[0])[1]] == [job] and manager.changes(0, owners[1])[1:] == ([], [])
    assert ann.delete(f"/api/jobs/{job}").status_code == 204
    assert manager.changes(0, owners[0])[2] == [job] and job not in json.dumps(manager.changes(0, owners[1]))


def test_one_visitor_cannot_fill_the_queue(app, ann, bob, site):
    slow = {"items": [{"url": f"{site}/slow.mp4"}] * 2, "options": {"mode": "auto", "container": "original"}}
    jobs = [j["id"] for j in ann.post("/api/jobs", json=slow).json()["jobs"]]
    fresh_cookie = visitor(app, "203.0.113.1")  # dropping the cookie does not help
    for client in (ann, fresh_cookie):
        answer = client.post("/api/jobs", json={**slow, "items": slow["items"][:1]})
        assert (answer.status_code, answer.json()["error"]["code"]) == (429, "queue_full")
    other = bob.post("/api/jobs", json={**slow, "items": slow["items"][:1]})
    assert other.status_code == 201
    for client, job in [(ann, j) for j in jobs] + [(bob, other.json()["jobs"][0]["id"])]:
        client.post(f"/api/jobs/{job}/cancel")
        assert Drop(client).wait(job)["status"] == "cancelled"


def test_nothing_about_visitors_is_kept(app, ann, site):
    drop = Drop(ann)
    job = drop.start({"url": f"{site}/photo.png"}, mode="auto", container="original")
    drop.wait(job)
    app.state.manager.sweep(now=time.time() + 3700)
    assert app.state.manager.db.get(job) is None and not (app.state.settings.files_dir / job).exists()


def test_addresses_behind_the_proxy():
    assert address_of("10.0.0.1", None) == "10.0.0.1"
    assert address_of("10.0.0.1", "1.1.1.1, 203.0.113.7") == "203.0.113.7"  # only the last entry is ours
    assert address_of("10.0.0.1", "2001:db8:1:2:3::4") == address_of("10.0.0.1", "2001:db8:1:2:ffff::9") == "2001:db8:1:2::/64"
    assert address_of("10.0.0.1", "::ffff:203.0.113.7") == "203.0.113.7" and address_of("local", "nonsense") == "local"


def test_public_limits_are_lower_and_can_be_changed(monkeypatch):
    normal = Settings()
    monkeypatch.setenv("DROP_PUBLIC", "1")
    monkeypatch.setenv("DROP_MAX_DURATION_MINUTES", "90")
    strict = Settings()
    assert not normal.public and strict.public
    assert strict.max_file_bytes < normal.max_file_bytes and strict.retention == 3600 and strict.max_duration == 90 * 60


def test_a_client_that_fell_behind_starts_over(tmp_path, monkeypatch):
    monkeypatch.setattr("app.jobs._MAX_CHANGES", 3)
    manager = Manager(Settings(data_dir=tmp_path))
    manager.db = Database(tmp_path / "x.sqlite3")
    for i in range(5):
        manager._touch(f"job{i}", "a" if i % 2 else "b")
    assert manager.changes(0, "a") is None and len(manager._changed) == 3
    assert manager.changes(2, "a") == (5, [], ["job3"]) and manager.changes(2, "b") == (5, [], ["job2", "job4"])
    manager.db.close()
