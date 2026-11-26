#!/usr/bin/env bash
# Packs the CSC413 Lab 4 (HTML5 APIs) submission: Grill Field Companion.
# Usage: npm run pack:field -- <RegNo>      e.g. npm run pack:field -- 2341109
# Output: dist/lab4-field/ (the folder to push to GitHub) and dist/<RegNo>_Lab4_HTML5_Grill.zip
#
# In this repo the page lives in landing/ next to the other Grill pages, so its files carry a
# "field" prefix and the service worker is scoped to field.html only. The lab asks for
# index.html, style.css, app.js, worker.js, manifest.json and service-worker.js at the root,
# so this script copies the files under those names and rewrites the references.
set -euo pipefail

REG="${1:?Pass your registration number, e.g. npm run pack:field -- 2341109}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="$ROOT/landing"
STAGE="$ROOT/dist/lab4-field"
ZIP="$ROOT/dist/${REG}_Lab4_HTML5_Grill.zip"

node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$ROOT/scripts/test-field.mjs" > /dev/null

rm -rf "${STAGE:?}" && mkdir -p "$STAGE/icons" "$STAGE/scripts"
cp "$SITE/field.html"            "$STAGE/index.html"
cp "$SITE/css/field.css"         "$STAGE/style.css"
cp "$SITE/field-sw.js"           "$STAGE/service-worker.js"
cp "$SITE/field-manifest.json"   "$STAGE/manifest.json"
for f in app db geo storage analysis chart worker; do cp "$SITE/js/field-$f.js" "$STAGE/$f.js"; done
cp "$SITE/assets/field-icon-192.png" "$STAGE/icons/icon-192.png"
cp "$SITE/assets/field-icon-512.png" "$STAGE/icons/icon-512.png"
cp "$ROOT/docs/lab4/field-companion.md" "$STAGE/README.md"
sed -e "s#'\.\./landing/js/field-#'../#" "$ROOT/scripts/test-field.mjs" > "$STAGE/scripts/test.mjs"
printf '{ "type": "module" }\n' > "$STAGE/package.json"

# Rewrite references from the repo names to the submission names. Order matters.
for f in "$STAGE"/*.html "$STAGE"/*.js "$STAGE"/*.json "$STAGE"/*.css; do
  sed -i \
    -e "s#scope: './field.html'#scope: './'#g" \
    -e "s#// Scope is this page only, so the Service Worker does not take over the other Grill pages in landing/\.#// Scope is the app folder, so the Service Worker controls the page and every file it loads.#" \
    -e "s#field-sw\.js#service-worker.js#g" \
    -e "s#field-manifest\.json#manifest.json#g" \
    -e "s#assets/field-icon-#icons/icon-#g" \
    -e "s#css/field\.css#style.css#g" \
    -e "s#\./js/field-#./#g" \
    -e "s#js/field-#./#g" \
    -e "s#\./field-\([a-z]*\)\.js#./\1.js#g" \
    -e "s#field\.html#index.html#g" \
    "$f"
done
# The brand link points at the Grill marketing page, which is not in the submission.
sed -i 's|<a class="brand" href="index.html">|<a class="brand" href="#main">|' "$STAGE/index.html"

# Every file the service worker caches must exist, or its install fails.
( cd "$STAGE" && grep -o "'\./[^']*'" service-worker.js | tr -d "'" | while read -r p; do [ -f "$p" ] || { echo "missing from pack: $p" >&2; exit 1; }; done )
if grep -rn "field-\|landing/" "$STAGE"/*.html "$STAGE"/*.js "$STAGE"/*.json > /dev/null; then
  echo "Unrewritten repo paths left:" >&2; grep -rn "field-\|landing/" "$STAGE"/*.html "$STAGE"/*.js "$STAGE"/*.json >&2; exit 1
fi
node "$STAGE/scripts/test.mjs" > /dev/null

rm -f "$ZIP" && (cd "$STAGE" && zip -qr "$ZIP" .)
echo "Wrote $STAGE and $ZIP ($(du -h "$ZIP" | cut -f1))"
