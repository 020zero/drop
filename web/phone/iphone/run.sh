#!/usr/bin/env bash
# Runs the tests on an iPhone simulator: run.sh <folder with test files> <folder for results> [test name]
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd) MEDIA=$(cd "$1" && pwd) ONLY=${3:-}
mkdir -p "$2" && OUT=$(cd "$2" && pwd)
RUNTIME=$(xcrun simctl list runtimes ios -j | python3 -c "import json,sys; print(max((r for r in json.load(sys.stdin)['runtimes'] if r['isAvailable']), key=lambda r: [int(x) for x in r['version'].split('.')])['identifier'])")
TYPE=$(xcrun simctl list devicetypes -j | python3 -c "import json,sys; print([d['identifier'] for d in json.load(sys.stdin)['devicetypes'] if d['name'].startswith('iPhone 1') and 'Pro' in d['name']][-1])")
UDID=$(xcrun simctl create DROP "$TYPE" "$RUNTIME")
echo "$TYPE $RUNTIME $UDID"
xcrun simctl boot "$UDID" && xcrun simctl bootstatus "$UDID" -b | tail -1
sips -s format heic "$MEDIA/photo12.jpg" --out "$MEDIA/heic12.HEIC" >/dev/null
xcrun simctl addmedia "$UDID" "$MEDIA/heic12.HEIC" "$MEDIA/iphone.mov"
# The Files app has to be opened once before it has a place for files.
xcrun simctl launch "$UDID" com.apple.DocumentsApp >/dev/null; sleep 8; xcrun simctl terminate "$UDID" com.apple.DocumentsApp || true
ROOT=~/Library/Developer/CoreSimulator/Devices/$UDID/data/Containers/Shared/AppGroup
BOX=$(for d in "$ROOT"/*/; do [ "$(plutil -extract MCMMetadataIdentifier raw "$d/.com.apple.mobile_container_manager.metadata.plist" 2>/dev/null)" = group.com.apple.FileProvider.LocalStorage ] && echo "$d"; done | head -1)
STORE="${BOX}File Provider Storage"; mkdir -p "$STORE"; cp "$MEDIA"/* "$STORE/"; ls "$STORE"
(cd "$HERE" && python3 -m http.server 8140 --bind 127.0.0.1 >/dev/null 2>&1 & echo $! >"$OUT/server.pid")
cd "$HERE" && xcodegen generate --quiet
rm -rf "$OUT/run.xcresult"
set +e
xcodebuild test -project Phone.xcodeproj -scheme Phone -destination "platform=iOS Simulator,id=$UDID" -resultBundlePath "$OUT/run.xcresult" CODE_SIGNING_ALLOWED=NO ${ONLY:+-only-testing:PhoneTests/PhoneTests/$ONLY} >"$OUT/xcodebuild.log" 2>&1
code=$?
grep -E "^SAY|^   \. |error:|Test Case .*(passed|failed)|BUILD FAILED" "$OUT/xcodebuild.log" | cut -c1-900
xcrun xcresulttool export attachments --path "$OUT/run.xcresult" --output-path "$OUT/shots" >/dev/null 2>&1
python3 - "$OUT/shots" <<'P'
import json, os, sys
folder = sys.argv[1]
try:
    for test in json.load(open(f"{folder}/manifest.json")):
        for n, a in enumerate(test["attachments"]):
            os.rename(f"{folder}/{a['exportedFileName']}", f"{folder}/{a['suggestedHumanReadableName'].split('_')[0]}-{n:02}.png")
except Exception as problem: print("pictures:", problem)
P
echo "== arrived on the iPhone"
find "$ROOT" -path "*Downloads*" -type f -not -name ".*" -print0 | while IFS= read -r -d '' file; do
  about=$(ffprobe -v error -of json -show_streams -show_format "$file" | python3 -c "
import json,sys; d=json.load(sys.stdin); print(' + '.join(s['codec_name']+(f\" {s['width']}x{s['height']}\" if s.get('width') else f\" {s.get('sample_rate')} Hz\") for s in d['streams']), f\"{float(d['format'].get('duration',0)):.1f} s {int(d['format']['size'])/1e6:.2f} MB\")")
  if ffmpeg -v error -xerror -i "$file" -f null - 2>/dev/null; then plays="plays to the end"; else plays=DAMAGED; fi
  echo "$(basename "$file"): $about, $plays"
done
kill "$(cat "$OUT/server.pid")" 2>/dev/null
exit $code
