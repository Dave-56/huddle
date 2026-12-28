#!/bin/sh
# Builds dist/Huddle-<version>-universal.dmg (and dist/mac-universal/Huddle.app): one app for Apple silicon and Intel Macs.
# usage: sh menubar/build/release.sh            HUDDLE_ARCH=arm64 (or x64) builds for one kind only: half the size, faster.
# Everything is staged under menubar/build/stage, so this never touches pipe/node_modules or the helper apps you run
# from source (rebuilding those would lose their macOS permissions).
# Signing + notarization: see electron-builder.config.js and README "Building a release". With nothing set: ad-hoc.
set -e
cd "$(dirname "$0")/.."
ARCH="${HUDDLE_ARCH:-universal}"
case "$ARCH" in universal) SWIFT_ARCHS="arm64 x86_64";; arm64) SWIFT_ARCHS=arm64;; x64) SWIFT_ARCHS=x86_64;; *) echo "HUDDLE_ARCH must be universal, arm64 or x64"; exit 1;; esac
STAGE=build/stage
rm -rf "$STAGE" && mkdir -p "$STAGE/pipe" "$STAGE/helpers"

[ -d node_modules/electron-builder ] && [ -d node_modules/electron ] || npm ci

# 1. the pipe, with only what it needs to run
for f in ../pipe/*.js; do case "$f" in *-test.js) ;; *) cp "$f" "$STAGE/pipe/";; esac; done
cp ../pipe/package.json ../pipe/package-lock.json "$STAGE/pipe/"
cp ../pipe/copy-note.sh "$STAGE/pipe/" # the Claude Code hook that tells an open session what its copy did
[ -f ../pipe/.npmrc ] && cp ../pipe/.npmrc "$STAGE/pipe/" # leaves the brain SDK's own copy of claude out (the user's installed one is used)
(cd "$STAGE/pipe" && npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund)

# 2. the two helper apps, for macOS 13 and later (electron-builder signs them with the app)
helper() { # folder  app name  executable  frameworks…
  dir=$1; app="$STAGE/helpers/$2.app"; exe=$3; shift 3
  mkdir -p "$app/Contents/MacOS"
  cp "$dir/Info.plist" "$app/Contents/Info.plist"
  slices=""
  for a in $SWIFT_ARCHS; do swiftc -O -target "$a-apple-macos13.0" "$dir/main.swift" -o "$STAGE/$exe.$a" "$@"; slices="$slices $STAGE/$exe.$a"; done
  lipo -create $slices -output "$app/Contents/MacOS/$exe" && rm -f $slices # one file that runs on both kinds of Mac
}
helper listen HuddleListen HuddleListen -framework Speech -framework AVFoundation
helper keys HuddleKeys HuddleKeys -framework CoreGraphics

# 3. the icon, 4. the app and the disk image
node build/icon.js
HUDDLE_ARCH="$ARCH" npx electron-builder --mac --config electron-builder.config.js --publish never
ls -lh dist/*.dmg
