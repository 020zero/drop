"""Starts worker processes with a scrubbed environment and hard resource limits.

Windows: each worker lives in a Job Object that caps memory and kills the whole
process tree when closed, even if the server crashes. POSIX: a new session plus
rlimits. The spec is sent only after the limits are in place.
"""

from __future__ import annotations

import json
import logging
import os
import signal
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Callable

from . import updates
from .config import Settings
from .errors import DropError

log = logging.getLogger("drop.worker")
WORKER = Path(__file__).with_name("worker.py")
WINDOWS = sys.platform == "win32"
ANDROID = sys.platform == "android"

if WINDOWS:
    import ctypes
    from ctypes import wintypes

    class _BasicLimits(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD),
        ]

    class _ExtendedLimits(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", _BasicLimits), ("IoInfo", ctypes.c_uint64 * 6),
            ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _kernel32.CreateJobObjectW.restype = wintypes.HANDLE
    _kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    _kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _kernel32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

    _KILL_ON_CLOSE, _JOB_MEMORY, _ACTIVE_PROCESS = 0x2000, 0x200, 0x8


class _Sandbox:
    """Kill switch and limits for one worker's process tree."""

    def __init__(self, process: subprocess.Popen, max_memory: int):
        self.process = process
        self.handle = None
        if not WINDOWS:
            return
        handle = _kernel32.CreateJobObjectW(None, None)
        limits = _ExtendedLimits()
        limits.BasicLimitInformation.LimitFlags = _KILL_ON_CLOSE | _JOB_MEMORY | _ACTIVE_PROCESS
        limits.BasicLimitInformation.ActiveProcessLimit = 24
        limits.JobMemoryLimit = max_memory
        ok = handle and _kernel32.SetInformationJobObject(handle, 9, ctypes.byref(limits), ctypes.sizeof(limits)) \
            and _kernel32.AssignProcessToJobObject(handle, int(process._handle))  # type: ignore[attr-defined]
        if not ok:
            error = ctypes.get_last_error()
            if handle:
                _kernel32.CloseHandle(handle)
            process.kill()
            raise RuntimeError(f"Could not isolate the worker process (Windows error {error})")
        self.handle = handle

    def kill(self) -> None:
        if WINDOWS:
            if self.handle:
                _kernel32.TerminateJobObject(self.handle, 1)
        else:
            try:
                os.killpg(self.process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    def close(self) -> None:
        if WINDOWS and self.handle:
            _kernel32.CloseHandle(self.handle)
            self.handle = None
        elif not WINDOWS:
            self.kill()


def _posix_limits(max_file: int):
    def apply() -> None:
        import resource

        # Node reserves far more address space than it uses, so memory is capped by the container.
        resource.setrlimit(resource.RLIMIT_FSIZE, (max_file, max_file))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        os.nice(10)

    return apply


def worker_environment(settings: Settings, work: Path, proxy: str) -> dict[str, str]:
    keep = ("SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "PATHEXT", "NUMBER_OF_PROCESSORS",
            "PROCESSOR_ARCHITECTURE", "LANG", "LC_ALL",
            "ANDROID_ROOT", "ANDROID_DATA", "ANDROID_ART_ROOT", "ANDROID_I18N_ROOT", "ANDROID_TZDATA_ROOT", "LD_LIBRARY_PATH", "DROP_PYTHON_HOME")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    system = [os.path.join(env["SYSTEMROOT"], "System32")] if WINDOWS and "SYSTEMROOT" in env else ["/system/bin"] if ANDROID else ["/usr/bin", "/bin"]
    tools = [str(Path(t).parent) for t in (settings.ffmpeg, settings.node) if t]
    env["PATH"] = os.pathsep.join(dict.fromkeys([*tools, *system]))
    for name in ("TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME"):
        env[name] = str(work)
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        env[name] = proxy
    env["YTDLP_NO_PLUGINS"] = "1"
    if settings.updates and (newer := updates.newest(Path(settings.updates))):
        env["DROP_YTDLP"] = str(newer)
    return env


def _tree_size(path: Path) -> int:
    total = 0
    for root, _, names in os.walk(path):
        for name in names:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total


def run_worker(settings: Settings, spec: dict[str, Any], on_event: Callable[[dict], None], *,
               timeout: int, cancelled: threading.Event | None = None) -> None:
    """Run one task to completion. Raises DropError when the task fails, times out or is cancelled."""
    if not settings.ffmpeg or not settings.ffprobe:
        raise DropError("setup", "FFmpeg was not found. Run setup.ps1, then restart DROP.", 503)
    work = Path(spec["work_dir"])
    spec = {
        **spec, "ffmpeg": settings.ffmpeg, "ffprobe": settings.ffprobe, "node": settings.node, "quickjs": settings.quickjs, "scripts": settings.scripts,
        "cache_dir": str(settings.cache_dir), "max_file_bytes": settings.max_file_bytes,
        "max_duration": settings.max_duration, "max_playlist": settings.max_playlist, "contact": settings.contact,
    }
    flags: dict[str, Any] = {}
    if WINDOWS:
        flags["creationflags"] = subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS
    else:
        flags["start_new_session"] = True
        flags["preexec_fn"] = _posix_limits(settings.max_file_bytes + 64 * 1024 * 1024)

    process = subprocess.Popen(
        [sys.executable, "-I", "-X", "utf8", str(WORKER)], cwd=work,
        env=worker_environment(settings, work, spec["proxy"]),
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding="utf-8", errors="replace", **flags,
    )
    sandbox = _Sandbox(process, settings.max_memory_bytes)
    reason: list[DropError] = []
    stderr: deque[str] = deque(maxlen=20)
    finished = threading.Event()
    # Room for separate tracks, FFmpeg output and subtitles, but not for runaway growth.
    disk_budget = settings.max_file_bytes * 3 + 256 * 1024 * 1024

    def watch() -> None:
        deadline, tick = time.monotonic() + timeout, 0
        while not finished.wait(0.25):
            tick += 1
            if cancelled and cancelled.is_set():
                reason.append(DropError("cancelled", "Cancelled."))
            elif time.monotonic() > deadline:
                reason.append(DropError("timeout", "This took too long and was stopped. The site may be slow or unresponsive."))
            elif tick % 8 == 0 and _tree_size(work) > disk_budget:
                reason.append(DropError("too_large", "This job used too much disk space and was stopped."))
            else:
                continue
            sandbox.kill()
            return

    def drain() -> None:
        assert process.stderr
        for line in process.stderr:
            stderr.append(line.rstrip()[:500])

    threads = [threading.Thread(target=watch, daemon=True), threading.Thread(target=drain, daemon=True)]
    for thread in threads:
        thread.start()

    failure: DropError | None = None
    complete = False
    try:
        assert process.stdin and process.stdout
        try:
            process.stdin.write(json.dumps(spec) + "\n")
            process.stdin.close()
        except OSError:
            pass  # the exit code below explains it
        for line in process.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event["event"] == "error":
                failure = DropError(event["code"], event["message"], 422)
            else:
                complete = complete or event["event"] in ("result", "done")
                on_event(event)
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        sandbox.kill()
    finally:
        finished.set()
        sandbox.close()
        for thread in threads:
            thread.join(3)
        for pipe in (process.stdout, process.stderr):
            if pipe:
                pipe.close()

    if reason:
        raise reason[0]
    if failure:
        log.info("task failed (%s): %s", failure.code, " / ".join(list(stderr)[-3:]))
        raise failure
    if not complete:
        log.error("worker exited with %s: %s", process.returncode, " / ".join(stderr))
        raise DropError("crashed", "The media process stopped unexpectedly. It may have run out of memory.", 500)
