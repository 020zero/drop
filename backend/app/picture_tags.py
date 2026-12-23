"""Camera details (EXIF) in pictures: read, carry over, or remove without touching a single pixel."""

from __future__ import annotations

import struct
import zlib

_PNG = b"\x89PNG\r\n\x1a\n"
# What may identify a person or place. Colour profiles and sizes stay, because the picture needs them.
_PNG_PRIVATE = {b"eXIf", b"tEXt", b"iTXt", b"zTXt", b"tIME"}


def _orientation(exif: bytes) -> int:
    where = _orientation_offset(exif)
    return struct.unpack_from(("<" if exif[:2] == b"II" else ">") + "H", exif, where)[0] if where else 1


def _orientation_offset(exif: bytes) -> int | None:
    order = {b"II": "<", b"MM": ">"}.get(exif[:2])
    if not order or len(exif) < 14:
        return None
    start = struct.unpack_from(order + "I", exif, 4)[0]
    if start + 2 > len(exif):
        return None
    for i in range(struct.unpack_from(order + "H", exif, start)[0]):
        entry = start + 2 + i * 12
        if entry + 12 > len(exif):
            return None
        if struct.unpack_from(order + "H", exif, entry)[0] == 0x0112:
            return entry + 8
    return None


def _upright(exif: bytes) -> bytes:
    """The same details for a picture whose pixels have already been turned the right way up."""
    where = _orientation_offset(exif)
    if not where:
        return exif
    return exif[:where] + struct.pack(("<" if exif[:2] == b"II" else ">") + "H", 1) + exif[where + 2:]


def _only_orientation(value: int) -> bytes:
    return b"MM\x00\x2a" + struct.pack(">IHHHIHHI", 8, 1, 0x0112, 3, 1, value, 0, 0)


def _jpeg_parts(data: bytes) -> tuple[list[tuple[int, bytes]], bytes]:
    """(marker, whole segment) for the header, then everything from the picture data on."""
    parts, at = [], 2
    while at + 4 <= len(data) and data[at] == 0xFF:
        marker = data[at + 1]
        if marker == 0xFF:
            at += 1
            continue
        if marker == 0xDA:
            break
        size = 2 + struct.unpack_from(">H", data, at + 2)[0]
        parts.append((marker, data[at:at + size]))
        at += size
    return parts, data[at:]


def _png_parts(data: bytes) -> list[tuple[bytes, bytes]]:
    parts, at = [], 8
    while at + 12 <= len(data):
        size = struct.unpack_from(">I", data, at)[0]
        parts.append((data[at + 4:at + 8], data[at + 8:at + 8 + size]))
        at += 12 + size
    return parts


def _png(parts: list[tuple[bytes, bytes]]) -> bytes:
    return _PNG + b"".join(struct.pack(">I", len(body)) + name + body + struct.pack(">I", zlib.crc32(name + body)) for name, body in parts)


def _webp_parts(data: bytes) -> list[tuple[bytes, bytes]]:
    parts, at = [], 12
    while at + 8 <= len(data):
        size = struct.unpack_from("<I", data, at + 4)[0]
        parts.append((data[at:at + 4], data[at + 8:at + 8 + size]))
        at += 8 + size + size % 2
    return parts


def _webp(parts: list[tuple[bytes, bytes]]) -> bytes:
    body = b"".join(name + struct.pack("<I", len(part)) + part + b"\0" * (len(part) % 2) for name, part in parts)
    return b"RIFF" + struct.pack("<I", len(body) + 4) + b"WEBP" + body


def _kind(data: bytes) -> str | None:
    if data[:2] == b"\xff\xd8":
        return "jpg"
    if data[:8] == _PNG:
        return "png"
    return "webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None


def read(data: bytes) -> bytes | None:
    kind = _kind(data)
    if kind == "jpg":
        return next((p[10:] for m, p in _jpeg_parts(data)[0] if m == 0xE1 and p[4:10] == b"Exif\0\0"), None)
    if kind == "png":
        return next((body for name, body in _png_parts(data) if name == b"eXIf"), None)
    if kind == "webp":
        return next((body.removeprefix(b"Exif\0\0") for name, body in _webp_parts(data) if name == b"EXIF"), None)
    return None


def write(data: bytes, exif: bytes, width: int, height: int) -> bytes:
    """Add details to a freshly encoded picture. ffmpeg already turned its pixels upright."""
    exif, kind = _upright(exif), _kind(data)
    if kind == "jpg" and len(exif) < 65000:
        return data[:2] + b"\xff\xe1" + struct.pack(">H", len(exif) + 8) + b"Exif\0\0" + exif + data[2:]
    if kind == "png":
        parts = _png_parts(data)
        return _png([parts[0], (b"eXIf", exif), *parts[1:]])
    if kind == "webp":
        parts = _webp_parts(data)
        if parts[0][0] != b"VP8X":
            alpha = 0x10 if parts[0][0] == b"VP8L" and parts[0][1][4] & 0x10 else 0
            parts.insert(0, (b"VP8X", bytes([alpha, 0, 0, 0]) + (width - 1).to_bytes(3, "little") + (height - 1).to_bytes(3, "little")))
        head = parts[0][1]
        parts[0] = (b"VP8X", bytes([head[0] | 0x08]) + head[1:])
        return _webp([*parts, (b"EXIF", exif)])
    return data


def strip(data: bytes) -> bytes | None:
    """The same picture without its details, or None for a format this cannot do."""
    kind = _kind(data)
    turned = _orientation(read(data) or b"")
    keep = _only_orientation(turned) if turned != 1 else None  # otherwise it would show sideways
    if kind == "jpg":
        parts, rest = _jpeg_parts(data)
        # APP1 is EXIF and XMP, APP13 is IPTC, FE is a comment.
        out = b"".join(p for m, p in parts if m not in (0xE1, 0xED, 0xFE))
        extra = b"\xff\xe1" + struct.pack(">H", len(keep) + 8) + b"Exif\0\0" + keep if keep else b""
        return data[:2] + extra + out + rest
    if kind == "png":
        parts = [p for p in _png_parts(data) if p[0] not in _PNG_PRIVATE]
        return _png([parts[0], *([(b"eXIf", keep)] if keep else []), *parts[1:]])
    if kind == "webp":
        parts = [p for p in _webp_parts(data) if p[0] not in (b"EXIF", b"XMP ")]
        if parts[0][0] == b"VP8X":
            head = parts[0][1]
            parts[0] = (b"VP8X", bytes([head[0] & ~0x0C | (0x08 if keep else 0)]) + head[1:])
            if keep:
                parts.append((b"EXIF", keep))
        return _webp(parts)
    return None
