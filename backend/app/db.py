"""SQLite storage for jobs and their files. One connection guarded by a lock."""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

_SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL DEFAULT '',
    url TEXT,
    upload_id TEXT,
    item INTEGER,
    picks TEXT NOT NULL DEFAULT 'null',
    title TEXT NOT NULL,
    uploader TEXT,
    site TEXT,
    duration REAL,
    options TEXT NOT NULL,
    status TEXT NOT NULL,
    error_code TEXT,
    error_message TEXT,
    warnings TEXT NOT NULL DEFAULT '[]',
    has_thumb INTEGER NOT NULL DEFAULT 0,
    in_queue INTEGER NOT NULL DEFAULT 1,
    files_available INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    finished_at REAL
);
CREATE INDEX IF NOT EXISTS jobs_created ON jobs (created_at DESC);
CREATE TABLE IF NOT EXISTS files (
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY (job_id, position)
);
"""
_COLUMNS = ("id", "owner", "url", "upload_id", "item", "picks", "title", "uploader", "site", "duration", "options", "status",
            "error_code", "error_message", "warnings", "has_thumb", "in_queue", "files_available",
            "created_at", "finished_at")
_JSON = ("options", "warnings", "picks")
_BOOL = ("has_thumb", "in_queue", "files_available")
FINISHED = ("done", "failed", "cancelled")


class Database:
    def __init__(self, path: Path):
        self._lock = threading.RLock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        with self._lock, self._db:
            self._db.execute("PRAGMA journal_mode = WAL")
            self._db.execute("PRAGMA foreign_keys = ON")
            self._db.executescript(_SCHEMA)
            present = {row["name"] for row in self._db.execute("PRAGMA table_info(jobs)")}
            for column, default in (("picks", "'null'"), ("owner", "''")):  # added after the first version
                if column not in present:
                    self._db.execute(f"ALTER TABLE jobs ADD COLUMN {column} TEXT NOT NULL DEFAULT {default}")
            self._db.execute("CREATE INDEX IF NOT EXISTS jobs_owner ON jobs (owner, created_at DESC)")

    def close(self) -> None:
        with self._lock:
            self._db.close()

    def insert(self, job: dict[str, Any]) -> None:
        values = [json.dumps(job[c]) if c in _JSON else job[c] for c in _COLUMNS]
        with self._lock, self._db:
            self._db.execute(
                f"INSERT INTO jobs ({', '.join(_COLUMNS)}) VALUES ({', '.join('?' * len(_COLUMNS))})", values)

    def update(self, job_id: str, **changes: Any) -> None:
        unknown = set(changes) - set(_COLUMNS)
        if unknown:
            raise ValueError(f"Unknown job columns: {unknown}")
        values = [json.dumps(v) if k in _JSON else v for k, v in changes.items()]
        with self._lock, self._db:
            self._db.execute(f"UPDATE jobs SET {', '.join(f'{k} = ?' for k in changes)} WHERE id = ?", [*values, job_id])

    def set_files(self, job_id: str, files: list[dict[str, Any]]) -> None:
        with self._lock, self._db:
            self._db.execute("DELETE FROM files WHERE job_id = ?", (job_id,))
            self._db.executemany(
                "INSERT INTO files (job_id, position, name, size, kind) VALUES (?, ?, ?, ?, ?)",
                [(job_id, i, f["name"], f["size"], f["kind"]) for i, f in enumerate(files)])

    def _load(self, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
        jobs = []
        for row in rows:
            job = dict(row)
            for key in _JSON:
                job[key] = json.loads(job[key])
            for key in _BOOL:
                job[key] = bool(job[key])
            job["files"] = [dict(f) for f in self._db.execute(
                "SELECT position, name, size, kind FROM files WHERE job_id = ? ORDER BY position", (job["id"],))]
            jobs.append(job)
        return jobs

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            jobs = self._load(self._db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchall())
        return jobs[0] if jobs else None

    def queue(self, owner: str) -> list[dict[str, Any]]:
        with self._lock:
            return self._load(self._db.execute("SELECT * FROM jobs WHERE in_queue = 1 AND owner = ? ORDER BY created_at", (owner,)).fetchall())

    def history(self, owner: str, query: str, limit: int, offset: int) -> tuple[list[dict[str, Any]], int]:
        where = f"owner = ? AND status IN ({', '.join('?' * len(FINISHED))})"
        args: list[Any] = [owner, *FINISHED]
        if query:
            escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            where += " AND (title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\' OR site LIKE ? ESCAPE '\\' OR uploader LIKE ? ESCAPE '\\')"
            args += [f"%{escaped}%"] * 4
        with self._lock:
            total = self._db.execute(f"SELECT COUNT(*) FROM jobs WHERE {where}", args).fetchone()[0]
            rows = self._db.execute(
                f"SELECT * FROM jobs WHERE {where} ORDER BY created_at DESC LIMIT ? OFFSET ?", [*args, limit, offset]).fetchall()
            return self._load(rows), total

    def finished_ids(self, owner: str) -> list[str]:
        with self._lock:
            return [r[0] for r in self._db.execute(
                f"SELECT id FROM jobs WHERE owner = ? AND status IN ({', '.join('?' * len(FINISHED))})", (owner, *FINISHED))]

    def finished_before(self, before: float) -> list[str]:
        with self._lock:
            return [r[0] for r in self._db.execute("SELECT id FROM jobs WHERE finished_at < ?", (before,))]

    def expired(self, before: float) -> list[str]:
        with self._lock:
            return [r[0] for r in self._db.execute(
                "SELECT id FROM jobs WHERE files_available = 1 AND finished_at < ?", (before,))]

    def delete(self, job_id: str) -> None:
        with self._lock, self._db:
            self._db.execute("DELETE FROM jobs WHERE id = ?", (job_id,))

    def interrupt_unfinished(self, now: float) -> None:
        with self._lock, self._db:
            self._db.execute(
                "UPDATE jobs SET status = 'failed', error_code = 'interrupted', finished_at = ?, "
                "error_message = 'DROP was closed before this finished. Retry to start again.' "
                f"WHERE status NOT IN ({', '.join('?' * len(FINISHED))})", [now, *FINISHED])
