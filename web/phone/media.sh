#!/usr/bin/env bash
# Files like the ones that phones make: media.sh <folder>
set -euo pipefail
mkdir -p "$1"; cd "$1"
q="-hide_banner -loglevel error -y"
# Phones record lying down and note that the picture has to be turned.
ffmpeg $q -f lavfi -i testsrc2=size=1920x1080:rate=30 -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 12 -c:v libx264 -preset veryfast -profile:v high -pix_fmt yuv420p -b:v 16M -maxrate 18M -bufsize 32M -c:a aac -b:a 192k -ac 2 flat.mp4
ffmpeg $q -display_rotation 90 -i flat.mp4 -c copy phone.mp4
ffmpeg $q -t 8 -i flat.mp4 -c:v libx265 -preset ultrafast -tag:v hvc1 -x265-params log-level=error -c:a copy iphone.mov
ffmpeg $q -stream_loop 1 -i flat.mp4 -c copy long.mp4
ffmpeg $q -i flat.mp4 -c copy film.mkv
ffmpeg $q -stream_loop 44 -i flat.mp4 -c copy huge.mp4
ffmpeg $q -f lavfi -i testsrc2=size=4032x3024 -frames:v 1 -q:v 3 photo12.jpg
ffmpeg $q -f lavfi -i testsrc2=size=8064x6048 -frames:v 1 -q:v 3 photo48.jpg
ffmpeg $q -f lavfi -i "sine=frequency=330:sample_rate=44100" -t 20 -c:a libmp3lame -b:a 192k -metadata title="Test song" song.mp3
rm flat.mp4
# Android's picker shows only dates, which it takes from the files.
touch -d "2026-01-12 12:00" photo12.jpg; touch -d "2026-04-08 12:00" photo48.jpg
ls -l
