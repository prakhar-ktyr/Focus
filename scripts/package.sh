#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
contents=dist/Focus.app/Contents
mkdir -p "$contents/MacOS" "$contents/Resources" dist/Focus.iconset
guard="$contents/Helpers/FocusGuard.app"
mkdir -p "$guard/Contents/MacOS"
swiftc -swift-version 5 -O -target "$(uname -m)-apple-macosx13.0" mac/AppPolicy.swift mac/Guard/main.swift -o "$guard/Contents/MacOS/FocusGuard"
cp mac/Guard/Info.plist "$guard/Contents/Info.plist"
codesign --force --sign - "$guard"
swiftc -parse-as-library -swift-version 5 -O -target "$(uname -m)-apple-macosx13.0" mac/*.swift -o "$contents/MacOS/Focus"
swift scripts/icon.swift dist/Focus.iconset
iconutil -c icns dist/Focus.iconset -o "$contents/Resources/Focus.icns"
cp mac/Info.plist "$contents/Info.plist"
# Start from an empty folder, so files a newer build dropped don't stay in the bundle.
rm -rf "$contents/Resources/extension"
mkdir -p "$contents/Resources/extension"
cp dist/extension/*.{html,js,css,json,png} "$contents/Resources/extension/"
plutil -lint "$contents/Info.plist"
codesign --force --sign - dist/Focus.app
codesign --verify --strict dist/Focus.app
echo "Built dist/Focus.app for $(uname -m)"
