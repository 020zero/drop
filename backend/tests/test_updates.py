"""A newer yt-dlp for the Android app: only with the right checksum, only if it starts, and then every download uses it."""

import hashlib
import io
import json
import re
import zipfile
from pathlib import Path

import pytest

from app import updates
from app.config import Settings
from app.runner import worker_environment


def wheel(name, version, code):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as packed:
        packed.writestr(f"{name}/__init__.py", code)
        packed.writestr(f"{name}/version.py", f"__version__ = {version!r}")
    return data.getvalue()


NEW = "from contextlib import nullcontext\nfrom types import SimpleNamespace\nYoutubeDL = lambda _: nullcontext(SimpleNamespace(get_info_extractor=print and (lambda name: name)))"


def shop(version, code=NEW, wrong=False):
    """What PyPI answers."""
    parts = {"yt-dlp": (version, wheel("yt_dlp", version, code)), "yt-dlp-ejs": ("9.9.9", wheel("yt_dlp_ejs", "9.9.9", ""))}
    asked = []

    def fetch(address):
        asked.append(address)
        if address.endswith("releases.xml"):
            return f"<title>PyPI recent updates</title><title>{version}.232701.dev0</title><title>{version}</title><title>2020.1.1</title>".encode()
        if packed := re.search(r"files/(.+)$", address):
            return parts[packed[1]][1]
        name, number = re.search(r"/pypi/([\w-]+)/([\d.]+)/json$", address).groups()
        assert number == parts[name][0]
        digest = hashlib.sha256(b"something else" if wrong else parts[name][1]).hexdigest()
        return json.dumps({"info": {"version": number, "requires_dist": ["brotli; extra == 'default'", "yt-dlp-ejs==9.9.9; extra == \"default\""]},
                           "urls": [{"filename": f"{name}.tar.gz", "url": "nowhere"}, {"filename": f"{name}-py3-none-any.whl", "url": f"files/{name}", "digests": {"sha256": digest}}]}).encode()
    fetch.asked = asked
    return fetch


def test_a_newer_version_is_used_by_the_next_download(tmp_path):
    folder = tmp_path / "updates"
    settings = Settings(data_dir=tmp_path / "data", updates=str(folder))
    assert "DROP_YTDLP" not in worker_environment(settings, tmp_path, "")
    assert updates.update(folder, shop("2999.1.2")) == "2999.1.2"
    assert worker_environment(settings, tmp_path, "")["DROP_YTDLP"] == str(folder / "2999.1.2")
    assert (folder / "2999.1.2" / "yt_dlp_ejs" / "__init__.py").is_file()
    again = shop("2999.1.2")
    assert updates.update(folder, again) is None and len(again.asked) == 1


def test_the_folder_may_be_relative(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    assert updates.update(Path("updates"), shop("2999.1.2")) == "2999.1.2"


def test_an_old_version_is_left_alone(tmp_path):
    assert updates.update(tmp_path, shop("2021.1.1")) is None
    (tmp_path / "2021.1.1").mkdir()
    assert updates.newest(tmp_path) is None


@pytest.mark.parametrize("how", [{"wrong": True}, {"code": "raise SystemExit(1)"}, {"code": "import something_that_is_missing"}])
def test_what_is_damaged_or_does_not_start_is_not_used(tmp_path, how):
    with pytest.raises(ValueError, match="checksum|start"):
        updates.update(tmp_path, shop("2999.1.2", **how))
    assert not list(tmp_path.iterdir())
