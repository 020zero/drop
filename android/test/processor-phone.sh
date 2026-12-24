# The part of processor.sh that runs on the phone.
CPU=$1 APP=io.github.zero020.drop
LIB=$(pm path $APP | head -1 | sed 's/^package://; s/base\.apk$//')lib/arm64
T=/data/local/tmp/old; rm -rf $T; mkdir -p $T; cd $T; mv ../qemu ../source.mp4 .; chmod 755 qemu
export LD_LIBRARY_PATH=$LIB TMPDIR=$T HOME=$T DROP_PYTHON_HOME=$(ls -d /data/user/0/$APP/no_backup/engine/[0-9]* | head -1)
old() { ./qemu -cpu $CPU "$@"; }
py() { old $LIB/libdrop_python.so -I -X utf8 "$@"; }
ff() { old $LIB/libdrop_ffmpeg.so -hide_banner -nostdin -v error -y "$@"; }
try() {
  name=$1 begin=$(date +%s); shift
  if "$@" >said.txt 2>&1; then echo "OK  $name, $(($(date +%s) - begin)) s $(tail -c 120 said.txt | tr '\n' ' ')"; else echo "NO  $name: code $?, $(tail -c 500 said.txt | tr '\n' ' ')"; fi
}

# An instruction from 2017 (sdot), put into memory and called. Without this check, a test that imitates nothing would pass too.
NEW='import ctypes, mmap; m = mmap.mmap(-1, 4096, prot=7); m.write(bytes.fromhex("0094804ec0035fd6")); ctypes.CFUNCTYPE(None)(ctypes.addressof(ctypes.c_char.from_buffer(m)))(); print("ran")'
echo "-- a newer instruction on $CPU: $(py -c "$NEW" 2>&1 | tail -1 | cut -c1-90)"
echo "-- a newer instruction on a new processor: $(CPU=max; py -c "$NEW" 2>&1 | tail -1 | cut -c1-90)"
if py -c "$NEW" >/dev/null 2>&1; then echo "NO  the old processor is not imitated"; fi

try "H.264 and AAC" ff -i source.mp4 -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac a.mp4
try "H.265" ff -i a.mp4 -c:v libx265 -preset fast -c:a copy b.mp4
try "VP9 and Opus" ff -i a.mp4 -c:v libvpx-vp9 -deadline realtime -cpu-used 5 -c:a libopus c.webm
try "AV1" ff -i a.mp4 -c:v libaom-av1 -cpu-used 8 -c:a copy d.mp4
for file in a.mp4 b.mp4 c.webm d.mp4; do try "reads $file" ff -xerror -i $file -f null -; done
try "smaller, and sharper steps" ff -i a.mp4 -vf scale=214:-2:flags=lanczos -c:v libx264 -ar 44100 s.mp4
for kind in mp3 m4a opus flac wav ogg; do try "$kind" ff -i a.mp4 -vn e.$kind; done
for kind in jpg png webp; do try "$kind" ff -i a.mp4 -frames:v 1 f.$kind; try "reads $kind" ff -xerror -i f.$kind -f null -; done
try "GIF" ff -i a.mp4 -vf "scale=160:-2:flags=lanczos,split[x][y];[x]palettegen[p];[y][p]paletteuse" h.gif
try "ffprobe" old $LIB/libdrop_ffprobe.so -v error -show_entries stream=codec_name -of csv=p=0 b.mp4
echo 'console.log([..."pord"].reverse().join(""), (2n ** 64n).toString())' > t.js
try "QuickJS" old $LIB/libdrop_qjs.so t.js
try "Python and its packages" py -c '
import asyncio, brotli, bz2, hashlib, lzma, sqlite3, ssl, zlib, mutagen, pydantic, uvicorn, websockets
from compression import zstd
from Cryptodome.Cipher import AES
text = b"drop" * 50000
assert zstd.decompress(zstd.compress(text)) == brotli.decompress(brotli.compress(text)) == lzma.decompress(lzma.compress(text)) == bz2.decompress(bz2.compress(text)) == zlib.decompress(zlib.compress(text)) == text
box = AES.new(b"0" * 16, AES.MODE_CBC, b"1" * 16).encrypt(text)
assert AES.new(b"0" * 16, AES.MODE_CBC, b"1" * 16).decrypt(box) == text
AES.new(b"0" * 16, AES.MODE_GCM, nonce=b"1" * 12).encrypt_and_digest(text)
print(hashlib.sha256(text).hexdigest()[:8], sqlite3.connect(":memory:").execute("select sqlite_version()").fetchone()[0], ssl.OPENSSL_VERSION)'
try "DROP itself" py -c 'import os, sys; sys.path.insert(0, os.environ["DROP_PYTHON_HOME"] + "/drop/backend"); from app import main, worker; print("loaded")'
try "a link over an encrypted connection" py -c '
import os, certifi; os.environ["SSL_CERT_FILE"] = certifi.where()
import yt_dlp
print(yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True}).extract_info("https://archive.org/details/testmp3testfile", download=False)["title"])'
echo "== done"; cd /; rm -rf $T
