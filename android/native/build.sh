#!/usr/bin/env bash
# Builds the programs that DROP runs on Android: FFmpeg, QuickJS and a starter for Python.
#   build.sh <arm64-v8a|x86_64> <work folder> <output folder>
# Android only lets an app run programs that came with it, and only under names like lib*.so. That is why they are called so.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
ABI=$1
WORK=$(realpath -m "$2")/$ABI
OUT=$(realpath -m "$3")/$ABI
API=29
NDK=${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_HOME:?no Android NDK}}
JOBS=$(nproc)

case $ABI in
  arm64-v8a) TRIPLE=aarch64-linux-android ARCH=aarch64 VPX=arm64-android-gcc ;;
  x86_64) TRIPLE=x86_64-linux-android ARCH=x86_64 VPX=x86_64-android-gcc ;;
  *) echo "Unknown processor type: $ABI" >&2; exit 2 ;;
esac

LLVM=$NDK/toolchains/llvm/prebuilt/linux-x86_64
export CC=$LLVM/bin/$TRIPLE$API-clang CXX=$LLVM/bin/$TRIPLE$API-clang++ AR=$LLVM/bin/llvm-ar NM=$LLVM/bin/llvm-nm
export RANLIB=$LLVM/bin/llvm-ranlib STRIP=$LLVM/bin/llvm-strip STRINGS=$LLVM/bin/llvm-strings
# Newer phones load memory in pages of 16 KB and refuse programs that are not aligned to them.
PAGES=-Wl,-z,max-page-size=16384
export CFLAGS="-O2 -fPIC" CXXFLAGS="-O2 -fPIC" LDFLAGS=$PAGES

PREFIX=$WORK/prefix
export PKG_CONFIG_LIBDIR=$PREFIX/lib/pkgconfig PKG_CONFIG_PATH=
mkdir -p "$PKG_CONFIG_LIBDIR" "$WORK/src" "$WORK/logs" "$WORK/../downloads" "$OUT"
# Android has these in its C library. Some build files ask for them by name.
for name in pthread rt; do [ -f "$PREFIX/lib/lib$name.a" ] || "$AR" rcs "$PREFIX/lib/lib$name.a"; done

source "$HERE/versions.sh"

# get <name>: downloads the source, compares its checksum and unpacks it to src/<name>
get() {
  local url=URL_$1 sum=SHA256_$1 file
  file=$WORK/../downloads/$1-$(echo "${!url}" | sha256sum | cut -c1-12).tar
  [ -f "$file" ] || curl -fsSL --retry 3 --retry-delay 5 -o "$file" "${!url}"
  if [ -z "${!sum:-}" ]; then echo "NOT PINNED  $1  $(sha256sum "$file" | cut -d' ' -f1)"
  elif ! echo "${!sum}  $file" | sha256sum --check --status; then echo "$1 does not match its checksum" >&2; rm "$file"; exit 1; fi
  rm -rf "${WORK:?}/src/$1"; mkdir "$WORK/src/$1"
  tar -xf "$file" -C "$WORK/src/$1" --strip-components=1
  cd "$WORK/src/$1"
}

# step <name> <function>: runs it once per version of the source, and shows the log only when it fails
step() {
  local url=URL_$1 done=$WORK/logs/$1.done
  local key; key=$(echo "${!url:-}$(declare -f "$2")" | sha256sum)
  [ "$(cat "$done" 2>/dev/null)" = "$key" ] && { echo "= $1 (kept)"; return; }
  local start=$SECONDS
  if ! (set -euo pipefail; "$2") >"$WORK/logs/$1.log" 2>&1; then echo "! $1 failed"; tail -60 "$WORK/logs/$1.log"; exit 1; fi
  grep "NOT PINNED" "$WORK/logs/$1.log" || true
  echo "$key" >"$done"; echo "+ $1 ($((SECONDS - start)) s)"
}

