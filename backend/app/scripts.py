"""YouTube's addresses can only be read with the help of its own script, which yt-dlp hands to a script engine.

A phone's processor needs half a minute for that with QuickJS. So what was prepared once is kept, and the Android app
also offers its web engine, which is many times faster. QuickJS stays the way out when that does not answer.
"""

from __future__ import annotations

import socket
import struct
import time
from pathlib import Path

KEEP = 3 * 24 * 3600  # seconds; YouTube changes the script every few days


def _ask(address: str, code: str) -> str:
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as line:
        line.settimeout(70)
        line.connect("\0" + address)
        data = code.encode()
        line.sendall(struct.pack(">I", len(data)) + data)
        with line.makefile("rb") as answer:
            size = answer.read(4)
            if len(size) < 4:
                raise OSError("The web engine did not answer.")
            return answer.read(struct.unpack(">I", size)[0]).decode()


def _forget(folder: Path) -> None:
    for old in folder.glob("*"):
        try:
            if time.time() - old.stat().st_mtime > KEEP:
                old.unlink()
        except OSError:
            pass


def use(address: str | None, cache: Path) -> None:
    try:
        from yt_dlp.extractor.youtube.jsc._builtin.quickjs import QuickJSJCP
        slow = QuickJSJCP._run_js_runtime
    except (ImportError, AttributeError):
        return  # a newer yt-dlp is built differently, and then does it its own way
    _forget(cache / "challenge-solver")
    QuickJSJCP._ENABLE_PREPROCESSED_PLAYER_CACHE = True
    if not address:
        return

    def run(self, code: str) -> str:
        try:
            return _ask(address, code) or slow(self, code)
        except OSError:
            return slow(self, code)

    QuickJSJCP._run_js_runtime = run
