#!/usr/bin/env bash
# Build the ynotv Android APK (release build, debug-signed). ANDROID_TARGET picks
# the ABI: aarch64 (default, phone) or x86_64 (emulator).
# Usage: build-apk.sh [source-checkout]   (default: the checkout this script is in)
# Syncs the checkout into a local work dir, so the share copy stays clean and
# Cargo/Gradle caches stay on local disk. Needs setup-build-host.sh first, or
# (CI) no $ANDROID_BUILD_ROOT and the toolchain already in the environment.
set -euo pipefail

SRC="$(cd "${1:-$(dirname "$0")/../..}" && pwd)"
ROOT="${ANDROID_BUILD_ROOT:-$HOME/android-build}"
WORK="${YNOTV_ANDROID_WORK:-$HOME/ynotv-build}"
NDK_VERSION="${NDK_VERSION:-27.2.12479018}"

if [ -d "$ROOT" ]; then
  export JAVA_HOME="$ROOT/jdk"
  export ANDROID_HOME="$ROOT/sdk"
  export RUSTUP_HOME="$ROOT/rustup"
  export CARGO_HOME="$ROOT/cargo"
  export PATH="$ROOT/pnpm/node_modules/.bin:$CARGO_HOME/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
fi
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export NDK_HOME="$ANDROID_HOME/ndk/$NDK_VERSION"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$WORK-target}"
export CARGO_PROFILE_RELEASE_STRIP=symbols
export CARGO_PROFILE_RELEASE_DEBUG=0
export CARGO_INCREMENTAL=0

echo "== sync $SRC -> $WORK"
mkdir -p "$WORK"
rsync -a --delete \
  --exclude node_modules --exclude .git --exclude target --exclude dist \
  --exclude 'gen/android/.gradle' --exclude 'gen/android/build' \
  --exclude 'gen/android/app/build' --exclude 'gen/android/buildSrc/build' \
  --exclude 'gen/android/buildSrc/.gradle' --exclude 'gen/android/app/src/main/jniLibs' \
  --exclude 'gen/android/local.properties' \
  "$SRC/" "$WORK/"

cd "$WORK"
pnpm install --frozen-lockfile

cd "$WORK/packages/app"
if [ ! -d src-tauri/gen/android ]; then
  pnpm tauri android init --ci
fi
pnpm tauri android build --apk --target "${ANDROID_TARGET:-aarch64}" --ci

APK_DIR="$WORK/packages/app/src-tauri/gen/android/app/build/outputs/apk/universal/release"
ls -la "$APK_DIR"
df -h /
echo "BUILD DONE"
