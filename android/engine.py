"""Puts together what the Android app needs besides its own code: programs, and one ZIP with Python, DROP and the interface.

    python3.14 android/engine.py <arm64-v8a|x86_64> <folder with native programs> <folder with wheels> <python for Android .tar.gz> <built interface> <output folder>

Run it with the same Python version as the one that is packed, because the files are compiled here.
"""

import compileall
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from email import message_from_string
from html import escape
from pathlib import Path
from runpy import run_path

ROOT = Path(__file__).resolve().parents[1]
SHORT = "3.14"
# The makers' own builds from python.org.
SHA256 = {
    "arm64-v8a": "7d4ee7897a964d7045a4f0938d19491583a5e747165d69ad25dfa038189e8ab4",
    "x86_64": "01b813a6500a0408a5294883dec293ccd8aff1c8a906e4701aa097176c4b0cd0",
}
LIBRARIES = (f"libpython{SHORT}.so", "libcrypto_python.so", "libssl_python.so", "libsqlite3_python.so")
# Parts of Python that DROP never uses.
UNUSED = ("test", "idlelib", "tkinter", "turtledemo", "turtle.py", "ensurepip", "venv", "pydoc_data", "__phello__", "site-packages", "_pyrepl", "unittest", "lib2to3")


def compiled(folder: Path) -> None:
    """Replaces every .py by its compiled form. That loads faster, and Android's file system is slow with many files."""
    if not compileall.compile_dir(folder, quiet=1, legacy=True, optimize=0, invalidation_mode=None, workers=0):
        print("some files could not be compiled", file=sys.stderr)
    for source in folder.rglob("*.py"):
        if source.with_suffix(".pyc").is_file():
            source.unlink()
    for cache in list(folder.rglob("__pycache__")):
        shutil.rmtree(cache)


def bundled(standard: Path, packages: Path) -> None:
    """Moves everything that Python can read out of a ZIP into one, in the place where Python looks for it by itself.

    A phone needs many seconds to unpack thousands of small files. The ZIP is not compressed, because Python can only
    read the first modules that way, and the one around it is.
    """
    kept = []
    with zipfile.ZipFile(standard.parent / f"python{SHORT.replace('.', '')}.zip", "w") as bundle:
        for top in sorted([*standard.iterdir(), *packages.iterdir()]):
            if top == packages or top.name == "lib-dynload":
                continue
            files = [top] if top.is_file() else sorted(f for f in top.rglob("*") if f.is_file())
            if top.suffix != ".dist-info" and any(f.suffix not in (".pyc", ".pyi", ".typed", ".md", ".rst", ".txt") for f in files):
                kept.append(top.name)  # with programs or data that are opened as files
                continue
            for file in files:
                if file.suffix != ".pyi":
                    bundle.write(file, file.relative_to(packages if packages in file.parents else standard))
                file.unlink()
            if top.is_dir():
                shutil.rmtree(top)
        print(f"{len(bundle.namelist())} files in one, kept as files: {', '.join(kept)}")


def licenses(native: Path, packages: Path) -> str:
    """The license texts of everything in the app, in the order in which a reader would look for them."""
    text = lambda folder: "\n\n".join(f.read_text(encoding="utf-8", errors="replace").strip() for f in sorted(folder.rglob("*")) if f.is_file())
    parts = []

    sources = dict(re.findall(r"^(?:URL|TEXT)_(\w+)=(\S+)", (ROOT / "android" / "native" / "versions.sh").read_text(encoding="utf-8"), re.M))
    for folder in sorted((native / "licenses").iterdir()):
        parts.append((folder.name, sources[folder.name], text(folder)))

    for info in sorted(packages.glob("*.dist-info")):
        about = message_from_string((info / "METADATA").read_text(encoding="utf-8"))
        found = [f for f in sorted(info.rglob("*")) if f.is_file() and re.match(r"licen[sc]e|copying|notice", f.name, re.I)]
        assert found, f"{info.name} has no license file"
        parts.append((f"{about['Name']} {about['Version']}", f"https://pypi.org/project/{about['Name']}/{about['Version']}/", "\n\n".join(f.read_text(encoding="utf-8", errors="replace").strip() for f in found)))

    for name in run_path(str(ROOT / "scripts" / "build-portable.py"))["IN_THE_PAGE"]:
        folder = ROOT / "web" / "node_modules" / name
        version = json.loads((folder / "package.json").read_text(encoding="utf-8"))["version"]
        found = [f for f in sorted(folder.iterdir()) if f.is_file() and re.match(r"licen[sc]e|copying|notice", f.name, re.I)]
        assert found, f"{name} has no license file"
        parts.append((f"{name} {version}", f"https://www.npmjs.com/package/{name}/v/{version}", "\n\n".join(f.read_text(encoding="utf-8", errors="replace").strip() for f in found)))

    line = "=" * 60
    return f"""DROP is free software under GPL-3.0-or-later.
Its source and the steps that build this app: https://github.com/020zero/drop

FFmpeg, x264 and x265 are built for this app from the sources named below, with the steps in android/native/build.sh.
Python is the official build for Android from python.org, with OpenSSL (Apache-2.0), SQLite and liblzma (both public domain).
The app also contains the standard library of Kotlin, https://github.com/JetBrains/kotlin, under Apache-2.0. The text of that license is below, with "requests".

""" + "\n\n".join(f"{line}\n{name}\n{source}\n{line}\n\n{content}" for name, source, content in [*parts, ("GPL-3.0, the license of DROP", "https://www.gnu.org/licenses/gpl-3.0.html", (ROOT / "LICENSE").read_text(encoding="utf-8").strip())]) + "\n"


