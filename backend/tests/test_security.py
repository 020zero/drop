import http.client
import ipaddress
import socket
from base64 import b64encode
from urllib.parse import urlsplit

import pytest

from app import security
from app.egress import EgressProxy
from app.errors import DropError, explain
from app.limits import RateLimited, RateLimiter
from tests.conftest import REAL_RULE  # read before any fixture replaces it
from app.worker import _Logger, safe_name, translate


@pytest.mark.parametrize("ip,public", [
    ("8.8.8.8", True), ("2606:4700:4700::1111", True),
    ("127.0.0.1", False), ("10.1.2.3", False), ("172.16.0.1", False), ("192.168.1.1", False),
    ("169.254.169.254", False), ("100.64.0.1", False), ("0.0.0.0", False), ("224.0.0.1", False),
    ("255.255.255.255", False), ("::1", False), ("::", False), ("fe80::1", False), ("fd00::1", False),
    ("::ffff:127.0.0.1", False), ("::ffff:10.0.0.1", False), ("64:ff9b::7f00:1", False),
    ("64:ff9b::808:808", True), ("2002:7f00:1::", False), ("2001:0:4136:e378:8000:63bf:3fff:fdd2", False),
])
def test_public_ip_rule(ip, public):
    assert security.is_public_ip(ipaddress.ip_address(ip)) is public


@pytest.mark.parametrize("url,code", [
    ("", "invalid_url"), ("not a url", "invalid_url"), ("file:///etc/passwd", "invalid_url"),
    ("ftp://example.com/a", "invalid_url"), ("javascript:alert(1)", "invalid_url"), ("data:text/html,x", "invalid_url"),
    ("https://user:pass@example.com/", "invalid_url"), ("https://example.com\\@127.0.0.1/", "invalid_url"),
    ("https://example.com/\r\nHost: x", "invalid_url"), ("https://" + "a" * 3000, "invalid_url"),
    ("http://2130706433/", "invalid_url"), ("http://0x7f.0.0.1/", "invalid_url"), ("http://0177.0.0.1/", "invalid_url"),
    ("http://127.0.0.1/", "blocked_address"), ("http://[::1]/", "blocked_address"), ("http://[::ffff:127.0.0.1]/", "blocked_address"),
    ("http://169.254.169.254/latest/meta-data", "blocked_address"), ("http://localhost:3000", "blocked_address"),
    ("http://localhost./", "blocked_address"), ("http://printer.local/", "blocked_address"),
    ("https://example.com:22/", "blocked_port"), ("https://www.netflix.com/watch/1", "drm"), ("https://open.spotify.com/track/1", "drm"),
])
def test_rejects(url, code):
    with pytest.raises(DropError) as error:
        security.validate_url(url, resolve=False)
    assert error.value.code == code


@pytest.mark.parametrize("url,expected", [
    ("example.com/a", "https://example.com/a"), ("  https://EXAMPLE.com  ", "https://example.com/"),
    ("https://example.com/watch?v=a_b-c&t=1#x", "https://example.com/watch?v=a_b-c&t=1#x"),
    ("https://bücher.example/ü", "https://xn--bcher-kva.example/%C3%BC"), ("https://notnetflix.com/", "https://notnetflix.com/"),
])
def test_normalises(url, expected):
    assert security.validate_url(url, resolve=False) == expected


def test_hostname_that_resolves_to_private(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: [(2, 1, 6, "", ("93.184.215.14", 443)), (2, 1, 6, "", ("10.0.0.5", 443))])
    with pytest.raises(DropError) as error:
        security.validate_url("https://rebind.example.com/")
    assert error.value.code == "blocked_address"


@pytest.fixture
def proxy():
    p = EgressProxy()
    p.start()
    yield p
    p.stop()


@pytest.fixture(autouse=True)
def real_rules(monkeypatch):
    """Other files treat the test website's private address as public. Here the real rule always applies."""
    monkeypatch.setattr(security, "is_public_ip", REAL_RULE)


def _auth(proxy):
    parts = urlsplit(proxy.url)
    return {"Proxy-Authorization": "Basic " + b64encode(f"{parts.username}:{parts.password}".encode()).decode()}


