#!/usr/bin/env bash
# One-time setup of an Android build host (Linux x86_64) for the ynotv APK.
# Installs into $ANDROID_BUILD_ROOT (default ~/android-build): rustup (minimal
# profile + aarch64-linux-android), Android NDK, SDK platform and build-tools,
# and pnpm. Expects a JDK 17+ at $ANDROID_BUILD_ROOT/jdk and the SDK
# command-line tools at $ANDROID_BUILD_ROOT/sdk/cmdline-tools/latest.
set -euo pipefail

ROOT="${ANDROID_BUILD_ROOT:-$HOME/android-build}"
NDK_VERSION="${NDK_VERSION:-27.2.12479018}"
SDK_PLATFORM="${SDK_PLATFORM:-android-36}"
BUILD_TOOLS="${BUILD_TOOLS:-35.0.0}"
PNPM_VERSION="${PNPM_VERSION:-9.1.0}"

export JAVA_HOME="$ROOT/jdk"
export ANDROID_HOME="$ROOT/sdk"
export RUSTUP_HOME="$ROOT/rustup"
export CARGO_HOME="$ROOT/cargo"
export PATH="$CARGO_HOME/bin:$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"

echo "== rustup"
if [ ! -x "$CARGO_HOME/bin/rustup" ]; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o "$ROOT/dl/rustup-init.sh"
  sh "$ROOT/dl/rustup-init.sh" -y --no-modify-path --profile minimal --default-toolchain stable
fi
rustup target add aarch64-linux-android
rustc --version

echo "== Android SDK packages"
yes | sdkmanager --sdk_root="$ANDROID_HOME" --licenses >/dev/null || true
sdkmanager --sdk_root="$ANDROID_HOME" "ndk;$NDK_VERSION" "platforms;$SDK_PLATFORM" "build-tools;$BUILD_TOOLS"

echo "== pnpm"
if [ ! -x "$ROOT/pnpm/node_modules/.bin/pnpm" ]; then
  npm install --prefix "$ROOT/pnpm" "pnpm@$PNPM_VERSION"
fi
"$ROOT/pnpm/node_modules/.bin/pnpm" --version

df -h /
echo "SETUP DONE"