def main() -> None:
    abi, native, wheels, python, page, out = sys.argv[1], *map(Path, sys.argv[2:7])
    assert sys.version.startswith(SHORT + "."), f"needs Python {SHORT}"
    if hashlib.sha256(python.read_bytes()).hexdigest() != SHA256[abi]:
        sys.exit("Python does not match its checksum")
    target = out / abi
    shutil.rmtree(target, ignore_errors=True)
    lib, assets = target / "lib" / abi, target / "assets"
    lib.mkdir(parents=True), assets.mkdir(parents=True)
    for file in native.glob("*.so"):
        shutil.copy2(file, lib)

    with tempfile.TemporaryDirectory() as folder:
        stage, source = Path(folder, "stage"), Path(folder, "python")
        with tarfile.open(python) as archive:
            archive.extractall(source, filter="data")
        prefix = source / "prefix" / "lib"
        for name in LIBRARIES:
            shutil.copy2((prefix / name).resolve(), lib / name)

        standard = stage / "lib" / f"python{SHORT}"
        shutil.copytree(prefix / f"python{SHORT}", standard, ignore=lambda at, names: [
            n for n in names if (Path(at) == prefix / f"python{SHORT}" and (n in UNUSED or n.startswith("config-"))) or n == "__pycache__"
            or (Path(at).name == "lib-dynload" and n.startswith(("_test", "_ctypes_test", "xx")))])

        packages = standard / "site-packages"
        tags = [f"--platform=android_{api}_{abi.replace('-', '_')}" for api in range(29, 20, -1)]
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-compile", "--target", str(packages), *tags,
                        "--python-version", SHORT, "--implementation", "cp", "--only-binary=:all:", "--find-links", str(wheels),
                        "-r", str(ROOT / "backend" / "requirements.txt")], check=True)
        shutil.rmtree(packages / "bin", ignore_errors=True)
        texts = licenses(native, packages)
        compiled(standard)
        bundled(standard, packages)

        drop = stage / "drop"
        shutil.copytree(ROOT / "backend" / "app", drop / "backend" / "app", ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copy2(ROOT / "backend" / "run.py", drop / "backend")
        shutil.copy2(ROOT / "LICENSE", drop)
        compileall.compile_dir(drop, quiet=1, invalidation_mode=None)
        shutil.copytree(page, drop / "web")
        (drop / "web" / "licenses.html").write_text(f"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Licenses</title>
<style>body {{ margin: 0; padding: 24px 16px; background: #0c0d0e; color: #a0a4ab; font: 12px/1.6 monospace; white-space: pre-wrap; overflow-wrap: anywhere }}</style>
<body>{escape(texts)}""", encoding="utf-8", newline="")

        files = sorted(f for f in stage.rglob("*") if f.is_file())
        with zipfile.ZipFile(assets / "engine.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
            for file in files:
                bundle.write(file, file.relative_to(stage))
        native_files = [f.relative_to(stage).as_posix() for f in files if f.suffix == ".so"]
        print(f"{abi}: {len(files)} files, {sum(f.stat().st_size for f in files) / 1e6:.0f} MB, packed {(assets / 'engine.zip').stat().st_size / 1e6:.1f} MB, {len(native_files)} of them native")
        print("programs:", ", ".join(f"{f.name} {f.stat().st_size / 1e6:.1f}" for f in sorted(lib.iterdir())))


if __name__ == "__main__":  # the compiler starts helpers that load this file too
    main()
