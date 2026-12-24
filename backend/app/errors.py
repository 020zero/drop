"""One error type for everything a user can see, plus translation of tool output into it."""

from __future__ import annotations

import re


class DropError(Exception):
    """An expected failure, with a message written for the person using the app."""

    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


# First match wins, so specific patterns come before general ones.
_RULES: list[tuple[str, str, str]] = [
    (r"Blocked-By-DROP", "blocked_address",
     "This link leads to a private or restricted network address, so DROP refused to connect."),
    (r"DNS-Failure|getaddrinfo failed|Name or service not known|Failed to resolve", "dns",
     "That site could not be found. Check the address and your internet connection."),
    (r"\bDRM\b", "drm",
     "This media is protected by DRM. DROP does not bypass copy protection."),
    (r"confirm you.{0,3}re not a bot|captcha|unusual traffic|Cloudflare anti-bot", "bot_check",
     "The site is asking visitors to prove they are not a bot. DROP does not bypass this check. Try again later."),
    (r"impersonat", "bot_check",
     "This site only accepts requests from real browsers. DROP does not disguise itself as one, so this site is not supported."),
    (r"confirm your age|age.?restricted|inappropriate for some users", "age_restricted",
     "This media is age-restricted and needs a signed-in account, which DROP does not support."),
    (r"private video|video is private|is private\b", "private",
     "This media is private. DROP can only access media that is publicly available."),
    (r"members.only|join this channel|premium|subscriber|purchase|requires payment|paid", "paywalled",
     "This media is limited to members or paying customers, so DROP cannot access it."),
    (r"accessible in your browser without being logged.in|exceeded the rate-limit for accessing posts anonymously", "login_required",
     "The site showed nothing to a visitor without an account. The post may not be public, or the site turns such visitors away for a while. If the link opens in a private browser window, try again later."),
    (r"log.?in|sign.?in|logged.in|authenticat|cookies|account credentials|HTTP Error 401|registered users", "login_required",
     "The site requires an account to view this. DROP only works with media that is public without signing in."),
    (r"not available (from your|in your) (location|country|region)|geo.?restrict|your country", "geo_blocked",
     "The publisher does not make this media available in your region."),
    (r"HTTP Error 429|Too Many Requests|rate.?limit", "rate_limited_upstream",
     "The site is limiting requests from your connection. Wait a few minutes, then retry."),
    (r"live event will begin|Premieres in|not yet started|is upcoming", "not_started",
     "This has not been released yet. Try again after it airs."),
    (r"Unsupported URL|No video formats found|no media found|Unable to extract|There.s no video|No video could be found", "unsupported",
     "No downloadable media was found at this link. The site may not be supported, or the page may have no public media."),
    (r"HTTP Error 404|HTTP Error 410|Not Found|has been removed|no longer available|does not exist|been terminated|deleted", "not_found",
     "This media no longer exists or the link is wrong."),
    (r"Video unavailable|not available|unavailable", "unavailable",
     "The site reports that this media is unavailable."),
    (r"HTTP Error 403|Forbidden", "forbidden",
     "The site refused the request. It may restrict downloads or require an account."),
    (r"HTTP Error 5\d\d", "upstream_error",
     "The site is having problems right now. Try again later."),
    (r"CERTIFICATE_VERIFY_FAILED|certificate verify failed", "tls",
     "The site's security certificate is not valid, so DROP refused to connect."),
    (r"timed? ?out|Connect-Failure|Connection (refused|reset|aborted)|RemoteDisconnected|IncompleteRead|Unable to connect|ConnectionReset", "network",
     "The connection to the site failed or timed out. Check your connection, then retry."),
    (r"No space left|ENOSPC|not enough space", "disk_full",
     "The disk is full. Free up some space, then retry."),
]


def explain(raw: str) -> tuple[str, str]:
    """Turn raw yt-dlp output into an (error code, user message) pair."""
    for pattern, code, message in _RULES:
        if re.search(pattern, raw, re.IGNORECASE):
            return code, message
    return "failed", "The site returned something DROP could not process. It may not be supported, or yt-dlp may need an update."
