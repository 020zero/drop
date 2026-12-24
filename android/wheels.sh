#!/usr/bin/env bash
# Builds the few compiled Python packages that DROP needs for Android, because their makers do not offer them yet: wheels.sh <output folder>
set -euo pipefail
OUT=$(realpath -m "$1")
WORK=$(mktemp -d)
cat >"$WORK/list" <<'END'
https://files.pythonhosted.org/packages/source/p/pydantic_core/pydantic_core-2.50.5.tar.gz 1e740886083ff95530d694e6a3f09ed914bcf92a496d16acd307c6c3484fc36d
https://files.pythonhosted.org/packages/source/p/pycryptodomex/pycryptodomex-3.24.2.tar.gz e4dbc29e2575365d15e272f769329106277649aea081e2119cf43d66950f8f8f
https://files.pythonhosted.org/packages/source/b/brotli/brotli-1.2.1.tar.gz 02b2f7b5a83485efe448a44ddf7983def05c3bb1dcf917d4f7154070260e13de
END
rustup target add x86_64-linux-android aarch64-linux-android
python -m pip install --quiet --disable-pip-version-check "cibuildwheel[uv]==4.4.0"
export CIBW_BUILD="cp314-*" CIBW_TEST_SKIP="*" CIBW_BUILD_FRONTEND="build[uv]" ANDROID_API_LEVEL=29
mkdir -p "$OUT"
failed=
while read -r url sum; do
  file=$WORK/$(basename "$url")
  curl -fsSL --retry 3 -o "$file" "$url"
  echo "$sum  $file" | sha256sum --check --quiet
  for kind in x86_64:x86_64 arm64_v8a:aarch64; do
    # The Rust builder does not notice the target that is set for Cargo, so it is told directly.
    CIBW_ARCHS=${kind%:*} MATURIN_PEP517_ARGS="--target ${kind#*:}-linux-android" \
      python -m cibuildwheel --platform android --output-dir "$OUT" "$file" </dev/null || failed+=" $(basename "$file"):${kind%:*}"
  done
done <"$WORK/list"
ls -l "$OUT"
[ -z "$failed" ] || { echo "NOT BUILT:$failed"; exit 1; }