cmake_build() { # <source> [options]
  local source=$1; shift
  env -u CFLAGS -u CXXFLAGS -u LDFLAGS cmake -S "$source" -B "$WORK/src/build-$NAME" -G Ninja -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$ABI" -DANDROID_PLATFORM="android-$API" -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" \
    -DCMAKE_INSTALL_LIBDIR=lib -DBUILD_SHARED_LIBS=OFF -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DCMAKE_FIND_ROOT_PATH="$PREFIX" "$@"
  cmake --build "$WORK/src/build-$NAME" --parallel "$JOBS"
}

x264() {
  get x264
  ./configure --prefix="$PREFIX" --host=$TRIPLE --sysroot="$LLVM/sysroot" --enable-static --enable-pic --disable-cli --disable-opencl --bit-depth=8
  make -j"$JOBS"; make install
}
x265() {
  get x265
  rm -rf "$WORK/src/build-x265"
  # Its assembler steps call the compiler by themselves, so the compiler has to know the phone's processor without being told.
  cmake -S source -B "$WORK/src/build-x265" -G Ninja -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=$ARCH -DCMAKE_C_COMPILER="$CC" -DCMAKE_CXX_COMPILER="$CXX" \
    -DCMAKE_AR="$AR" -DCMAKE_RANLIB="$RANLIB" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DENABLE_SHARED=OFF -DENABLE_CLI=OFF -DENABLE_PIC=ON -DENABLE_LIBNUMA=OFF
  cmake --build "$WORK/src/build-x265" --parallel "$JOBS"
  cmake --install "$WORK/src/build-x265"
  # Names the C++ library that ends up inside FFmpeg, instead of one that would have to be shipped next to it.
  sed -i 's/^Libs.private:.*/Libs.private: -lc++_static -lc++abi -lm -ldl/' "$PREFIX/lib/pkgconfig/x265.pc"
}
lame() {
  get lame
  ./configure --prefix="$PREFIX" --host=$TRIPLE --disable-shared --enable-static --with-pic --disable-frontend --disable-decoder --disable-analyzer-hooks --disable-gtktest
  make -j"$JOBS"; make install
}
opus() {
  get opus
  ./configure --prefix="$PREFIX" --host=$TRIPLE --disable-shared --enable-static --with-pic --disable-doc --disable-extra-programs
  make -j"$JOBS"; make install
}
vpx() {
  get vpx
  local as=$CC; [ $ARCH = x86_64 ] && as=nasm
  AS=$as LD=$CC ./configure --prefix="$PREFIX" --target=$VPX --enable-static --disable-shared --enable-pic --disable-examples --disable-tools --disable-docs --disable-unit-tests --disable-debug
  make -j"$JOBS"; make install
}
aom() {
  get aom; NAME=aom
  rm -rf "$WORK/src/build-aom"
  cmake_build . -DENABLE_DOCS=0 -DENABLE_TESTS=0 -DENABLE_EXAMPLES=0 -DENABLE_TOOLS=0 -DCONFIG_AV1_DECODER=0 -DCONFIG_PIC=1 -DENABLE_NASM=1
  cmake --install "$WORK/src/build-aom"
}
dav1d() {
  get dav1d
  cat >cross.txt <<END
[binaries]
c = '$CC'
cpp = '$CXX'
ar = '$AR'
strip = '$STRIP'
nm = '$NM'
[host_machine]
system = 'android'
cpu_family = '$ARCH'
cpu = '$ARCH'
endian = 'little'
END
  meson setup build --cross-file cross.txt --prefix="$PREFIX" --libdir=lib --default-library=static --buildtype=release -Denable_tools=false -Denable_tests=false
  ninja -C build install
}
webp() {
  get webp; NAME=webp
  rm -rf "$WORK/src/build-webp"
  cmake_build . -DWEBP_BUILD_ANIM_UTILS=OFF -DWEBP_BUILD_CWEBP=OFF -DWEBP_BUILD_DWEBP=OFF -DWEBP_BUILD_GIF2WEBP=OFF -DWEBP_BUILD_IMG2WEBP=OFF \
    -DWEBP_BUILD_VWEBP=OFF -DWEBP_BUILD_WEBPINFO=OFF -DWEBP_BUILD_WEBPMUX=OFF -DWEBP_BUILD_EXTRAS=OFF
  cmake --install "$WORK/src/build-webp"
}
ffmpeg() {
  get ffmpeg
  local asm=(); [ $ARCH = x86_64 ] && asm=(--x86asmexe=nasm)
  # Its programs and libraries lie side by side on the phone and have to find each other there.
  printf '#!/bin/sh\nexec %s "$@" -Wl,-rpath,\047$ORIGIN\047\n' "$CC" >link.sh; chmod +x link.sh
  # No network: DROP downloads by itself, so FFmpeg never has a reason to open a connection.
  ./configure --prefix="$WORK/ffmpeg" --target-os=android --arch=$ARCH --enable-cross-compile --cc="$CC" --cxx="$CXX" --ld="$PWD/link.sh" --ar="$AR" --nm="$NM" --ranlib="$RANLIB" --strip="$STRIP" \
    --pkg-config="$(command -v pkg-config)" --pkg-config-flags=--static "${asm[@]}" --enable-pic --enable-shared --disable-static \
    --enable-gpl --enable-version3 --disable-doc --disable-debug --disable-ffplay --disable-network --disable-autodetect --disable-devices --enable-zlib \
    --enable-libx264 --enable-libx265 --enable-libvpx --enable-libaom --disable-decoder=libaom_av1 --enable-libdav1d --enable-libopus --enable-libmp3lame --enable-libwebp \
    --extra-cflags="-I$PREFIX/include" --extra-ldflags="-L$PREFIX/lib $PAGES" --extra-libs="-lm" || { tail -40 ffbuild/config.log; exit 1; }
  make -j"$JOBS"; make install
}
quickjs() {
  get quickjs; NAME=quickjs
  rm -rf "$WORK/src/build-quickjs"
  cmake_build .
}

