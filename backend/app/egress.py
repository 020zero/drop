"""SSRF boundary: a loopback-only forward proxy that all media traffic goes through.

Worker processes are configured to use this proxy and nothing else. For every
connection it resolves the hostname itself, refuses non-public addresses, and
connects to the exact address it checked. Redirects, playlist segments and DNS
rebinding therefore get the same check as the URL the user typed.
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import logging
import secrets
import threading
from urllib.parse import urlsplit

from . import security

log = logging.getLogger("drop.egress")
_CONNECT_TIMEOUT = 12
_HEADER_TIMEOUT = 20
_IDLE_TIMEOUT = 90
_HOP_HEADERS = ("proxy-", "connection:", "keep-alive:")


class EgressProxy:
    def __init__(self) -> None:
        self._token = secrets.token_urlsafe(24)
        self._expected = "Basic " + base64.b64encode(f"drop:{self._token}".encode()).decode()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._ready = threading.Event()
        self._error: BaseException | None = None
        self.port = 0

    @property
    def url(self) -> str:
        return f"http://drop:{self._token}@127.0.0.1:{self.port}"

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="egress", daemon=True)
        self._thread.start()
        if not self._ready.wait(10) or self._error:
            raise RuntimeError("The egress proxy could not start") from self._error

    def stop(self) -> None:
        if self._loop and self._loop.is_running():
            self._loop.call_soon_threadsafe(self._loop.stop)
        if self._thread:
            self._thread.join(5)

    def _run(self) -> None:
        loop = self._loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        loop.set_exception_handler(lambda _loop, ctx: log.debug("egress: %s", ctx.get("message")))
        try:
            server = loop.run_until_complete(
                asyncio.start_server(self._handle, "127.0.0.1", 0, limit=64 * 1024)
            )
            self.port = server.sockets[0].getsockname()[1]
        except BaseException as exc:  # reported to start()
            self._error = exc
            self._ready.set()
            return
        self._ready.set()
        try:
            loop.run_forever()
        finally:
            server.close()
            for task in asyncio.all_tasks(loop):
                task.cancel()
            loop.run_until_complete(asyncio.sleep(0))
            loop.close()

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            await self._serve(reader, writer)
        except (OSError, EOFError, asyncio.TimeoutError, asyncio.LimitOverrunError, ValueError):
            pass
        finally:
            writer.close()

    async def _serve(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), _HEADER_TIMEOUT)
        lines = head.decode("latin-1").split("\r\n")
        method, target, version = lines[0].split(" ", 2)
        headers = [line for line in lines[1:] if line]

        auth = next((h.split(":", 1)[1].strip() for h in headers
                     if h.lower().startswith("proxy-authorization:")), "")
        if not hmac.compare_digest(auth.encode("latin-1"), self._expected.encode()):
            await self._refuse(writer, 407, "Proxy-Auth-Required", 'Proxy-Authenticate: Basic realm="drop"\r\n')
            return

        if method == "CONNECT":
            host, _, port_text = target.rpartition(":")
            host, port = host.strip("[]"), int(port_text)
        else:
            parts = urlsplit(target)
            if parts.scheme != "http" or not parts.hostname:
                await self._refuse(writer, 400, "Bad-Request")
                return
            host, port = parts.hostname, parts.port or 80

        try:
            if port not in security.ALLOWED_PORTS:
                raise security.BlockedAddress(host)
            addresses = await asyncio.get_running_loop().run_in_executor(
                None, security.resolve_public, host, port
            )
        except security.BlockedAddress:
            log.warning("blocked connection to %s:%s", host, port)
            await self._refuse(writer, 403, "Blocked-By-DROP")
            return
        except security.ResolutionFailed:
            await self._refuse(writer, 502, "DNS-Failure")
            return

        upstream = await self._dial(addresses, port)
        if upstream is None:
            await self._refuse(writer, 504, "Connect-Failure")
            return
        up_reader, up_writer = upstream

        try:
            if method == "CONNECT":
                writer.write(b"HTTP/1.1 200 Connection-Established\r\n\r\n")
            else:
                path = parts.path or "/"
                if parts.query:
                    path += f"?{parts.query}"
                kept = [h for h in headers if not h.lower().startswith(_HOP_HEADERS)]
                # One request per connection, so a reused socket cannot reach another host.
                kept.append("Connection: close")
                up_writer.write(("\r\n".join([f"{method} {path} {version}", *kept]) + "\r\n\r\n").encode("latin-1"))
            await asyncio.gather(self._pipe(reader, up_writer), self._pipe(up_reader, writer))
        finally:
            up_writer.close()

    @staticmethod
    async def _dial(addresses: list[str], port: int):
        for address in addresses[:4]:
            try:
                return await asyncio.wait_for(asyncio.open_connection(address, port), _CONNECT_TIMEOUT)
            except (OSError, asyncio.TimeoutError):
                continue
        return None

    @staticmethod
    async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            while data := await asyncio.wait_for(reader.read(64 * 1024), _IDLE_TIMEOUT):
                writer.write(data)
                await writer.drain()
            if writer.can_write_eof():
                writer.write_eof()
        except (OSError, asyncio.TimeoutError):
            writer.close()

    @staticmethod
    async def _refuse(writer: asyncio.StreamWriter, status: int, reason: str, extra: str = "") -> None:
        writer.write(
            f"HTTP/1.1 {status} {reason}\r\n{extra}Content-Length: 0\r\nConnection: close\r\n\r\n".encode()
        )
        await writer.drain()
