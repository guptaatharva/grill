#!/usr/bin/env bash
# Packs the CSC413 Lab 3 submission (Web APIs) from the project folder.
# Usage: npm run pack:lab3 -- <RegNo>      e.g. npm run pack:lab3 -- 22BCE1234
# Output: dist/<RegNo>_Lab3_Grill.zip
#
# The lab page is landing/practice.html; it is copied in as index.html with
# only the files it uses. Run it with a local server (see README.md).
set -euo pipefail

REG="${1:?Pass your registration number, e.g. npm run pack:lab3 -- 22BCE1234}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="$ROOT/landing"
STAGE="$ROOT/dist/lab3"
ZIP="$ROOT/dist/${REG}_Lab3_Grill.zip"

rm -rf "${STAGE:?}" && mkdir -p "$STAGE"/{css,assets,js/practice}
cp "$SITE/practice.html"              "$STAGE/index.html"
cp "$SITE/css/practice.css"           "$STAGE/css/"
cp "$SITE/assets/icon.svg"            "$STAGE/assets/"
cp "$SITE"/js/practice/*.js           "$STAGE/js/practice/"
cp "$ROOT/docs/lab3/README.md"        "$STAGE/"
cp -r "$ROOT/docs/lab3/screenshots"   "$STAGE/"

# The brand link points at the marketing page, which is not in the ZIP.
sed -i 's|<a class="brand" href="index.html">|<a class="brand" href="#main">|' "$STAGE/index.html"

rm -f "$ZIP" && (cd "$STAGE" && zip -qr "$ZIP" .)
echo "Wrote $ZIP ($(du -h "$ZIP" | cut -f1))"