starter() {
  get python_${ABI//-/_}
  # The other three belong to modules of Python, which only find them if they are loaded already.
  "$CC" -O2 -fPIE -pie $PAGES -Wl,-rpath,'$ORIGIN' -I prefix/include/python3.14 "$HERE/launcher.c" -L prefix/lib -lpython3.14 \
    -Wl,--no-as-needed -lcrypto_python -lssl_python -lsqlite3_python -o "$WORK/drop_python"
}

step x264 x264
step x265 x265
step lame lame
step opus opus
step vpx vpx
step aom aom
step dav1d dav1d
step webp webp
step ffmpeg ffmpeg
step quickjs quickjs
starter

put() { "$STRIP" --strip-unneeded -o "$OUT/$2" "$1"; }
put "$WORK/ffmpeg/bin/ffmpeg" libdrop_ffmpeg.so
put "$WORK/ffmpeg/bin/ffprobe" libdrop_ffprobe.so
for file in "$WORK"/ffmpeg/lib/lib*.so; do put "$file" "$(basename "$file")"; done
put "$WORK/src/build-quickjs/qjs" libdrop_qjs.so
put "$WORK/drop_python" libdrop_python.so

# The license texts of all of it, as its makers wrote them. engine.py makes one file of them.
rm -rf "$OUT/licenses"
for name in ffmpeg x264 x265 lame opus vpx aom dav1d webp quickjs; do
  url=URL_$name; file=$WORK/../downloads/$name-$(echo "${!url}" | sha256sum | cut -c1-12).tar
  mkdir -p "$OUT/licenses/$name"
  tar -tf "$file" | grep -E '^[^/]+/(COPYING|LICEN[SC]E|PATENTS)[^/]*$' | tar -xf "$file" -C "$OUT/licenses/$name" --strip-components=1 -T -
done
for name in python bzip2 libffi zstd; do
  url=TEXT_$name; sum=SHA256_TEXT_$name; mkdir -p "$OUT/licenses/$name"
  curl -fsSL --retry 3 -o "$OUT/licenses/$name/LICENSE" "${!url}"
  echo "${!sum}  $OUT/licenses/$name/LICENSE" | sha256sum --check --quiet
done
ls -l "$OUT" | awk '{print $5, $9}'
