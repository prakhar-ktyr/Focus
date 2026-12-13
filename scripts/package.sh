#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
contents=dist/Focus.app/Contents
mkdir -p "$contents/MacOS" "$contents/Resources" dist/Focus.iconset
swiftc -parse-as-library -swift-version 5 -O -target "$(uname -m)-apple-macosx13.0" mac/*.swift -o "$contents/MacOS/Focus"
swift scripts/icon.swift dist/Focus.iconset
iconutil -c icns dist/Focus.iconset -o "$contents/Resources/Focus.icns"
cp mac/Info.plist "$contents/Info.plist"
mkdir -p "$contents/Resources/extension"
cp dist/extension/*.{html,js,css,json,png} "$contents/Resources/extension/"
plutil -lint "$contents/Info.plist"
codesign --force --sign - dist/Focus.app
codesign --verify --strict dist/Focus.app
echo "Built dist/Focus.app for $(uname -m)"
