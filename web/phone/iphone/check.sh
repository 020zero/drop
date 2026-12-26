#!/usr/bin/env bash
# Says what the files in a folder really are, and plays each of them to the end: check.sh <folder>
set -uo pipefail
bad=0
for file in "$1"/*; do
  about=$(ffprobe -v error -of json -show_streams -show_format "$file" | python3 -c "
import json, sys
d = json.load(sys.stdin)
print(' + '.join(s['codec_name'] + (f\" {s['width']}x{s['height']}\" if s.get('width') else f\" {s.get('sample_rate')} Hz\") for s in d['streams']), f\"{float(d['format'].get('duration', 0)):.1f} s {int(d['format']['size']) / 1e6:.2f} MB\")
sys.exit(any(0 < s.get('width', 0) < 100 for s in d['streams']))") || { about="$about, FAR TOO SMALL"; bad=1; }
  if ffmpeg -v error -xerror -i "$file" -f null - 2>/dev/null; then plays="plays to the end"; else plays=DAMAGED bad=1; fi
  echo "$(basename "$file"): $about, $plays"
done
exit $bad
