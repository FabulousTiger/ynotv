#!/usr/bin/env bash
# Fast compile check of the Rust app for Android (aarch64), without Gradle.
# Usage: cargo-check.sh [source-checkout]. Same env and sync as build-apk.sh.
set -euo pipefail

SRC="$(cd "${1:-$(dirname "$0")/../..}" && pwd)"
ROOT="${ANDROID_BUILD_ROOT:-$HOME/android-build}"
WORK="${YNOTV_ANDROID_WORK:-$HOME/ynotv-build}"
NDK_VERSION="${NDK_VERSION:-27.2.12479018}"
API="${ANDROID_API:-24}"

export RUSTUP_HOME="$ROOT/rustup"
export CARGO_HOME="$ROOT/cargo"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$WORK-target}"
export CARGO_INCREMENTAL=0
NDK_BIN="$ROOT/sdk/ndk/$NDK_VERSION/toolchains/llvm/prebuilt/linux-x86_64/bin"
export CC_aarch64_linux_android="$NDK_BIN/aarch64-linux-android$API-clang"
export AR_aarch64_linux_android="$NDK_BIN/llvm-ar"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CC_aarch64_linux_android"
export PATH="$CARGO_HOME/bin:$PATH"

rsync -a --delete \
  --exclude node_modules --exclude .git --exclude target --exclude dist \
  --exclude 'gen/android/.gradle' --exclude 'gen/android/build' \
  --exclude 'gen/android/app/build' --exclude 'gen/android/buildSrc/build' \
  --exclude 'gen/android/buildSrc/.gradle' --exclude 'gen/android/app/src/main/jniLibs' \
  --exclude 'gen/android/local.properties' \
  "$SRC/" "$WORK/"

cd "$WORK/packages/app/src-tauri"
cargo check --target aarch64-linux-android --lib --message-format short
echo "CHECK DONE"
