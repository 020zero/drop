"""Filenames."""

from __future__ import annotations

import re
import unicodedata


def safe_name(title: str, suffix: str = "") -> str:
    """A filename that is valid on Windows, macOS and Linux."""
    text = unicodedata.normalize("NFC", title)
    text = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]', " ", text)
    text = re.sub(r"\s+", " ", text).strip(" .")[:120].strip(" .")
    if not text or re.fullmatch(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\..*)?", text):
        text = f"drop {text}".strip()
    return f"{text}{suffix}"
