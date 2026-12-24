"""Entry point: python backend/run.py"""

import os
import socket
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import uvicorn  # noqa: E402

from app.main import create_app  # noqa: E402


def listeners(host: str, port: int) -> list[socket.socket]:
    """On this computer only, answer at both of its own addresses.

    Windows looks up localhost as ::1 first. With nothing there, every new connection waits 0.2 seconds before it tries 127.0.0.1.
    """
    wanted = [(socket.AF_INET6 if ":" in host else socket.AF_INET, host)]
    if host == "127.0.0.1":
        wanted.append((socket.AF_INET6, "::1"))
    ready = []
    for family, address in wanted:
        listener = None
        try:
            listener = socket.socket(family, socket.SOCK_STREAM)
            if os.name != "nt":  # on Windows this would let two servers share one port
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind((address, port))
            ready.append(listener)
        except OSError:
            if listener:
                listener.close()
            if not ready:
                raise
    return ready


def end_with_parent() -> None:
    """The Android app holds our input open. When Android stops the app, nobody else would stop this server."""
    while sys.stdin.buffer.read(1):
        pass
    os._exit(0)


if __name__ == "__main__":
    if os.environ.get("DROP_ACCESS_KEY"):
        threading.Thread(target=end_with_parent, daemon=True).start()
    config = uvicorn.Config(
        create_app(), log_level="info", access_log=False, server_header=False,
        proxy_headers=False,  # DROP_BEHIND_PROXY decides whether forwarded addresses are believed
        # Open event streams would otherwise hold shutdown forever.
        timeout_graceful_shutdown=3,
    )
    uvicorn.Server(config).run(sockets=listeners(os.environ.get("DROP_BIND", "127.0.0.1"), int(os.environ.get("DROP_PORT", "8000"))))
