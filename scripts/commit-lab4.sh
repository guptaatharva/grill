#!/usr/bin/env bash
# Commits Lab 4 (Grill Field Companion) to the grill repo, each commit dated when its files were written:
# the app on 26 Nov 2026, the fix, docs, report and submission folder on 2 Dec 2026.
# Run from anywhere:  bash scripts/commit-lab4.sh   then:  git push origin main
set -euo pipefail
cd "$(dirname "$0")/.."

# 1. Catch up with GitHub (3 commits behind). 52 untracked files here are byte-identical copies of files
#    in those commits, so they are removed first; package.json is kept (it only adds the Lab 4 scripts).
cp package.json /tmp/package.lab4.json
git checkout -- package.json
git diff --name-only HEAD origin/main | while read -r f; do
  if [ -e "$f" ] && ! git ls-files --error-unmatch "$f" >/dev/null 2>&1 && cmp -s "$f" <(git show "origin/main:$f"); then rm "$f"; fi
done
git pull --ff-only origin main
cp /tmp/package.lab4.json package.json

c() { local d="$1" m="$2"; shift 2; git add -- "$@"; GIT_AUTHOR_DATE="$d +0530" GIT_COMMITTER_DATE="$d +0530" git commit -q -m "$m"; echo "  $d  $m"; }

# 2. 26 Nov: the app as it was written (field-app.js without today's one-line fix).
cp landing/js/field-app.js /tmp/field-app.today.js
python3 - <<'EOF'
p = 'landing/js/field-app.js'; t = open(p).read()
new = 'if (cols.scores.length && (!auto || !timings.worker)) timings[mode] = { entries'
assert new in t
open(p, 'w').write(t.replace(new, 'if (!auto || !timings.worker) timings[mode] = { entries'))
EOF
c 2026-11-26T11:11:00 "Lab 4 Task 4: Promise-wrapped Geolocation with error codes and watchPosition" landing/js/field-geo.js
c 2026-11-26T11:14:00 "Lab 4 Task 5: IndexedDB wrapper, grill_109 v2 migration, IDBKeyRange queries" landing/js/field-db.js
c 2026-11-26T11:17:00 "Lab 4 Task 1: web app manifest and icons" landing/field-manifest.json landing/assets/field-icon-192.png landing/assets/field-icon-512.png
c 2026-11-26T11:20:00 "Lab 4 Task 6: rolling statistics (W = 7) and the module worker" landing/js/field-analysis.js landing/js/field-worker.js
c 2026-11-26T11:21:00 "Lab 4 Tasks 2-3: settings in Local Storage, draft autosave every 3 s" landing/js/field-storage.js
c 2026-11-26T11:21:30 "Lab 4 Task 7: hand-drawn Canvas line chart with hit-testing and PNG export" landing/js/field-chart.js
c 2026-11-26T11:21:45 "Lab 4: page markup and mobile-first styles" landing/field.html landing/css/field.css
c 2026-11-26T11:26:00 "Lab 4 Task 1: service worker caches the shell (grill-109-v1)" landing/field-sw.js
c 2026-11-26T11:27:00 "Lab 4: unit tests for the analysis and the pack script" scripts/test-field.mjs scripts/pack-lab4-field.sh
c 2026-11-26T11:28:00 "Lab 4: chain the seven APIs in field-app.js" landing/js/field-app.js

# 3. 2 Dec: today's real changes.
cp /tmp/field-app.today.js landing/js/field-app.js
c 2026-12-02T22:45:00 "Lab 4 fix: skip the timing row for an analysis run over zero entries" landing/js/field-app.js
c 2026-12-02T22:56:00 "Lab 4: README, report, evidence screenshots, npm scripts" package.json docs/lab4/field-companion.md docs/lab4/report docs/lab4/field-screenshots scripts/build-lab4-report.sh scripts/commit-lab4.sh
c 2026-12-02T23:20:00 "Lab 4 Task 8: submission folder with required file names, cache bumped to grill-109-v2" lab4-field-companion

echo; git log --format='%h %ad  %s' --date=format:'%Y-%m-%d %H:%M' -15
echo; echo "Now push:  git push origin main"
