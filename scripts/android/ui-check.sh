#!/usr/bin/env bash
# Frontend checks on the build host: type check, unit tests, production build.
# Usage: ui-check.sh [source-checkout]. Uses the build copy's node_modules.
set -uo pipefail

SRC="$(cd "${1:-$(dirname "$0")/../..}" && pwd)"
ROOT="${ANDROID_BUILD_ROOT:-$HOME/android-build}"
WORK="${YNOTV_ANDROID_WORK:-$HOME/ynotv-build}"
export PATH="$ROOT/pnpm/node_modules/.bin:$PATH"

rsync -a --exclude node_modules --exclude .git --exclude target --exclude dist --exclude gen "$SRC/" "$WORK/"
cd "$WORK/packages/ui"
status=0
pnpm typecheck || status=1
pnpm test || status=1
pnpm build || status=1
echo "UI CHECK EXIT=$status"
exit "$status"
