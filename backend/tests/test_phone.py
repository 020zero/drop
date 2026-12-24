"""How the Android app runs DROP: on any free port, for itself only, and not a moment longer than the app."""

import os
import subprocess
import sys
from pathlib import Path

import httpx

RUN = Path(__file__).resolve().parents[1] / "run.py"


def test_the_server_answers_nobody_without_the_key_and_ends_with_the_app(tmp_path):
    env = os.environ | {"DROP_ACCESS_KEY": "secret", "DROP_PORT": "0", "DROP_DATA_DIR": str(tmp_path)}
    server = subprocess.Popen([sys.executable, "-I", str(RUN)], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        word, port = server.stdout.readline().split()
        assert word == "port" and int(port) > 0
        address = f"http://127.0.0.1:{port}/api/"
        with httpx.Client(transport=httpx.HTTPTransport(retries=8), timeout=20) as app:
            assert app.get(address + "health").status_code == 403
            assert app.get(address + "jobs", headers={"Cookie": "drop_key=guess"}).status_code == 403
            assert app.get(address + "health", headers={"Cookie": "drop_key=secret"}).status_code == 200
        server.stdin.close()
        server.wait(10)
    finally:
        server.kill()
        server.stdout.close()
