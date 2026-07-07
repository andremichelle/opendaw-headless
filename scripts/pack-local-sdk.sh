#!/usr/bin/env bash
# Pack the local (upcoming) openDAW SDK packages from the sibling monorepo into tarballs,
# so this app can install them from scratch like a real npm consumer (no dist-aliasing).
#
# Usage: bash scripts/pack-local-sdk.sh
# Then:  rm -rf node_modules package-lock.json && npm install && npm run dev
#
# Build the monorepo first:  (in ../openDAW)  npx turbo run build --filter=@opendaw/studio-sdk
set -euo pipefail

HEADLESS="$(cd "$(dirname "$0")/.." && pwd)"
MONO="$(cd "$HEADLESS/../openDAW" && pwd)"
DEST="$HEADLESS/.sdk"

# Transitive closure of @opendaw/studio-sdk + the direct imports in src/main.ts.
PACKAGES=(
  lib/std lib/box lib/dom lib/dsp lib/fusion lib/jsx lib/midi lib/runtime lib/xml lib/dawproject
  studio/enums studio/boxes studio/adapters studio/core studio/core-wasm studio/sdk
)

rm -rf "$DEST"
mkdir -p "$DEST"

echo "Packing ${#PACKAGES[@]} local @opendaw packages into $DEST"
for pkg in "${PACKAGES[@]}"; do
  dir="$MONO/packages/$pkg"
  [ -d "$dir/dist" ] || { echo "ERROR: $dir/dist missing — build the monorepo first"; exit 1; }
  ( cd "$dir" && npm pack --pack-destination "$DEST" >/dev/null )
  name="$(node -p "require('$dir/package.json').name")"
  version="$(node -p "require('$dir/package.json').version")"
  echo "  packed $name@$version"
done

echo "Done. Tarballs:"
ls -1 "$DEST"
