#!/usr/bin/env bash
# YouTube turns away the machines of GitHub, so the links alone cannot show there that its script is solved.
# This gives the app YouTube's current script and compares both of its script engines.
set -euo pipefail
app=io.github.zero020.drop
id=$(curl -fsS https://www.youtube.com/iframe_api | grep -oE 'player\\?/[0-9a-f]{8}' | head -1 | grep -oE '[0-9a-f]{8}$')
curl -fsS "https://www.youtube.com/s/player/$id/player_ias.vflset/en_US/base.js" -o player.js
echo "YouTube's script $id: $(wc -c < player.js) bytes"
adb shell am start -W -n $app/.MainActivity >/dev/null
for _ in $(seq 60); do pid=$(adb shell ps -A -o PID,ARGS | grep 'backend/run.py' | awk '{print $1}' | head -1 || true); [ -n "$pid" ] && break; sleep 1; done
given() { adb shell run-as $app cat "/proc/$pid/environ" | tr '\0' '\n' | sed -n "s/^$1=//p" | tr -d '\r'; }
home=$(given DROP_PYTHON_HOME); lib=$(given LD_LIBRARY_PATH); address=$(given DROP_SCRIPTS)
echo "export DROP_PYTHON_HOME=$home LD_LIBRARY_PATH=$lib; exec $lib/libdrop_python.so -I -X utf8 \"\$@\"" > run.sh
adb push player.js run.sh android/test/scripts.py /data/local/tmp/ >/dev/null
for file in player.js run.sh scripts.py; do adb shell "cat /data/local/tmp/$file | run-as $app sh -c 'cat > cache/$file'"; done
adb shell "run-as $app sh cache/run.sh cache/scripts.py $address cache/player.js $lib/libdrop_qjs.so $home"
