#!/usr/bin/env bash
# Pack the local (upcoming) openDAW SDK packages from the sibling monorepo into tarballs and
# rewrite this app's package.json to install them from scratch like a real npm consumer (no
# dist-aliasing). Version numbers are read from the packed packages, so SDK version bumps in
# the monorepo never leave stale references here.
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
NAMES=(); VERSIONS=()
for pkg in "${PACKAGES[@]}"; do
  dir="$MONO/packages/$pkg"
  [ -d "$dir/dist" ] || { echo "ERROR: $dir/dist missing — build the monorepo first"; exit 1; }
  ( cd "$dir" && npm pack --pack-destination "$DEST" >/dev/null )
  name="$(node -p "require('$dir/package.json').name")"
  version="$(node -p "require('$dir/package.json').version")"
  NAMES+=("$name"); VERSIONS+=("$version")
  echo "  packed $name@$version"
done

# Rewrite package.json: every @opendaw/* dep + override -> the tarball we just packed.
# npm pack names scoped tarballs <scope>-<name>-<version>.tgz (@ stripped, / -> -).
echo "Syncing package.json dependencies + overrides to the packed tarballs"
NAMES_CSV="$(IFS=,; echo "${NAMES[*]}")" VERSIONS_CSV="$(IFS=,; echo "${VERSIONS[*]}")" \
node -e '
const fs=require("fs");
const names=process.env.NAMES_CSV.split(","), versions=process.env.VERSIONS_CSV.split(",");
const file=process.argv[1];
const pkg=JSON.parse(fs.readFileSync(file,"utf8"));
const tarball=(name,version)=>`file:.sdk/${name.replace(/^@/,"").replace(/\//g,"-")}-${version}.tgz`;
const map={};
names.forEach((name,index)=>{map[name]=tarball(name,versions[index]);});
pkg.dependencies=pkg.dependencies||{};
for(const name of Object.keys(pkg.dependencies)){if(name.startsWith("@opendaw/")&&!(name in map))delete pkg.dependencies[name];}
Object.assign(pkg.dependencies,map);
pkg.overrides={...map};
fs.writeFileSync(file,JSON.stringify(pkg,null,2)+"\n");
console.log(`  updated ${Object.keys(map).length} @opendaw entries in ${file}`);
' "$HEADLESS/package.json"

echo "Done. Next: rm -rf node_modules package-lock.json && npm install && npm run dev"
