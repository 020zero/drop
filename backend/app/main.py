"""HTTP API, and the built web interface served from the same origin."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import ipaddress
import json
import logging
import re
import secrets
import shutil
import subprocess
import uuid
from collections import Counter
from contextlib import asynccontextmanager
from importlib.metadata import version
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException

from . import platforms, updates
from .config import MB, Settings
from .errors import DropError
from .jobs import Manager
from .limits import RateLimited, RateLimiter
from .models import JobsRequest, ProbeRequest
from .runner import worker_environment
from .security import validate_url

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

_COOKIE = "drop_visitor"
_KEY_COOKIE = "drop_key"
_TOKEN = re.compile(r"^[\w-]{43}$")
_API_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox"


def _error(code: str, message: str, status: int, headers: dict | None = None) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status, headers)


def _page_csp(web_dir: Path) -> str:
    """Allow exactly the inline scripts Next.js wrote into the exported pages, by hash."""
    hashes: set[str] = set()
    for page in web_dir.rglob("*.html"):
        for script in re.findall(r"<script(?![^>]*\ssrc=)[^>]*>(.*?)</script>", page.read_text("utf-8"), re.DOTALL):
            hashes.add("'sha256-" + base64.b64encode(hashlib.sha256(script.encode()).digest()).decode() + "'")
    return ("default-src 'self'; script-src 'self' " + " ".join(sorted(hashes)) +
            "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; "
            "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


def address_of(peer: str, forwarded: str | None) -> str:
    """The visitor's address for limits. forwarded is only passed when our own proxy wrote its last entry."""
    try:
        ip = ipaddress.ip_address((forwarded or "").rsplit(",", 1)[-1].strip() or peer)
    except ValueError:
        return peer
    if ip.version == 6:  # one household has a whole /64
        return str(ip.ipv4_mapped or ipaddress.ip_network((ip, 64), strict=False))
    return str(ip)


