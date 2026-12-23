"""Previews, the download queue, and cleanup of everything they leave on disk."""

from __future__ import annotations

import io
import logging
import queue
import re
import shutil
import threading
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any, Iterator

from .config import Settings
from .db import FINISHED, Database
from .egress import EgressProxy
from .errors import DropError
from .models import JobItem, Options
from .names import safe_name
from .runner import run_worker
from .security import validate_url

log = logging.getLogger("drop.jobs")
_ID = re.compile(r"^[0-9a-f]{32}$")
_MAX_CHANGES = 5000


def _remove(path: Path) -> None:
    """Delete a tree. Windows can hold handles briefly after a kill, so try a few times."""
    for _ in range(6):
        shutil.rmtree(path, ignore_errors=True)
        if not path.exists():
            return
        time.sleep(0.25)
    log.warning("could not remove %s yet, cleanup will retry", path)


class Manager:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.proxy = EgressProxy()
        self._lock = threading.RLock()
        self._live: dict[str, dict[str, Any]] = {}
        self._cancel: dict[str, threading.Event] = {}
        self._pending: queue.Queue[str | None] = queue.Queue()
        self._probe_slots = threading.BoundedSemaphore(settings.concurrent_probes)
        self._stopping = threading.Event()
        self._threads: list[threading.Thread] = []
        self.revision = 0
        self._changed: dict[str, tuple[int, str]] = {}  # job: (revision, owner)
        self._forgotten = 0  # changes up to this revision are no longer listed

    # -- lifecycle --------------------------------------------------------------

    def start(self) -> None:
        # Nothing in tmp outlives the process that made it.
        shutil.rmtree(self.settings.tmp_dir, ignore_errors=True)
        self.settings.ensure_dirs()
        self.db = Database(self.settings.db_path)
        self.db.interrupt_unfinished(time.time())
        self.proxy.start()
        for i in range(self.settings.concurrent_jobs):
            self._threads.append(threading.Thread(target=self._loop, name=f"job-{i}", daemon=True))
        self._threads.append(threading.Thread(target=self._janitor, name="cleanup", daemon=True))
        for thread in self._threads:
            thread.start()

    def stop(self) -> None:
        self._stopping.set()
        with self._lock:
            for event in self._cancel.values():
                event.set()
        for _ in range(self.settings.concurrent_jobs):
            self._pending.put(None)
        for thread in self._threads:
            thread.join(10)
        self.proxy.stop()
        self.db.close()

    # -- change tracking for the event stream -------------------------------------

    def _touch(self, job_id: str, owner: str | None = None) -> None:
        with self._lock:
            if owner is None:
                known = self._changed.get(job_id)
                owner = known[1] if known else (self.db.get(job_id) or {}).get("owner", "")
            self.revision += 1
            self._changed.pop(job_id, None)
            self._changed[job_id] = (self.revision, owner)  # newest last
            while len(self._changed) > _MAX_CHANGES:
                self._forgotten = self._changed.pop(next(iter(self._changed)))[0]

    def changes(self, since: int, owner: str) -> tuple[int, list[dict], list[str]] | None:
        """(revision, updated jobs, ids no longer in the queue) of one owner, or None when since is too long ago."""
        with self._lock:
            if since < self._forgotten:
                return None
            revision, ids = self.revision, []
            for job_id, (changed, whose) in reversed(self._changed.items()):
                if changed <= since:
                    break
                if whose == owner:
                    ids.append(job_id)
        updated, removed = [], []
        for job_id in reversed(ids):
            job = self.job(job_id)
            if job and job["in_queue"]:
                updated.append(job)
            else:
                removed.append(job_id)
        return revision, updated, removed

    # -- reading --------------------------------------------------------------------

    def _public(self, job: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            live = dict(self._live.get(job["id"], {}))
        job["progress"] = live.get("progress")
        job.pop("owner", None)
        if job["finished_at"] and job["files_available"]:
            job["expires_at"] = job["finished_at"] + self.settings.retention
        else:
            job["expires_at"] = None
        return job

    def job(self, job_id: str) -> dict[str, Any] | None:
        job = self.db.get(job_id)
        return self._public(job) if job else None

    def queue(self, owner: str = "") -> list[dict[str, Any]]:
        return [self._public(j) for j in self.db.queue(owner)]

    def require(self, job_id: str, owner: str = "") -> dict[str, Any]:
        """The job, but only for the visitor it belongs to. Anyone else is told it does not exist."""
        job = self.db.get(job_id) if _ID.match(job_id) else None
        if not job or job["owner"] != owner:
            raise DropError("not_found", "That download no longer exists.", 404)
        return self._public(job)

    def file_path(self, job_id: str, position: int, owner: str = "") -> tuple[Path, str]:
        job = self.require(job_id, owner)
        entry = next((f for f in job["files"] if f["position"] == position), None)
        path = self.settings.files_dir / job["id"] / entry["name"] if entry else None
        if not entry or not path or not job["files_available"] or not path.is_file():
            raise DropError("expired", "This file has been cleaned up. Retry the download to get it again.", 410)
        return path, entry["name"]

    def archive(self, job_id: str, owner: str = "") -> tuple[str, Iterator[bytes]]:
        """Every file of a job as one uncompressed ZIP, written as it is sent so it needs no disk space."""
        job = self.require(job_id, owner)
        paths = [self.file_path(job_id, f["position"], owner) for f in job["files"]]
        if not paths:
            raise DropError("expired", "These files have been cleaned up. Retry the download to get them again.", 410)

        class Pipe(io.RawIOBase):
            parts: list[bytes] = []

            def writable(self) -> bool:
                return True

            def write(self, data) -> int:  # type: ignore[override]
                self.parts.append(bytes(data))
                return len(data)

        def stream() -> Iterator[bytes]:
            pipe = Pipe()
            pipe.parts = []
            with zipfile.ZipFile(pipe, "w", zipfile.ZIP_STORED) as bundle:  # type: ignore[arg-type]
                for path, name in paths:
                    entry = zipfile.ZipInfo.from_file(path, name)
                    with path.open("rb") as source, bundle.open(entry, "w", force_zip64=True) as target:
                        while chunk := source.read(1024 * 1024):
                            target.write(chunk)
                            yield b"".join(pipe.parts)
                            pipe.parts.clear()
            yield b"".join(pipe.parts)

        return f"{safe_name(job['title'])}.zip", stream()

    # -- previews ---------------------------------------------------------------------

    def probe(self, *, url: str | None = None, upload: Path | None = None, name: str | None = None) -> dict[str, Any]:
        probe_id = uuid.uuid4().hex
        if not self._probe_slots.acquire(timeout=20):
            raise DropError("busy", "DROP is busy reading other links. Try again in a moment.", 503)
        work = self.settings.probe_dir / probe_id
        result: dict[str, Any] = {}
        try:
            work.mkdir(parents=True)
            run_worker(
                self.settings,
                {"task": "probe", "url": url, "path": str(upload) if upload else None, "name": name,
                 "work_dir": str(work), "proxy": self.proxy.url},
                lambda e: result.update(e.get("media") or {}), timeout=self.settings.probe_timeout,
            )
        except BaseException:
            _remove(work)
            raise
        finally:
            self._probe_slots.release()
        result["probe_id"] = probe_id
        result["url"] = url
        result["thumbnail"] = bool(result.get("thumbnail"))
        return result

    def probe_thumb(self, probe_id: str, item: int | None = None) -> Path | None:
        path = self.settings.probe_dir / probe_id / f"thumb{item or ''}.jpg"
        return path if _ID.match(probe_id) and path.is_file() else None

    def upload_path(self, upload_id: str) -> Path:
        path = self.settings.upload_dir / upload_id / "source"
        if not _ID.match(upload_id) or not path.is_file():
            raise DropError("upload_expired", "That uploaded file has been cleaned up. Add it again.", 410)
        return path

    # -- queue ------------------------------------------------------------------------------

    def check_disk(self) -> None:
        if shutil.disk_usage(self.settings.data_dir).free < self.settings.min_free_bytes:
            if self.settings.public:
                raise DropError("disk_full", "DROP has no room for new files right now. Try again in a while.", 507)
            raise DropError("disk_full", "There is not enough free disk space. Clear some history or free up space.", 507)

    def check_share(self, client: str, wanted: int) -> None:
        """Public mode: one visitor cannot take the whole queue. Counted by address, because cookies are easy to drop."""
        if not self.settings.public:
            return
        limit = self.settings.client_jobs
        with self._lock:
            waiting = sum(live["client"] == client for live in self._live.values())
        if waiting + wanted > limit:
            raise DropError("queue_full", f"You can have {limit} downloads waiting at a time. Choose fewer, or wait for some to finish.", 429)

    def add(self, items: list[JobItem], options: Options, rejected: dict[int, DropError] | None = None,
            owner: str = "", client: str = "") -> list[dict[str, Any]]:
        self.check_disk()
        with self._lock:
            self.check_share(client, len(items))
            waiting = len(self._live)
            if waiting + len(items) > self.settings.max_queue:
                raise DropError("queue_full", f"The queue holds {self.settings.max_queue} downloads at a time. Wait for some to finish.", 429)
            created = []
            for offset, item in enumerate(items):
                if item.upload_id:
                    self.upload_path(item.upload_id)
                job_id = uuid.uuid4().hex
                refused = (rejected or {}).get(offset)
                thumb = self.probe_thumb(item.probe_id, item.picks[0] if item.picks else None) if item.probe_id else None
                if thumb:
                    shutil.copyfile(thumb, self.settings.thumbs_dir / f"{job_id}.jpg")
                self.db.insert({
                    "id": job_id, "owner": owner, "url": item.url, "upload_id": item.upload_id, "item": item.item, "picks": item.picks,
                    "title": item.title or item.url or "Local file", "uploader": None,
                    "site": None if item.url else "Local file", "duration": None,
                    "options": options.model_dump(), "status": "failed" if refused else "queued",
                    "error_code": refused.code if refused else None, "error_message": refused.message if refused else None,
                    "warnings": [], "has_thumb": bool(thumb), "in_queue": True, "files_available": False,
                    # Distinct timestamps keep a batch in the order it was pasted.
                    "created_at": time.time() + offset / 1000, "finished_at": time.time() if refused else None,
                })
                if refused:
                    self._touch(job_id)
                else:
                    self._enqueue(job_id, item.probe_id, client)
                created.append(job_id)
        return [self.require(j, owner) for j in created]

    def _enqueue(self, job_id: str, probe_id: str | None, client: str) -> None:
        with self._lock:
            self._live[job_id] = {"probe_id": probe_id, "progress": None, "client": client}
            self._cancel[job_id] = threading.Event()
        self._touch(job_id)
        self._pending.put(job_id)

    def retry(self, job_id: str, owner: str = "", client: str = "") -> dict[str, Any]:
        job = self.require(job_id, owner)
        with self._lock:
            if job_id in self._live:
                raise DropError("busy", "This download is already in the queue.", 409)
            self.check_share(client, 1)
            if len(self._live) >= self.settings.max_queue:
                raise DropError("queue_full", "The queue is full. Wait for some downloads to finish.", 429)
            if job["upload_id"]:
                self.upload_path(job["upload_id"])
            else:
                validate_url(job["url"], resolve=False)  # links refused in a batch are stored as typed
            self.check_disk()
            _remove(self.settings.files_dir / job_id)
            self.db.set_files(job_id, [])
            self.db.update(job_id, status="queued", error_code=None, error_message=None, warnings=[],
                           in_queue=True, files_available=False, finished_at=None, created_at=time.time())
            self._enqueue(job_id, None, client)
        return self.require(job_id, owner)

    def cancel(self, job_id: str, owner: str = "") -> dict[str, Any]:
        self.require(job_id, owner)
        with self._lock:
            event = self._cancel.get(job_id)
            if event:
                event.set()
            # Running jobs are finished by their own thread. Waiting ones end here.
            if job_id in self._live and self.db.get(job_id)["status"] == "queued":
                self._finish(job_id, status="cancelled")
        return self.require(job_id, owner)

    def dismiss_finished(self, owner: str = "") -> int:
        count = 0
        for job in self.db.queue(owner):
            if job["status"] in FINISHED:
                self.db.update(job["id"], in_queue=False)
                self._touch(job["id"])
                count += 1
        return count

    def delete(self, job_id: str, owner: str = "") -> None:
        self.require(job_id, owner)
        with self._lock:
            if job_id in self._live:
                raise DropError("busy", "Cancel this download before deleting it.", 409)
            self.db.delete(job_id)
        _remove(self.settings.files_dir / job_id)
        (self.settings.thumbs_dir / f"{job_id}.jpg").unlink(missing_ok=True)
        self._touch(job_id, owner)

    def delete_history(self, owner: str = "") -> int:
        ids = self.db.finished_ids(owner)
        for job_id in ids:
            try:
                self.delete(job_id, owner)
            except DropError:
                pass  # retried or removed by someone else meanwhile
        return len(ids)

    # -- running -------------------------------------------------------------------------------

    def _loop(self) -> None:
        while (job_id := self._pending.get()) is not None:
            if self._stopping.is_set():
                return
            try:
                self._run(job_id)
            except Exception:
                log.exception("job %s crashed", job_id)
                self._finish(job_id, status="failed", error_code="internal",
                             error_message="Something went wrong inside DROP. Retry, and check the server log if it happens again.")

    def _run(self, job_id: str) -> None:
        with self._lock:
            live, cancelled = self._live.get(job_id), self._cancel.get(job_id)
            if not live or not cancelled:
                return  # cancelled while waiting
            job = self.db.get(job_id)
            assert job
            self.db.update(job_id, status="running")
            live["progress"] = {"phase": "starting", "percent": None}
        self._touch(job_id)

        work = self.settings.work_dir / job_id
        out = self.settings.files_dir / job_id
        files: list[dict[str, Any]] = []
        warnings: list[str] = []

        def on_event(event: dict[str, Any]) -> None:
            kind = event.pop("event")
            if kind == "progress":
                with self._lock:
                    live["progress"] = event
            elif kind == "meta":
                changes = {k: event[k] for k in ("title", "uploader", "site", "duration")}
                if event.get("thumbnail") and (work / "thumb.jpg").is_file():
                    shutil.copyfile(work / "thumb.jpg", self.settings.thumbs_dir / f"{job_id}.jpg")
                    changes["has_thumb"] = True
                self.db.update(job_id, **changes)
            elif kind == "file":
                files.append(event)
            elif kind == "done":
                warnings.extend(event["warnings"])
            self._touch(job_id)

        try:
            _remove(work)
            _remove(out)
            work.mkdir(parents=True)
            out.mkdir(parents=True)
            path = self.upload_path(job["upload_id"]) if job["upload_id"] else None
            info = self.settings.probe_dir / live["probe_id"] / "info.json" if live["probe_id"] else None
            run_worker(
                self.settings,
                {"task": "job", "url": job["url"], "path": str(path) if path else None, "name": job["title"],
                 "item": job["item"], "picks": job["picks"], "info_path": str(info) if info and info.is_file() else None,
                 "has_thumb": job["has_thumb"], "options": job["options"],
                 "work_dir": str(work), "out_dir": str(out), "proxy": self.proxy.url},
                on_event, timeout=self.settings.job_timeout, cancelled=cancelled,
            )
            self.db.set_files(job_id, files)
            self._finish(job_id, status="done", warnings=warnings, files_available=True)
        except DropError as exc:
            _remove(out)
            if exc.code == "cancelled":
                self._finish(job_id, status="cancelled")
            else:
                self._finish(job_id, status="failed", error_code=exc.code, error_message=exc.message)
        finally:
            _remove(work)

    def _finish(self, job_id: str, **changes: Any) -> None:
        with self._lock:
            self._live.pop(job_id, None)
            self._cancel.pop(job_id, None)
            self.db.update(job_id, finished_at=time.time(), **changes)
        self._touch(job_id)

    # -- cleanup -----------------------------------------------------------------------------------

    def _janitor(self) -> None:
        while not self._stopping.is_set():
            try:
                self.sweep()
            except Exception:
                log.exception("cleanup failed")
            self._stopping.wait(120)

    def sweep(self, now: float | None = None) -> None:
        """Remove expired files, previews, uploads and anything left behind by dead jobs."""
        now = now or time.time()
        for job_id in self.db.expired(now - self.settings.retention):
            _remove(self.settings.files_dir / job_id)
            self.db.update(job_id, files_available=False)
            self._touch(job_id)
        if self.settings.public:  # strangers' links and titles are not kept either
            for job_id in self.db.finished_before(now - self.settings.retention):
                try:
                    self.delete(job_id, (self.db.get(job_id) or {}).get("owner", ""))
                except DropError:
                    pass

        with self._lock:
            live = set(self._live)
            in_use = {(self.db.get(j) or {}).get("upload_id") for j in live}
            probes_in_use = {v["probe_id"] for v in self._live.values()}

        def stale(root: Path, ttl: int, keep: set) -> None:
            for path in root.iterdir():
                try:
                    if path.name not in keep and path.stat().st_mtime < now - ttl:
                        _remove(path)
                except FileNotFoundError:
                    continue

        stale(self.settings.probe_dir, self.settings.probe_ttl, probes_in_use)
        stale(self.settings.upload_dir, self.settings.upload_retention, in_use)
        stale(self.settings.work_dir, 60, live)
        for path in self.settings.files_dir.iterdir():
            if path.name not in live and path.stat().st_mtime < now - 60 and not self.db.get(path.name):
                _remove(path)
