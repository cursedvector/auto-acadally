#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="$ROOT_DIR/manifest.json"
KEY_FILE="$ROOT_DIR/key.pem"
DOCS_DIR="$ROOT_DIR/docs"
CRX_OUT="$DOCS_DIR/acadally-quiz-solver.crx"
UPDATES_XML="$DOCS_DIR/updates.xml"

if [[ ! -f "$MANIFEST" ]]; then
  echo "Error: manifest.json not found at $MANIFEST" >&2
  exit 1
fi

if [[ ! -f "$KEY_FILE" ]]; then
  echo "Error: Signing key not found at $KEY_FILE" >&2
  exit 1
fi

# 1. Read version from manifest.json
VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$MANIFEST" | head -n 1)"
if [[ -z "$VERSION" ]]; then
  echo "Error: Could not extract version from manifest.json" >&2
  exit 1
fi
echo "Packing version $VERSION..."

# Locate Chrome executable (Windows Git Bash, macOS, or Linux)
CHROME_BIN=""
for candidate in \
  "/c/Program Files/Google/Chrome/Application/chrome.exe" \
  "/c/Program Files (x86)/Google/Chrome/Application/chrome.exe" \
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  "$(command -v google-chrome 2>/dev/null || true)" \
  "$(command -v chromium 2>/dev/null || true)"; do
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    CHROME_BIN="$candidate"
    break
  fi
done

if [[ -z "$CHROME_BIN" ]]; then
  echo "Error: Chrome executable not found." >&2
  exit 1
fi

# 2. Stage clean extension runtime files (excluding .git, docs, key.pem, scripts)
STAGE_ROOT="$(mktemp -d)"
STAGE_DIR="$STAGE_ROOT/acadally-quiz-solver"
PROFILE_DIR="$STAGE_ROOT/profile"
mkdir -p "$STAGE_DIR" "$PROFILE_DIR" "$DOCS_DIR"

for f in manifest.json background.js content.js popup.html popup.js; do
  cp "$ROOT_DIR/$f" "$STAGE_DIR/"
done
cp -r "$ROOT_DIR/icons" "$STAGE_DIR/icons"

# Convert paths for Windows Chrome when running in Git Bash / MSYS
if command -v cygpath >/dev/null 2>&1; then
  STAGE_DIR_NATIVE="$(cygpath -w "$STAGE_DIR")"
  PROFILE_DIR_NATIVE="$(cygpath -w "$PROFILE_DIR")"
  KEY_FILE_NATIVE="$(cygpath -w "$KEY_FILE")"
else
  STAGE_DIR_NATIVE="$STAGE_DIR"
  PROFILE_DIR_NATIVE="$PROFILE_DIR"
  KEY_FILE_NATIVE="$KEY_FILE"
fi

"$CHROME_BIN" \
  --user-data-dir="$PROFILE_DIR_NATIVE" \
  --pack-extension="$STAGE_DIR_NATIVE" \
  --pack-extension-key="$KEY_FILE_NATIVE" \
  --no-first-run \
  --no-default-browser-check

PACKED_CRX="$STAGE_DIR.crx"
if [[ ! -f "$PACKED_CRX" ]]; then
  rm -rf "$STAGE_ROOT"
  echo "Error: Chrome failed to produce $PACKED_CRX" >&2
  exit 1
fi

mv -f "$PACKED_CRX" "$CRX_OUT"
rm -rf "$STAGE_ROOT"

# 3. Update version attribute on <updatecheck> in docs/updates.xml
if [[ -f "$UPDATES_XML" ]]; then
  sed -i.bak -E "/<updatecheck/s/version='[^']*'/version='$VERSION'/" "$UPDATES_XML"
  rm -f "$UPDATES_XML.bak"
fi

echo "Release ready:"
echo "  CRX: $CRX_OUT"
echo "  XML: $UPDATES_XML (version=$VERSION)"
