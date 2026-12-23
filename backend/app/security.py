"""URL validation and the public-address rule used for every outbound connection.

validate_url() gives early, readable feedback. It is not the security boundary:
a public hostname can redirect or re-resolve to a private address later. The
boundary is egress.py, which applies resolve_public() to each connection.
"""

from __future__ import annotations

import ipaddress
import re
import socket
from urllib.parse import quote, urlsplit, urlunsplit

from .errors import DropError
from .platforms import blocked_service, restricted

ALLOWED_PORTS = frozenset({80, 443, 8080, 8443})
MAX_URL_LENGTH = 2048
_LOCAL_SUFFIXES = (
    ".localhost", ".local", ".internal", ".intranet", ".lan", ".home", ".corp", ".home.arpa",
)
_NAT64 = ipaddress.ip_network("64:ff9b::/96")
_LABEL = re.compile(r"^(?!-)[a-z0-9_-]{1,63}(?<!-)$")

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address


class BlockedAddress(Exception):
    """The destination is not on the public internet."""


class ResolutionFailed(Exception):
    """The hostname does not resolve."""


def is_public_ip(ip: IPAddress) -> bool:
    if isinstance(ip, ipaddress.IPv6Address):
        # IPv6 can carry an IPv4 destination inside it. Judge the real one.
        inner = ip.ipv4_mapped or ip.sixtofour
        if inner is None and ip in _NAT64:
            inner = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if inner is not None:
            return is_public_ip(inner)
        if ip.teredo is not None or ip.is_site_local:
            return False
    return ip.is_global and not (
        ip.is_multicast or ip.is_reserved or ip.is_unspecified or ip.is_loopback or ip.is_link_local
    )


def resolve_public(host: str, port: int) -> list[str]:
    """Resolve host and return its addresses, refusing if any of them is not public."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError) as exc:
        raise ResolutionFailed(host) from exc
    addresses: list[str] = []
    for info in infos:
        address = str(info[4][0]).split("%", 1)[0]
        if not is_public_ip(ipaddress.ip_address(address)):
            raise BlockedAddress(host)
        if address not in addresses:
            addresses.append(address)
    if not addresses:
        raise ResolutionFailed(host)
    return addresses


def _invalid(message: str) -> DropError:
    return DropError("invalid_url", message)


def validate_url(raw: str, *, resolve: bool = True) -> str:
    """Return a normalised http(s) URL or raise DropError with a readable reason."""
    url = raw.strip()
    if not url:
        raise _invalid("Paste a link to get started.")
    if len(url) > MAX_URL_LENGTH:
        raise _invalid(f"That link is too long. The limit is {MAX_URL_LENGTH} characters.")
    if re.search(r"[\x00-\x20\x7f\\]", url):
        raise _invalid("That link contains spaces or characters that are not allowed.")
    if "://" not in url:
        if re.match(r"^[a-z][a-z0-9+.-]*:(?!\d)", url, re.IGNORECASE):
            raise _invalid("Only http and https links are supported.")
        url = f"https://{url}"

    try:
        parts = urlsplit(url)
        port = parts.port
        host = (parts.hostname or "").rstrip(".")
    except ValueError as exc:
        raise _invalid("That does not look like a valid link.") from exc

    if parts.scheme.lower() not in ("http", "https"):
        raise _invalid("Only http and https links are supported.")
    if parts.username is not None or parts.password is not None:
        raise _invalid("Links that contain a username or password are not supported.")
    if not host:
        raise _invalid("That does not look like a valid link.")

    blocked = DropError("blocked_address", "Links to private or local network addresses are not allowed.")
    try:
        literal: IPAddress | None = ipaddress.ip_address(host)
    except ValueError:
        literal = None

    if literal is not None:
        if not is_public_ip(literal):
            raise blocked
        netloc = f"[{host}]" if literal.version == 6 else host
    else:
        if host == "localhost" or host.endswith(_LOCAL_SUFFIXES):
            raise blocked
        try:
            host = host.encode("idna").decode("ascii").lower()
        except UnicodeError as exc:
            raise _invalid("That does not look like a valid link.") from exc
        labels = host.split(".")
        # A numeric last label is an obfuscated IPv4 address such as 0x7f.1.
        if len(labels) < 2 or not all(_LABEL.match(x) for x in labels) or labels[-1][0].isdigit():
            raise _invalid("That does not look like a valid link.")
        netloc = host

    if port is not None and port not in ALLOWED_PORTS:
        raise DropError("blocked_port", f"Links that use port {port} are not allowed.")

    service = blocked_service(host)
    if service:
        raise DropError("drm", f"{service} streams are protected by DRM. DROP does not bypass copy protection.")

    refusal = restricted(host, parts.path)
    if refusal:
        raise DropError(*refusal)

    if resolve:
        try:
            resolve_public(host, port or 443)
        except BlockedAddress as exc:
            raise DropError("blocked_address", f"{host} resolves to a private network address, so DROP refused to connect. "
                            "Your network or internet provider may be blocking this site.") from exc
        except ResolutionFailed as exc:
            raise DropError("dns", f"{host} could not be found. Check the address and your internet connection.") from exc

    if port is not None:
        netloc = f"{netloc}:{port}"
    path = quote(parts.path or "/", safe="/%:@!$&'()*+,;=~-._")
    query = quote(parts.query, safe="/%:@!$&'()*+,;=~-._?")
    fragment = quote(parts.fragment, safe="/%:@!$&'()*+,;=~-._?")
    return urlunsplit((parts.scheme.lower(), netloc, path, query, fragment))
