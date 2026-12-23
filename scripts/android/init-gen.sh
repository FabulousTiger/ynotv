#!/usr/bin/env bash
# One-time: generate src-tauri/gen/android in the build copy and copy it back
# to the source checkout (gen/android is committed; build output is not).
# Usage: init-gen.sh [source-checkout]
set -euo pipefail

SRC="$(cd "${1:-$(dirname "$0")/../..}" && pwd)"
ROOT="${ANDROID_BUILD_ROOT:-$HOME/android-build}"
WORK="${YNOTV_ANDROID_WORK:-$HOME/ynotv-build}"
NDK_VERSION="${NDK_VERSION:-27.2.12479018}"

export JAVA_HOME="$ROOT/jdk"
export ANDROID_HOME="$ROOT/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/$NDK_VERSION"
export RUSTUP_HOME="$ROOT/rustup"
export CARGO_HOME="$ROOT/cargo"
export PATH="$ROOT/pnpm/node_modules/.bin:$CARGO_HOME/bin:$JAVA_HOME/bin:$PATH"

rsync -a --exclude node_modules --exclude .git --exclude target --exclude dist --exclude gen "$SRC/" "$WORK/"
cd "$WORK/packages/app"
if [ ! -d src-tauri/gen/android ]; then
  pnpm tauri android init --ci --skip-targets-install
fi
mkdir -p "$SRC/packages/app/src-tauri/gen/android"
rsync -a --exclude .gradle --exclude build --exclude local.properties --exclude jniLibs \
  "$WORK/packages/app/src-tauri/gen/android/" "$SRC/packages/app/src-tauri/gen/android/"
echo "INIT DONE"
