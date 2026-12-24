"""Keeps yt-dlp current in the Android app, where nobody can run update-ytdlp.ps1.

Sites change every few weeks, and only a newer yt-dlp can read them then. Its makers publish it on PyPI. DROP asks there
once a day, through its own proxy. It uses a new version only if the checksum is right and the version starts.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import re
import shutil
import ssl
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from collections.abc import Callable
from importlib.metadata import version
from pathlib import Path

log = logging.getLogger("drop.updates")
SITE = "https://pypi.org"
EVERY = 24 * 3600
LARGEST = 20 * 1024 * 1024
_STARTS = """import sys
from os.path import realpath
sys.path.insert(0, sys.argv[1])
import yt_dlp, yt_dlp_ejs
from yt_dlp.version import __version__
with yt_dlp.YoutubeDL({"quiet": True}) as ready:
    ready.get_info_extractor("Youtube"), ready.get_info_extractor("Instagram")
assert realpath(yt_dlp.__file__).startswith(realpath(sys.argv[1]))
print(__version__)"""


def _number(name: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", name))


def newest(folder: Path) -> Path | None:
    """What was updated, if it is newer than what DROP came with. Workers load it instead."""
    found = max((p for p in folder.glob("[0-9]*") if p.is_dir()), key=lambda p: _number(p.name), default=None)
    return found if found and _number(found.name) > _number(version("yt-dlp")) else None


def _fetch(proxy: str) -> Callable[[str], bytes]:
    import certifi
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}),
                                         urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=certifi.where())))

    def fetch(address: str) -> bytes:
        with opener.open(urllib.request.Request(address, headers={"User-Agent": "DROP"}), timeout=60) as answer:
            data = answer.read(LARGEST + 1)
        if len(data) > LARGEST:
            raise ValueError("larger than expected")
        return data
    return fetch


def update(folder: Path, fetch: Callable[[str], bytes], env: dict[str, str] | None = None) -> str | None:
    """Puts a newer yt-dlp in place and says which. None if there is none."""
    # The feed is a thousandth of the full list. Test versions in it have letters in their names.
    listed = re.findall(r"<title>([\d.]+)</title>", fetch(f"{SITE}/rss/project/yt-dlp/releases.xml").decode())
    wanted, have = max(listed, key=_number, default="0"), newest(folder)
    if _number(wanted) <= _number(have.name if have else version("yt-dlp")):
        return None
    main = json.loads(fetch(f"{SITE}/pypi/yt-dlp/{wanted}/json"))
    # The scripts for YouTube are a package of their own, and each yt-dlp names the one that fits.
    fitting = next(m[1] for line in main["info"]["requires_dist"] if (m := re.match(r"yt-dlp-ejs==([\d.]+)\s*(?:;|$)", line)))
    half = folder / "half"
    shutil.rmtree(half, ignore_errors=True)
    half.mkdir(parents=True)
    try:
        for package in (main, json.loads(fetch(f"{SITE}/pypi/yt-dlp-ejs/{fitting}/json"))):
            wheel = next(file for file in package["urls"] if file["filename"].endswith("-py3-none-any.whl"))
            data = fetch(wheel["url"])
            if hashlib.sha256(data).hexdigest() != wheel["digests"]["sha256"]:
                raise ValueError(f"{wheel['filename']} does not match its checksum")
            with zipfile.ZipFile(io.BytesIO(data)) as packed:
                packed.extractall(half)
        said = subprocess.run([sys.executable, "-I", "-X", "utf8", "-c", _STARTS, str(half)], env=env, capture_output=True, text=True, timeout=180)
        if said.returncode or _number(said.stdout) != _number(wanted):
            raise ValueError(f"it does not start: {said.stderr[-300:]}")
        half.rename(folder / wanted)
    finally:
        shutil.rmtree(half, ignore_errors=True)
    return wanted


def keep_current(folder: Path, proxy: str, env: dict[str, str], told: Callable[[str], None]) -> None:
    """Looks once a day, for as long as DROP runs."""
    stamp, used = folder / "looked", newest(folder)
    # Only now, because a download may still load parts of the version before.
    for old in (*folder.glob("[0-9]*"), folder / "half"):
        if old != used:
            shutil.rmtree(old, ignore_errors=True)

    def run() -> None:
        while True:
            try:
                wait = stamp.stat().st_mtime + EVERY - time.time()
            except OSError:
                wait = 0
            if 0 < wait <= EVERY:
                time.sleep(wait)
            try:
                if done := update(folder, _fetch(proxy), env):
                    log.info("yt-dlp is now %s", done)
                    told(done)
                stamp.touch()
            except ValueError as problem:  # damaged or broken, so there is no use in fetching it again today
                log.warning("yt-dlp was not updated: %s", problem)
                stamp.touch()
            except Exception as problem:  # without internet, for example; the version at hand still works
                log.warning("yt-dlp was not updated: %s", problem)
                time.sleep(EVERY / 8)

    folder.mkdir(parents=True, exist_ok=True)
    threading.Thread(target=run, name="updates", daemon=True).start()
