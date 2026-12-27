#!/bin/sh
# Builds HuddleListen.app (on-device speech helper) next to this script.
set -e
cd "$(dirname "$0")"
APP=HuddleListen.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp Info.plist "$APP/Contents/Info.plist"
swiftc -O main.swift -o "$APP/Contents/MacOS/HuddleListen" -framework Speech -framework AVFoundation
codesign --force --sign - "$APP"
echo "built $(pwd)/$APP"
