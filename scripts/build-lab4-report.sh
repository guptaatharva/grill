#!/usr/bin/env bash
# Builds the Lab 4 PDF report from docs/lab4/report/report.html with headless Chrome.
# Usage: bash scripts/build-lab4-report.sh https://github.com/<you>/<repo>
set -euo pipefail
REPO="${1:?Pass the GitHub repository URL}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$ROOT/docs/lab4/report"
OUT="$ROOT/dist/2341109_Lab4_Report.pdf"
TMP="$DIR/.build.html"
sed "s#REPO_URL#$REPO#g" "$DIR/report.html" > "$TMP"
for f in a1-local-storage a2-session-storage a3-indexeddb-v2 b1-sw-activated b2-cache-v1 b3-cache-v2; do
  [ -f "$ROOT/docs/lab4/field-screenshots/$f.png" ] || echo "WARNING: missing screenshot docs/lab4/field-screenshots/$f.png" >&2
done
grep -q "PROMPTS_HERE\|CHANGES_HERE" "$TMP" && echo "WARNING: fill in PROMPTS_HERE and CHANGES_HERE in report.html (section 7)" >&2
google-chrome --headless=new --disable-gpu --no-pdf-header-footer --virtual-time-budget=4000 --print-to-pdf="$OUT" "file://$TMP" 2>/dev/null
rm -f "$TMP"
echo "Wrote $OUT"
