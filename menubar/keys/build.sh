#!/bin/sh
# Builds HuddleKeys.app (hold Option to talk) next to this script.
set -e
cd "$(dirname "$0")"
APP=HuddleKeys.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp Info.plist "$APP/Contents/Info.plist"
swiftc -O main.swift -o "$APP/Contents/MacOS/HuddleKeys" -framework CoreGraphics
codesign --force --sign - "$APP"
echo "built $(pwd)/$APP"
