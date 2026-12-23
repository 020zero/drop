"""Checks a running DROP from the outside: python scripts/smoke.py [address]. Converts a real sound file and looks at the result."""

import io
import json
import math
import struct
import sys
import time
import urllib.request
import wave

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000").rstrip("/")


def call(path: str, body: bytes | None = None, kind: str = "application/json", method: str | None = None) -> bytes:
    request = urllib.request.Request(BASE + path, data=body, method=method, headers={"Content-Type": kind} if body else {})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


for attempt in range(60):
    try:
        health = json.loads(call("/api/health"))
        break
    except OSError:
        time.sleep(1)
else:
    sys.exit(f"{BASE} did not answer")
assert health["ready"] and all(health["versions"].values()), health
assert b"<html" in call("/"), "the interface is missing"

sound = io.BytesIO()
with wave.open(sound, "wb") as out:
    out.setnchannels(1), out.setsampwidth(2), out.setframerate(44100)
    out.writeframes(b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * 440 * i / 44100))) for i in range(88200)))
upload = json.loads(call("/api/uploads?name=tone.wav", sound.getvalue(), "application/octet-stream"))

for container, starts in (("mp3", (b"ID3", b"\xff\xfb")), ("flac", (b"fLaC",))):
    order = {"items": [{"upload_id": upload["upload_id"]}], "options": {"mode": "audio", "container": container}}
    job = json.loads(call("/api/jobs", json.dumps(order).encode()))["jobs"][0]["id"]
    for attempt in range(120):
        state = next(j for j in json.loads(call("/api/jobs"))["jobs"] if j["id"] == job)
        if state["status"] in ("done", "failed", "cancelled"):
            break
        time.sleep(0.5)
    assert state["status"] == "done", state
    data = call(f"/api/jobs/{job}/files/{state['files'][0]['position']}")
    assert data.startswith(starts) and len(data) > 5000, data[:16]
    call(f"/api/jobs/{job}", method="DELETE")
    print(f"ok  {container}, {len(data)} bytes")
print("ok ", BASE, health["versions"])
