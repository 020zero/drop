"""Runs on the phone, with the app's own Python: YouTube's current script in the web engine and in QuickJS, and a real update of yt-dlp.

scripts.py <address of the web engine> <YouTube's script> <qjs> <home of the engine>
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace as Made

address, player, qjs, home = sys.argv[1:]
sys.path.insert(0, f"{home}/drop/backend")
from app.scripts import _ask  # noqa: E402
from yt_dlp.extractor.youtube.jsc._builtin.quickjs import QuickJSJCP  # noqa: E402
from yt_dlp_ejs.yt import solver  # noqa: E402

parts = Made(_lib_script=Made(code=solver.lib()), _core_script=Made(code=solver.core()))
wanted = [Made(type=Made(value="n"), input=Made(challenges=["ZdZIqFPQK-Ty8wId", "0abcdefGHIJKLMNO"])),
          Made(type=Made(value="sig"), input=Made(challenges=["".join(chr(65 + i % 58) for i in range(106)).replace("\\", "_")]))]


def quick(code: str) -> str:
    file = Path(player).with_suffix(".tmp.js")
    file.write_text(code, encoding="utf-8")
    try:
        return subprocess.run([qjs, "--script", str(file)], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    finally:
        file.unlink()


def timed(name, ask, code):
    start = time.monotonic()
    said = json.loads(ask(code))
    print(f"{name}: {time.monotonic() - start:.1f} s for {len(code) / 1e6:.1f} MB, {json.dumps(said.get('responses', said))[:160]}", flush=True)
    return said



def took(*command) -> float:
    """Seconds that a new process needs, at best of three."""
    times = []
    for _ in range(3):
        start = time.monotonic()
        subprocess.run(command, check=True, capture_output=True)
        times.append(time.monotonic() - start)
    return min(times)


print(f"starting Python {took(sys.executable, '-I', '-c', 'pass'):.2f} s, with yt-dlp {took(sys.executable, '-I', '-c', 'import yt_dlp; yt_dlp.YoutubeDL(dict(quiet=True))'):.2f} s, "
      f"FFmpeg {took(str(Path(qjs).with_name('libdrop_ffmpeg.so')), '-version'):.2f} s", flush=True)
first = QuickJSJCP._construct_stdin(parts, Path(player).read_text(encoding="utf-8"), False, wanted)
web = timed("web engine, first time", lambda code: _ask(address, code), first)
slow = timed("QuickJS, first time", quick, first)
again = QuickJSJCP._construct_stdin(parts, web["preprocessed_player"], True, wanted)
web2 = timed("web engine, prepared", lambda code: _ask(address, code), again)
slow2 = timed("QuickJS, prepared", quick, again)
same = web["responses"] == slow["responses"] == web2["responses"] == slow2["responses"] and all(r["type"] == "result" for r in web["responses"])
print("the answers are the same" if same else "NO: the answers differ")

# As if DROP had come with an old yt-dlp. Everything else is the real thing, from PyPI to the first start.
from app import updates  # noqa: E402
from app.egress import EgressProxy  # noqa: E402

line, folder = EgressProxy(), Path(player).parent / "updates-test"
line.start()
updates.version = lambda name: "2020.1.1"
start = time.monotonic()
print(f"update: yt-dlp {updates.update(folder, updates._fetch(line.url), dict(os.environ))} in {time.monotonic() - start:.1f} s, {updates.newest(folder)}")
sys.exit(not same)
