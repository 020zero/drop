"""Runtime settings. Every value can be overridden with a DROP_* environment variable."""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MB = 1024 * 1024


def load_env_file(path: Path = ROOT / ".env") -> None:
    """Read DROP_* lines from .env. Real environment variables win."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        key, separator, value = line.strip().partition("=")
        if separator and key.strip().startswith("DROP_"):
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


load_env_file()


def _flag(name: str) -> bool:
    return os.environ.get(f"DROP_{name}", "").strip().lower() in ("1", "true", "yes", "on")


# What strangers may use at most, unless a setting says otherwise.
_PUBLIC = {
    "MAX_FILE_MB": 500, "MAX_DURATION_MINUTES": 60, "MAX_MEMORY_MB": 2048, "MIN_FREE_DISK_MB": 5120, "JOB_TIMEOUT_MINUTES": 20,
    "RETENTION_HOURS": 1, "UPLOAD_RETENTION_HOURS": 1, "MAX_PLAYLIST_ITEMS": 20,
    "PROBES_PER_MINUTE": 12, "JOBS_PER_MINUTE": 10, "UPLOADS_PER_MINUTE": 5,
}


def _int(name: str, default: int) -> int:
    raw = os.environ.get(f"DROP_{name}")
    if raw is None or not raw.strip():
        return _PUBLIC.get(name, default) if _flag("PUBLIC") else default
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"DROP_{name} must be a whole number, got {raw!r}") from exc
    if value <= 0:
        raise ValueError(f"DROP_{name} must be greater than zero")
    return value


def _tool(name: str, *local: str) -> str | None:
    """Resolve an executable: explicit override, then .tools, then PATH."""
    override = os.environ.get(f"DROP_{name.upper()}")
    if override:
        return override
    for candidate in local:
        path = ROOT / ".tools" / candidate
        if path.is_file():
            return str(path)
    return shutil.which(name)


def _hosts() -> tuple[str, ...]:
    raw = os.environ.get("DROP_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]")
    return tuple(h.strip().lower() for h in raw.split(",") if h.strip())


@dataclass
class Settings:
    data_dir: Path = field(
        default_factory=lambda: Path(os.environ.get("DROP_DATA_DIR") or ROOT / "data").resolve()
    )
    web_dir: Path = field(
        default_factory=lambda: Path(os.environ.get("DROP_WEB_DIR") or ROOT / "web" / "out").resolve()
    )
    allowed_hosts: tuple[str, ...] = field(default_factory=_hosts)

    # Open to strangers: every browser gets its own queue, files and history, and nothing is kept for long.
    public: bool = field(default_factory=lambda: _flag("PUBLIC"))
    # Set only when a reverse proxy in front of DROP writes X-Forwarded-For. Otherwise visitors could forge it.
    behind_proxy: bool = field(default_factory=lambda: _flag("BEHIND_PROXY"))
    # Public mode: unfinished downloads and simultaneous uploads for one internet address.
    client_jobs: int = field(default_factory=lambda: _int("JOBS_PER_VISITOR", 5))
    client_uploads: int = field(default_factory=lambda: _int("UPLOADS_PER_VISITOR", 2))
    # Set by the Android app. Every app on a phone can reach this server, so each request then has to carry this key as a cookie.
    access_key: str = field(default_factory=lambda: os.environ.get("DROP_ACCESS_KEY", ""), repr=False)
    # Shown in the footer so people can report problems. An email address or a link.
    abuse_contact: str = field(default_factory=lambda: os.environ.get("DROP_ABUSE_CONTACT", "").strip()[:200])

    # Only for `next dev`, where the page and the API have different ports.
    allowed_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(o.strip() for o in os.environ.get("DROP_ALLOWED_ORIGINS", "").split(",") if o.strip())
    )

    max_file_bytes: int = field(default_factory=lambda: _int("MAX_FILE_MB", 2048) * MB)
    max_duration: int = field(default_factory=lambda: _int("MAX_DURATION_MINUTES", 360) * 60)
    max_memory_bytes: int = field(default_factory=lambda: _int("MAX_MEMORY_MB", 4096) * MB)
    min_free_bytes: int = field(default_factory=lambda: _int("MIN_FREE_DISK_MB", 1024) * MB)
    job_timeout: int = field(default_factory=lambda: _int("JOB_TIMEOUT_MINUTES", 180) * 60)
    probe_timeout: int = field(default_factory=lambda: _int("PROBE_TIMEOUT_SECONDS", 75))

    concurrent_jobs: int = field(default_factory=lambda: _int("CONCURRENT_JOBS", 2))
    concurrent_probes: int = field(default_factory=lambda: _int("CONCURRENT_PROBES", 4))
    max_queue: int = field(default_factory=lambda: _int("MAX_QUEUE", 100))
    max_playlist: int = field(default_factory=lambda: _int("MAX_PLAYLIST_ITEMS", 50))

    retention: int = field(default_factory=lambda: _int("RETENTION_HOURS", 24) * 3600)
    upload_retention: int = field(default_factory=lambda: _int("UPLOAD_RETENTION_HOURS", 6) * 3600)
    # Sent to direct image hosts that ask automated clients who runs them. Empty by default.
    contact: str = field(default_factory=lambda: os.environ.get("DROP_CONTACT", "").strip()[:200])
    probe_ttl: int = 30 * 60

    probes_per_minute: int = field(default_factory=lambda: _int("PROBES_PER_MINUTE", 30))
    jobs_per_minute: int = field(default_factory=lambda: _int("JOBS_PER_MINUTE", 60))
    uploads_per_minute: int = field(default_factory=lambda: _int("UPLOADS_PER_MINUTE", 20))

    ffmpeg: str | None = field(default_factory=lambda: _tool("ffmpeg", "ffmpeg/bin/ffmpeg.exe"))
    ffprobe: str | None = field(default_factory=lambda: _tool("ffprobe", "ffmpeg/bin/ffprobe.exe"))
    # yt-dlp needs one of these for YouTube. The Android app comes with QuickJS, because it is small.
    node: str | None = field(default_factory=lambda: _tool("node", "node/node.exe"))
    quickjs: str | None = field(default_factory=lambda: os.environ.get("DROP_QUICKJS") or None)
    # Also the Android app: where its web engine takes scripts. See scripts.py.
    scripts: str | None = field(default_factory=lambda: os.environ.get("DROP_SCRIPTS") or None)
    # And where the app keeps a newer yt-dlp. See updates.py.
    updates: str | None = field(default_factory=lambda: os.environ.get("DROP_UPDATES") or None)

    @property
    def tmp_dir(self) -> Path:
        return self.data_dir / "tmp"

    @property
    def probe_dir(self) -> Path:
        return self.data_dir / "tmp" / "probes"

    @property
    def upload_dir(self) -> Path:
        return self.data_dir / "tmp" / "uploads"

    @property
    def work_dir(self) -> Path:
        return self.data_dir / "tmp" / "work"

    @property
    def files_dir(self) -> Path:
        return self.data_dir / "files"

    @property
    def thumbs_dir(self) -> Path:
        return self.data_dir / "thumbs"

    @property
    def cache_dir(self) -> Path:
        return self.data_dir / "cache"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "drop.sqlite3"

    def ensure_dirs(self) -> None:
        for path in (
            self.probe_dir, self.upload_dir, self.work_dir,
            self.files_dir, self.thumbs_dir, self.cache_dir,
        ):
            path.mkdir(parents=True, exist_ok=True)
