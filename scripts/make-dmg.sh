#!/bin/bash
# Signiert die App ad hoc (ohne Apple-Entwicklerkonto) und packt sie in eine DMG mit Verknüpfung zu „Programme“.
set -euo pipefail
cd "$(dirname "$0")/.."
APP=$(ls -d dist/mac-universal/*.app | head -1)
VERSION=$(node -p "require('./package.json').version")
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Programme"
cp "INSTALLATION.md" "$STAGE/Bitte lesen – Installation.md" 2>/dev/null || true
OUT="dist/Schwaerzen-${VERSION}.dmg"
rm -f "$OUT"
hdiutil create -volname "Schwärzen" -srcfolder "$STAGE" -ov -format UDZO "$OUT"
rm -rf "$STAGE"
echo "DMG: $OUT"
