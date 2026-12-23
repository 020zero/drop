"""Builds dist/DROP-<version>-windows-x64.zip: python scripts/build-portable.py (after setup.ps1, on Windows).

Only files named here go in. FFmpeg and Node.js are not included: setup.ps1 fetches them from their makers
on the first start and checks their checksums, so DROP does not redistribute them.
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
DIST = ROOT / "dist"
PYTHON = "3.14.11"
PYTHON_SHA256 = "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964"
VERSION = json.loads((WEB / "package.json").read_text("utf-8"))["version"]
NAME = f"DROP-{VERSION}"

FILES = ["LICENSE", "THIRD_PARTY_NOTICES.md", "CHANGELOG.md", ".env.example", "setup.ps1", "backend/run.py", "backend/requirements.txt",
         "scripts/update-ytdlp.ps1", "docs/PLATFORMS.md", "docs/SECURITY-DESIGN.md", "docs/HOSTING.md", "docs/WEBSITE.md",
         *(f"{name}.{kind}" for name in ("start", "share", "online", "offline") for kind in ("bat", "ps1"))]
# Packages whose code or fonts end up in the built interface.
IN_THE_PAGE = ["next", "react", "react-dom", "scheduler", "@swc/helpers", "lucide-react", "simple-icons",
               "@fontsource-variable/inter", "@fontsource-variable/jetbrains-mono", "@fontsource-variable/space-grotesk", "tailwindcss"]
START_HERE = f"""DROP {VERSION}

Double-click start.bat. The first start downloads FFmpeg and Node.js (about 155 MB) and then opens http://localhost:8000.
Keep the window open while you use DROP. Press Ctrl+C in it to stop.

Windows may warn about the file because it came from the internet and is not signed.
Compare the ZIP's SHA-256 checksum with the one on the release page before you continue.

If a site stops working, update yt-dlp:
  powershell -ExecutionPolicy Bypass -File scripts\\update-ytdlp.ps1

To uninstall, delete this folder.

Only download media that you own or have permission to use.
Source code, help and license: https://github.com/020zero/drop
"""


def build_page(target: str, hosted: bool) -> None:
    env = {**os.environ, "PATH": f"{ROOT / '.tools' / 'node'}{os.pathsep}{os.environ['PATH']}", "NEXT_TELEMETRY_DISABLED": "1"}
    if hosted:
        env |= {"NEXT_PUBLIC_DROP_HOSTED": "1", "DROP_OUT_DIR": target}
    subprocess.run([shutil.which("npm.cmd", path=env["PATH"]), "run", "build"], cwd=WEB, env=env, check=True, stdout=subprocess.DEVNULL)


def add_python(runtime: Path) -> None:
    archive = DIST / f"python-{PYTHON}-embed-amd64.zip"
    if not archive.is_file():
        urllib.request.urlretrieve(f"https://www.python.org/ftp/python/{PYTHON}/{archive.name}", archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != PYTHON_SHA256:
        archive.unlink()
        sys.exit("Python does not match its checksum")
    with zipfile.ZipFile(archive) as content:
        content.extractall(runtime)
    short = "".join(PYTHON.split(".")[:2])
    # This file replaces Python's usual search path, so a Python installed on the computer cannot interfere.
    (runtime / f"python{short}._pth").write_text(f"python{short}.zip\n.\nLib\\site-packages\nimport site\n")
    packages = runtime / "Lib" / "site-packages"
    subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-compile", "--target", str(packages),
                    "--python-version", PYTHON, "--implementation", "cp", "--platform", "win_amd64", "--only-binary=:all:",
                    "-r", str(ROOT / "backend" / "requirements.txt"), "pip"], check=True)
    shutil.rmtree(packages / "bin", ignore_errors=True)  # launchers that point at this computer's Python


def add_licenses(target: Path) -> None:
    for package in IN_THE_PAGE:
        source = WEB / "node_modules" / package
        found = [f for f in source.iterdir() if re.match(r"(licen[sc]e|copying|notice)", f.name, re.I) and f.is_file()]
        if not found:
            sys.exit(f"{package} has no license file")
        for file in found:
            folder = target / package.replace("/", "-").lstrip("@")
            folder.mkdir(parents=True, exist_ok=True)
            shutil.copy2(file, folder / file.name)


def main() -> None:
    DIST.mkdir(exist_ok=True)
    stage = DIST / NAME
    shutil.rmtree(stage, ignore_errors=True)
    build_page("out", hosted=False)
    build_page("out-public", hosted=True)
    for name in FILES:
        (stage / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, stage / name)
    shutil.copytree(ROOT / "backend" / "app", stage / "backend" / "app", ignore=shutil.ignore_patterns("__pycache__"))
    for page in ("out", "out-public"):
        shutil.copytree(WEB / page, stage / "web" / page)
    (stage / "START HERE.txt").write_text(START_HERE, "utf-8", newline="\r\n")
    add_python(stage / "runtime")
    add_licenses(stage / "licenses" / "interface")

    text = [p for p in stage.rglob("*") if p.is_file()]
    for path in text:  # a build must not carry traces of the computer that made it
        if path.suffix in (".pyd", ".dll", ".exe"):
            continue  # built by others, some of them on the same kind of machine
        content = path.read_bytes()
        for trace in (str(ROOT), str(ROOT).replace("\\", "/"), str(ROOT).replace("\\", "\\\\"), str(Path.home())):
            if trace.encode() in content:
                sys.exit(f"{path} contains a path of this computer")

    result = DIST / f"{NAME}-windows-x64.zip"
    result.unlink(missing_ok=True)
    with zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for path in sorted(text):
            out.write(path, path.relative_to(DIST))
    digest = hashlib.sha256(result.read_bytes()).hexdigest()
    Path(f"{result}.sha256").write_text(f"{digest}  {result.name}\n", newline="\n")
    print(f"{result.name}  {result.stat().st_size / 1e6:.1f} MB  {digest}")


if __name__ == "__main__":
    main()
