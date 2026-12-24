#!/usr/bin/env bash
# Runs the app's programs as if the phone had an old processor: processor.sh [cortex-a53]
# Cheap phones still have the kind from 2012. A program with newer instructions would end there at once, and no test on a new machine shows that.
set -euo pipefail
APP=io.github.zero020.drop
[ "$(adb shell id -u | tr -d '\r')" = 0 ] || { adb root; sleep 3; adb connect localhost:5600; }
adb shell am start -W -n $APP/.MainActivity >/dev/null
for i in $(seq 60); do adb logcat -d -s drop:V | grep -q "engine ready" && break; sleep 1; done
adb push "$(command -v qemu-aarch64-static)" /data/local/tmp/qemu >/dev/null
adb push "$(dirname "$0")/processor-phone.sh" /data/local/tmp/ >/dev/null
ffmpeg -v error -y -f lavfi -i testsrc2=size=320x180:rate=12 -f lavfi -i sine=440:sample_rate=48000 -t 1 -c:v libx264 -pix_fmt yuv420p -c:a aac source.mp4
adb push source.mp4 /data/local/tmp/ >/dev/null
adb shell sh /data/local/tmp/processor-phone.sh "${1:-cortex-a53}" | tr -d '\r' | tee processor.txt
grep -q "^== done" processor.txt && ! grep -q "^NO" processor.txt
