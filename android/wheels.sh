#!/usr/bin/env bash
# Builds the few compiled Python packages that DROP needs for Android, because their makers do not offer them yet: wheels.sh <output folder>
set -euo pipefail
OUT=$(realpath -m "$1")
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
source "$HERE/native/versions.sh"
export ANDROID_API_LEVEL=29
mkdir -p "$OUT"
get() { # address, checksum
  curl -fsSL --retry 3 -o "$WORK/$(basename "$1")" "$1"
  echo "$2  $WORK/$(basename "$1")" | sha256sum --check --quiet
}
python -m pip install --quiet --disable-pip-version-check "cibuildwheel[uv]==4.4.0" "maturin==1.17.0"

# In C, with the tool that most projects use for this.
for item in p/pycryptodomex/pycryptodomex-3.24.2.tar.gz:e4dbc29e2575365d15e272f769329106277649aea081e2119cf43d66950f8f8f \
            b/brotli/brotli-1.2.1.tar.gz:02b2f7b5a83485efe448a44ddf7983def05c3bb1dcf917d4f7154070260e13de; do
  get "https://files.pythonhosted.org/packages/source/${item%:*}" "${item#*:}"
  CIBW_BUILD="cp314-*" CIBW_ARCHS="x86_64 arm64_v8a" CIBW_TEST_SKIP="*" CIBW_BUILD_FRONTEND="build[uv]" \
    python -m cibuildwheel --platform android --output-dir "$OUT" "$WORK/$(basename "${item%:*}")"
done

# In Rust. maturin does not accept the Python that the tool above pretends to run on a phone, so it is called directly.
get https://files.pythonhosted.org/packages/source/p/pydantic_core/pydantic_core-2.50.5.tar.gz 1e740886083ff95530d694e6a3f09ed914bcf92a496d16acd307c6c3484fc36d
tar -xzf "$WORK/pydantic_core-2.50.5.tar.gz" -C "$WORK"
rustup target add x86_64-linux-android aarch64-linux-android
for kind in x86_64:x86_64 arm64_v8a:aarch64; do
  triple=${kind#*:}-linux-android
  url=URL_python_${kind%:*} sum=SHA256_python_${kind%:*}
  get "${!url}" "${!sum}"
  mkdir "$WORK/$triple" && tar -xzf "$WORK/$(basename "${!url}")" -C "$WORK/$triple"
  linker=CARGO_TARGET_$(tr a-z- A-Z_ <<<"$triple")_LINKER
  env "$linker=$ANDROID_NDK_LATEST_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/${triple}29-clang" \
    PYO3_CROSS_LIB_DIR="$WORK/$triple/prefix/lib" RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384" \
    maturin build --release --locked --manifest-path "$WORK/pydantic_core-2.50.5/Cargo.toml" --target "$triple" --interpreter python3.14 --out "$OUT"
done
ls -l "$OUT"
