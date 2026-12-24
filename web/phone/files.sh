#!/usr/bin/env bash
# Puts the test files where a phone keeps its videos and photos: files.sh <folder>
set -euo pipefail
adb shell pm grant com.android.chrome android.permission.POST_NOTIFICATIONS || true
# The storage is only there some time after the phone has started.
timeout 120 bash -c 'until adb shell "echo x > /sdcard/Movies/test.txt && rm /sdcard/Movies/test.txt" 2>/dev/null; do sleep 2; done'
for file in "$1"/*; do
  case $file in *.jpg) to=/sdcard/Pictures ;; *.mp3) to=/sdcard/Music ;; *) to=/sdcard/Movies ;; esac
  for try in 1 2 3; do adb push "$file" "$to/" >/dev/null && continue 2; sleep 3; done
  echo "$file did not reach the phone"; exit 1
done
adb shell content call --method scan_volume --uri content://media --arg external_primary >/dev/null
adb shell ls -l /sdcard/Movies /sdcard/Pictures