@pytest.mark.parametrize("target", ["http://127.0.0.1/", "http://169.254.169.254/", "http://[::1]/", "http://2130706433/", "http://8.8.8.8:22/"])
def test_proxy_blocks_plain_http(proxy, target):
    connection = http.client.HTTPConnection("127.0.0.1", proxy.port, timeout=10)
    connection.request("GET", target, headers=_auth(proxy))
    response = connection.getresponse()
    # Some systems do not resolve integer addresses at all, which is an equally good refusal.
    allowed = {(403, "Blocked-By-DROP")} | ({(502, "DNS-Failure")} if "2130706433" in target else set())
    assert (response.status, response.reason) in allowed


def test_proxy_blocks_connect_and_rebinding(proxy, monkeypatch):
    for host in ("127.0.0.1", "rebind.example.com"):
        if host.startswith("rebind"):
            real = socket.getaddrinfo
            monkeypatch.setattr(socket, "getaddrinfo", lambda h, *a, **k: [(2, 1, 6, "", ("192.168.0.1", 443))] if h == host else real(h, *a, **k))
        connection = http.client.HTTPConnection("127.0.0.1", proxy.port, timeout=10)
        connection.set_tunnel(host, 443, headers=_auth(proxy))
        with pytest.raises(OSError, match="403 Blocked-By-DROP"):
            connection.connect()


def test_proxy_needs_its_token(proxy):
    connection = http.client.HTTPConnection("127.0.0.1", proxy.port, timeout=10)
    connection.request("GET", "http://example.com/")
    assert connection.getresponse().status == 407


def test_rate_limiter():
    limiter = RateLimiter(window=60)
    for _ in range(3):
        limiter.hit("a", "x", 3)
    limiter.hit("b", "x", 3)
    limiter.hit("a", "y", 3)
    with pytest.raises(RateLimited) as error:
        limiter.hit("a", "x", 3)
    assert 1 <= error.value.retry_after <= 60


@pytest.mark.parametrize("title,expected", [
    ('a/b\\c:d*e?"f"<g>|h', "a b c d e f g h"), ("../../etc/passwd", "etc passwd"), ("CON", "drop CON"), ("  ...  ", "drop"),
    ("evil\u202egpj.exe", "evil gpj.exe"), ("日本語 タイトル", "日本語 タイトル"),
])
def test_safe_names(title, expected):
    assert safe_name(title) == expected


@pytest.mark.parametrize("raw,code", [
    ("ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies", "bot_check"),
    ("ERROR: Sign in to confirm your age. This video may be inappropriate for some users.", "age_restricted"),
    ("ERROR: Private video. Sign in if you've been granted access", "private"),
    ("ERROR: This video is DRM protected", "drm"), ("ERROR: Unsupported URL: https://x", "unsupported"),
    ("HTTP Error 404: Not Found", "not_found"), ("HTTP Error 429: Too Many Requests", "rate_limited_upstream"),
    ("The uploader has not made this video available in your country", "geo_blocked"),
    ("Tunnel connection failed: 403 Blocked-By-DROP", "blocked_address"), ("something odd", "failed"),
])
def test_error_messages(raw, code):
    assert explain(raw)[0] == code


def test_an_empty_answer_is_not_blamed_on_the_post():
    """Instagram and Facebook answer like this for posts that are not public, and at times to everyone without an account."""
    raw = "ERROR: [Instagram] x: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in. If it is not, then use --cookies-from-browser or --cookies for the authentication."
    code, message = explain(raw)
    assert code == "login_required" and "try again later" in message
    assert "try again later" not in explain("ERROR: You need to log in to access this content")[1]


def test_a_refusal_by_youtube_keeps_its_reason():
    nothing = Exception("ERROR: [youtube] x: Failed to extract any player response; please report this issue on https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U")
    assert translate(nothing)[0] == "failed"
    _Logger().warning("[youtube] x: Unable to download API page: HTTP Error 403: Forbidden (caused by <HTTPError 403: Forbidden>)")
    assert translate(nothing)[0] == "forbidden"
