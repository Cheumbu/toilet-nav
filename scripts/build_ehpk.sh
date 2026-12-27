#!/usr/bin/env bash
# Build the Even Hub package (.ehpk) locally — no network account calls, no upload.
#
#   bash scripts/build_ehpk.sh
#
# Requirements: Node 22, npm, and the Even Hub CLI (@evenrealities/evenhub-cli).
# The CLI is looked up in this order: $EVENHUB_BIN, `evenhub` on PATH,
# app/node_modules/.bin/evenhub. Install it with: npm install -g @evenrealities/evenhub-cli
# `--sdk-ver 0.0.16` makes `evenhub pack` use its bundled SDK table (no npm registry call).
# Output: build/toilet-nav-<version>.ehpk  (git-ignored via *.ehpk / build/)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/app"
OUT_DIR="$ROOT/build"

cd "$APP"
if [ ! -d node_modules ]; then
  echo "== npm ci"
  npm ci
fi

echo "== npm run build (tsc --noEmit && vite build)"
npm run build

VERSION="$(node -p "require('./app.json').version")"
PACKAGE_ID="$(node -p "require('./app.json').package_id")"
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/toilet-nav-v${VERSION}.ehpk"

BIN="${EVENHUB_BIN:-}"
if [ -z "$BIN" ]; then
  if command -v evenhub >/dev/null 2>&1; then
    BIN="evenhub"
  elif [ -x "$APP/node_modules/.bin/evenhub" ]; then
    BIN="$APP/node_modules/.bin/evenhub"
  else
    echo "evenhub CLI not found. Install it (npm install -g @evenrealities/evenhub-cli) or set EVENHUB_BIN." >&2
    exit 127
  fi
fi

echo "== evenhub pack (package_id=$PACKAGE_ID, version=$VERSION, sdk-ver 0.0.16)"
"$BIN" pack app.json dist --sdk-ver 0.0.16 -o "$OUT"

echo "== built: $OUT"
ls -la "$OUT"
