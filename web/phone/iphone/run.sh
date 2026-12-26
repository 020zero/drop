#!/usr/bin/env bash
# Runs the tests on an iPhone simulator: run.sh <folder with test files> <folder for results> [test names]
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd) MEDIA=$(cd "$1" && pwd) ONLY=${3:-}
mkdir -p "$2" && OUT=$(cd "$2" && pwd)
RUNTIME=$(xcrun simctl list runtimes ios -j | python3 -c "import json,sys; print(max((r for r in json.load(sys.stdin)['runtimes'] if r['isAvailable']), key=lambda r: [int(x) for x in r['version'].split('.')])['identifier'])")
TYPE=$(xcrun simctl list devicetypes -j | python3 -c "import json,re,sys; print(max((int(m[1]), d['identifier']) for d in json.load(sys.stdin)['devicetypes'] if (m := re.fullmatch(r'iPhone (\d+) Pro', d['name'])))[1])")
UDID=$(xcrun simctl create DROP "$TYPE" "$RUNTIME")
echo "$TYPE $RUNTIME $UDID"
xcrun simctl boot "$UDID" && xcrun simctl bootstatus "$UDID" -b | tail -1
sips -s format heic "$MEDIA/photo12.jpg" --out "$MEDIA/heic12.HEIC" >/dev/null
xcrun simctl addmedia "$UDID" "$MEDIA/heic12.HEIC" "$MEDIA/iphone.mov" "$MEDIA/long.mp4"
# The Files app has to be opened once before it has a place for files.
xcrun simctl launch "$UDID" com.apple.DocumentsApp >/dev/null; sleep 8; xcrun simctl terminate "$UDID" com.apple.DocumentsApp || true
ROOT=~/Library/Developer/CoreSimulator/Devices/$UDID/data/Containers/Shared/AppGroup
BOX=
for d in "$ROOT"/*/; do
  if [ "$(plutil -extract MCMMetadataIdentifier raw "$d/.com.apple.mobile_container_manager.metadata.plist" 2>/dev/null)" = group.com.apple.FileProvider.LocalStorage ]; then BOX=$d; fi
done
[ -n "$BOX" ] || { echo "no place for files on this iPhone"; ls "$ROOT"; exit 1; }
STORE="${BOX}File Provider Storage"; mkdir -p "$STORE/kinds"; cp "$MEDIA"/*.{mp4,jpg,HEIC} "$STORE/"; cp "$MEDIA/song.mp3" "$STORE/a-song.mp3"; cp "$MEDIA/film.mkv" "$STORE/a-film.mkv"; ls "$STORE" # nine at most: what is out of sight cannot be chosen
# One file of every kind, to see which of them iOS lets a page have. Only the endings matter for that.
for kind in mp3 m4a aac wav aif aiff caf flac ogg oga opus amr wma; do cp "$MEDIA/song.mp3" "$STORE/kinds/$kind.$kind"; done
for kind in mp4 mov m4v 3gp mkv webm avi wmv flv ts; do cp "$MEDIA/iphone.mov" "$STORE/kinds/$kind.$kind"; done
for kind in webp avif gif pdf; do cp "$MEDIA/photo12.jpg" "$STORE/kinds/$kind.$kind"; done
touch "$OUT/begin"
(cd "$HERE" && python3 -m http.server 8140 --bind 127.0.0.1 >/dev/null 2>&1 & echo $! >"$OUT/server.pid")
cd "$HERE" && xcodegen generate --quiet
set +e
# A new iPhone is busy with itself for some minutes, and no test gets through to it then.
for i in $(seq 40); do load=$(sysctl -n vm.loadavg | awk '{print int($2)}'); [ "$load" -lt 8 ] && break; sleep 15; done; echo "$(date +%T) the Mac's load is $load after $i looks"
for try in 1 2 3; do
  rm -rf "$OUT/run.xcresult"
  xcodebuild test -project Phone.xcodeproj -scheme Phone -destination "platform=iOS Simulator,id=$UDID" -resultBundlePath "$OUT/run.xcresult" CODE_SIGNING_ALLOWED=NO -test-iterations 3 $(for name in $ONLY; do echo "-only-testing:PhoneTests/PhoneTests/$name"; done) >"$OUT/xcodebuild.log" 2>&1
  code=$?
  grep -q "^Test Case .* started" "$OUT/xcodebuild.log" && break
  echo "the iPhone was not ready yet (try $try)"; sleep 60
done
grep -E "^SAY|^   \. |error:|Test Case .*(passed|failed)|BUILD FAILED" "$OUT/xcodebuild.log" | cut -c1-900
echo "== arrived on the iPhone"
mkdir -p "$OUT/files"
DEVICE=~/Library/Developer/CoreSimulator/Devices/$UDID/data
find "$DEVICE" -path "*Downloads*" -type f -newer "$OUT/begin" -not -name ".*" -print0 | while IFS= read -r -d '' file; do ls -l "$file"; cp "$file" "$OUT/files/"; done
asked=$(grep -c "Safari asks after" "$OUT/xcodebuild.log") came=$(ls "$OUT/files" | wc -l)
[ "$came" -ge "$asked" ] || { echo "Safari was told to keep $asked files, but there are only $((came))"; code=1; }
[ "$came" -gt 0 ] || find "$DEVICE" -type f -newer "$OUT/begin" -size +20k \( -name "*.mp3" -o -name "*.mp4" -o -name "*.jpg" -o -name "*.webp" -o -name "*.wav" -o -name "*.download" \) -not -path "*/kinds/*" | head -40
xcrun xcresulttool export attachments --path "$OUT/run.xcresult" --output-path "$OUT/shots" >/dev/null 2>&1
python3 - "$OUT/shots" <<'P'
import json, os, re, sys
folder = sys.argv[1]
try:
    for test in json.load(open(f"{folder}/manifest.json")):
        for n, a in enumerate(test["attachments"]):
            kind = os.path.splitext(a["exportedFileName"])[1]
            name = re.sub(r"[^\w.-]+", "-", a["suggestedHumanReadableName"].split("_")[0]).strip("-")
            os.rename(f"{folder}/{a['exportedFileName']}", f"{folder}/{name}-{n:02}{kind}")
except Exception as problem: print("pictures:", problem)
P
find ~/Library/Logs/DiagnosticReports "$DEVICE/Library/Logs" -name "*.ips" -newer "$OUT/begin" 2>/dev/null | while IFS= read -r report; do
  echo "broke down: $(basename "$report")"; grep -m 6 -E '"(captureTime|procName|type|signal|indicator|namespace|reason)"' "$report" | cut -c1-240
done
kill "$(cat "$OUT/server.pid")" 2>/dev/null
exit $code