def _tool_version(path: str | None) -> str | None:
    if not path:
        return None
    try:
        text = subprocess.run([path, "-version" if "ffmpeg" in path else "--version"],
                              capture_output=True, text=True, timeout=10).stdout
        return (re.search(r"version (\S+)", text) or re.search(r"v?(\S+)", text)).group(1).split("-")[0]  # type: ignore[union-attr]
    except (OSError, subprocess.SubprocessError, AttributeError):
        return None


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    manager = Manager(settings)
    limiter = RateLimiter()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        manager.start()
        app.state.versions = {"yt_dlp": version("yt-dlp"), "ffmpeg": _tool_version(settings.ffmpeg), "node": _tool_version(settings.node)}
        if settings.updates:
            folder = Path(settings.updates)
            if newer := updates.newest(folder):
                app.state.versions["yt_dlp"] = newer.name
            updates.keep_current(folder, manager.proxy.url, worker_environment(settings, settings.tmp_dir, manager.proxy.url), lambda now: app.state.versions.update(yt_dlp=now))
        yield
        await run_in_threadpool(manager.stop)

    app = FastAPI(title="DROP", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.manager = manager
    app.state.settings = settings
    policy: dict[str, Any] = {"stamp": None, "value": _API_CSP}

    def page_csp() -> str:
        """Follows a rebuild of the interface. A policy from the previous build would block every script on the page."""
        stamp = tuple(sorted((str(p), p.stat().st_mtime_ns) for p in settings.web_dir.rglob("*.html"))) if settings.web_dir.is_dir() else ()
        if stamp and stamp != policy["stamp"]:
            policy.update(value=_page_csp(settings.web_dir), stamp=stamp)
        return policy["value"]

    uploading: Counter[str] = Counter()
    listening: Counter[str] = Counter()

    def client(request: Request) -> str:
        peer = request.client.host if request.client else "local"
        return address_of(peer, request.headers.get("x-forwarded-for") if settings.behind_proxy else None)

    def visitor(request: Request) -> str:
        """Whose downloads these are. Empty in local mode. The database only holds a hash of the cookie."""
        if not settings.public:
            return ""
        token = request.cookies.get(_COOKIE, "")
        if not _TOKEN.match(token):
            raise DropError("no_visitor", "DROP needs one cookie to keep your downloads apart from everyone else's. Allow cookies, then reload the page.", 401)
        return hashlib.sha256(token.encode()).hexdigest()

    # -- guards ---------------------------------------------------------------

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if settings.access_key and not hmac.compare_digest(request.cookies.get(_KEY_COOKIE, "").encode(), settings.access_key.encode()):
            return _error("no_key", "Only the DROP app may use this address.", 403)
        # The Host check defeats DNS rebinding and the Origin check defeats cross-site
        # requests. Without them any web page could drive a server on localhost.
        host = request.headers.get("host", "").lower()
        name = host.rsplit(":", 1)[0] if re.search(r":\d+$", host) else host
        if name not in settings.allowed_hosts:
            hint = "" if settings.public else " Open DROP at http://localhost:8000."
            return _error("bad_host", f"This address is not allowed.{hint}", 421)
        origin = request.headers.get("origin")
        if origin and origin not in settings.allowed_origins and urlsplit(origin).netloc.lower() != host:
            return _error("bad_origin", "Requests from other sites are not allowed.", 403)
        if request.headers.get("sec-fetch-site") == "cross-site" and request.url.path.startswith("/api/"):
            return _error("bad_origin", "Requests from other sites are not allowed.", 403)

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        api = request.url.path.startswith("/api/")
        is_page = response.headers.get("content-type", "").startswith("text/html")
        response.headers["Content-Security-Policy"] = page_csp() if is_page and not api else _API_CSP
        if api:
            response.headers.setdefault("Cache-Control", "no-store")
        elif settings.public and is_page:
            # Set with the page, so every request the page makes already carries it.
            token = request.cookies.get(_COOKIE, "")
            response.set_cookie(_COOKIE, token if _TOKEN.match(token) else secrets.token_urlsafe(32), max_age=30 * 86400,
                                httponly=True, samesite="lax", secure=name not in ("localhost", "127.0.0.1"))
        return response

    @app.exception_handler(DropError)
    async def on_drop_error(_: Request, exc: DropError):
        headers = {"Retry-After": str(exc.retry_after)} if isinstance(exc, RateLimited) else None
        return _error(exc.code, exc.message, exc.status, headers)

    @app.exception_handler(RequestValidationError)
    async def on_invalid(_: Request, exc: RequestValidationError):
        first = exc.errors()[0]
        message = str(first.get("msg", "Invalid request.")).removeprefix("Value error, ")
        field = ".".join(str(p) for p in first.get("loc", ()) if p not in ("body", "options"))
        if first.get("type") != "value_error" and field:
            message = f"{field}: {message}"
        return _error("invalid_options", message, 422)

    @app.exception_handler(HTTPException)
    async def on_http_error(request: Request, exc: HTTPException):
        if exc.status_code == 404 and not request.url.path.startswith("/api/"):
            page = settings.web_dir / "404.html"
            if page.is_file():
                return FileResponse(page, 404)
        return _error("http_error", str(exc.detail), exc.status_code)

    # -- information -------------------------------------------------------------

    @app.get("/api/health")
    def health(request: Request):
        return {
            "ready": bool(settings.ffmpeg and settings.ffprobe),
            "abuse_contact": settings.abuse_contact or None,
            "versions": request.app.state.versions,
            "limits": {
                "max_file_mb": settings.max_file_bytes // MB, "max_duration_minutes": settings.max_duration // 60,
                "retention_hours": settings.retention // 3600, "max_queue": settings.max_queue,
                "max_playlist": settings.max_playlist, "concurrent_jobs": settings.concurrent_jobs,
            },
        }

    @app.get("/api/platforms")
    def list_platforms():
        return {"supported": platforms.SUPPORTED, "untested": platforms.UNTESTED, "unsupported": platforms.UNSUPPORTED}

    # -- previews ------------------------------------------------------------------

    @app.post("/api/probe")
    def probe(body: ProbeRequest, request: Request):
        visitor(request)
        limiter.hit(client(request), "probe", settings.probes_per_minute)
        return manager.probe(url=validate_url(body.url))

    @app.get("/api/probes/{probe_id}/thumbnail")
    def probe_thumbnail(probe_id: str, item: int | None = None):
        path = manager.probe_thumb(probe_id, item)
        if not path:
            raise DropError("not_found", "No thumbnail.", 404)
        return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=1800"})

    @app.post("/api/uploads")
    async def upload(request: Request, name: str = "File"):
        """Raw request body, streamed to disk so large files never sit in memory."""
        visitor(request)
        who = client(request)
        limiter.hit(who, "upload", settings.uploads_per_minute)
        if settings.public and uploading[who] >= settings.client_uploads:
            raise DropError("busy", "Wait for your other uploads to finish first.", 429)
        await run_in_threadpool(manager.check_disk)
        too_big = DropError("too_large", f"This file is larger than the {settings.max_file_bytes // MB} MB limit.", 413)
        declared = request.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > settings.max_file_bytes:
            raise too_big
        upload_id = uuid.uuid4().hex
        folder = settings.upload_dir / upload_id
        uploading[who] += 1
        try:
            folder.mkdir(parents=True)
            size = 0
            with (folder / "source").open("wb") as handle:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > settings.max_file_bytes:
                        raise too_big
                    await run_in_threadpool(handle.write, chunk)
            if not size:
                raise DropError("empty", "That file is empty.")
            stem = Path(name.replace("\\", "/")).stem[:200] or "File"
            result = await run_in_threadpool(manager.probe, upload=folder / "source", name=stem)
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        finally:
            uploading[who] -= 1
            if not uploading[who]:
                del uploading[who]
        return {**result, "upload_id": upload_id}

    # -- queue -----------------------------------------------------------------------

    @app.get("/api/jobs")
    def queue(request: Request):
        return {"jobs": manager.queue(visitor(request))}

    @app.post("/api/jobs", status_code=201)
    def create(body: JobsRequest, request: Request):
        owner = visitor(request)
        manager.check_share(client(request), len(body.items))  # before the rate limit, so a refusal does not use it up
        limiter.hit(client(request), "job", settings.jobs_per_minute, len(body.items))
        single = len(body.items) == 1
        rejected: dict[int, DropError] = {}
        for index, item in enumerate(body.items):
            if item.url:
                try:
                    # Addresses are checked again on every connection, so batches skip the lookup here.
                    item.url = validate_url(item.url, resolve=single)
                except DropError as exc:
                    if single:
                        raise
                    rejected[index] = exc  # shown as a failed row, so the rest of the batch still runs
        return {"jobs": manager.add(body.items, body.options, rejected, owner, client(request))}

    @app.post("/api/jobs/dismiss")
    def dismiss(request: Request):
        return {"dismissed": manager.dismiss_finished(visitor(request))}

    @app.post("/api/jobs/{job_id}/cancel")
    def cancel(job_id: str, request: Request):
        return manager.cancel(job_id, visitor(request))

    @app.post("/api/jobs/{job_id}/retry")
    def retry(job_id: str, request: Request):
        owner = visitor(request)
        limiter.hit(client(request), "job", settings.jobs_per_minute)
        return manager.retry(job_id, owner, client(request))

    @app.delete("/api/jobs/{job_id}", status_code=204)
    def delete(job_id: str, request: Request):
        manager.delete(job_id, visitor(request))

    @app.get("/api/jobs/{job_id}/files/{position}")
    def download(job_id: str, position: int, request: Request):
        path, name = manager.file_path(job_id, position, visitor(request))
        return FileResponse(path, filename=name, media_type="application/octet-stream")

    @app.get("/api/jobs/{job_id}/archive")
    def archive(job_id: str, request: Request):
        name, chunks = manager.archive(job_id, visitor(request))
        return StreamingResponse(chunks, media_type="application/zip",
                                 headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})

    @app.get("/api/jobs/{job_id}/thumbnail")
    def thumbnail(job_id: str, request: Request):
        manager.require(job_id, visitor(request))
        path = settings.thumbs_dir / f"{job_id}.jpg"
        if not path.is_file():
            raise DropError("not_found", "No thumbnail.", 404)
        return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})

    @app.get("/api/events")
    async def events(request: Request):
        """Server-sent events: a full snapshot first, then only what changed."""
        owner, who = visitor(request), client(request)
        if settings.public and listening[who] >= 12:
            raise DropError("busy", "DROP is open in too many tabs. Close some of them.", 429)

        async def stream():
            listening[who] += 1
            try:
                async for part in updates():
                    yield part
            finally:
                listening[who] -= 1
                if not listening[who]:
                    del listening[who]

        async def updates():
            revision = manager.revision
            jobs = await run_in_threadpool(manager.queue, owner)
            yield f"event: snapshot\ndata: {json.dumps({'jobs': jobs})}\n\n"
            idle = 0
            while not manager._stopping.is_set() and not await request.is_disconnected():
                await asyncio.sleep(0.25)
                if manager.revision == revision:
                    idle += 1
                    if idle % 40 == 0:
                        yield ": keep-alive\n\n"
                    continue
                found = await run_in_threadpool(manager.changes, revision, owner)
                if not found:  # too far behind: start over
                    revision = manager.revision
                    yield f"event: snapshot\ndata: {json.dumps({'jobs': await run_in_threadpool(manager.queue, owner)})}\n\n"
                    continue
                revision, updated, removed = found
                if not updated and not removed:
                    idle += 1
                    if idle % 40 == 0:
                        yield ": keep-alive\n\n"
                    continue
                idle = 0
                yield f"event: change\ndata: {json.dumps({'jobs': updated, 'removed': removed})}\n\n"

        return StreamingResponse(stream(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"})

    # -- history -----------------------------------------------------------------------

    @app.get("/api/history")
    def history(request: Request, q: str = "", limit: int = 30, offset: int = 0):
        jobs, total = manager.db.history(visitor(request), q.strip()[:200], max(1, min(limit, 100)), max(0, offset))
        return {"jobs": [manager._public(j) for j in jobs], "total": total}

    @app.delete("/api/history")
    def clear_history(request: Request):
        return {"deleted": manager.delete_history(visitor(request))}

    # -- web interface -----------------------------------------------------------------

    @app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def web(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Not found")
        root = settings.web_dir
        if not root.is_dir():
            return _error("no_interface", "The web interface has not been built. Run setup.ps1.", 503)
        # The export stores prefetch data in folders, but the client asks for it with dots:
        # history/__next.history.__PAGE__.txt lives at history/__next.history/__PAGE__.txt
        prefetch = re.sub(r"(__next\.[^/]+)\.(__PAGE__\.txt)$", r"\1/\2", path)
        for candidate in (path, prefetch, f"{path}.html", f"{path}/index.html") if path else ("index.html",):
            target = (root / candidate).resolve()
            if target.is_relative_to(root) and target.is_file():
                fingerprinted = "_next/static/" in target.as_posix()
                cache = "public, max-age=31536000, immutable" if fingerprinted else "no-cache"
                return FileResponse(target, headers={"Cache-Control": cache})
        raise HTTPException(404, "Not found")

    return app
