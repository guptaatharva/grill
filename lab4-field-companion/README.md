# Lab 4 · Grill Field Companion (HTML5 APIs)

CSC413-8 · Atharva Gupta · R = 109

An offline-first PWA for **viva day**. An examiner walks between lab rooms and logs each viva at the bench where it happened. Later, the app shows whether their marking **drifted** during the day. Plain HTML, CSS and JavaScript (ES modules). No libraries, no build step.

## 1. The problem

Grill (my course project) is about checking that students understand their own code. On a real viva day one examiner runs 30 to 100 vivas across several rooms, often with weak Wi-Fi in the lab block. Two things go wrong:

1. **Records are lost or written up later from memory.** A score typed into a phone with no signal, or a half-filled form lost when the tab reloads, never reaches the marks sheet.
2. **Marking drifts.** Examiners tend to mark more generously after lunch, or more harshly when tired, without noticing. Students seen at 4 pm are then marked against a different standard from students seen at 9 am.

The Field Companion handles both. Every entry is saved on the device and tagged with time and place, with or without a network. The examiner then gets a **drift alert** when their recent average moves away from how they marked at the start of the day.

## 2. How to run

Service workers, module workers and Geolocation do not work on `file://`, so serve the folder:

```bash
python3 -m http.server 5500
# open http://localhost:5500/  in Chrome or Edge
node scripts/test.mjs        # 9 tests for the rolling statistics (no browser needed)
```

(In the Grill repo the page is `landing/field.html`: run `python3 -m http.server 5500 --directory landing` and open `/field.html`. `npm run pack:field -- <RegNo>` builds this submission folder with the file names below.)

## 3. Personal parameters (R = 109)

| Code | Rule | Calculation | Result in the app |
|---|---|---|---|
| P1 | R mod 3 → worker analysis | 109 = 3 × 36 + **1** → 109 mod 3 = 1 | **Rolling statistics**: moving average, min and max of the viva score over W = 3 + (109 mod 5) = 3 + **4** = **7** vivas, in time order (`analysis.js`) |
| P2 | R mod 4 → canvas visual | 109 = 4 × 27 + **1** → 109 mod 4 = 1 | **Line chart over time**, with the moving average as a second line (`chart.js`) |
| P3 | 5,000 + 100 × (R mod 50) | 109 mod 50 = 9 → 5,000 + 900 | **5,900** test records, written in one transaction |
| P4 | DB `<domain>_<R>`; index on timestamp if R is odd | 109 is odd | Database **`grill_109`**, index **`by_timestamp`**, upgraded to **version 2** |
| P5 | cache `<domain>-<R>-v1`, then `-v2` | | **`grill-109-v1`**, bumped to **`grill-109-v2`** |
| P6 | autosave every 2 + (R mod 4) s | 109 mod 4 = 1 → 2 + 1 | Draft saved every **3 s** and on every input |

## 4. Files

| File | What it does |
|---|---|
| `index.html` | The page: entry form, entries list, analysis and chart, settings |
| `style.css` | Mobile-first CSS: one column on phones, two from 1000 px (Grid). System fonts, so nothing is fetched from the internet |
| `app.js` | Main logic: links the APIs, the forms, the list, the worker runs and the timing |
| `db.js` | My Promise wrapper around IndexedDB (`openDB`, `req`, `done`), CRUD, key-range queries, the v2 migration |
| `geo.js` | `getCurrentPosition` and `watchPosition` wrapped in Promises, one message per error code |
| `storage.js` | Local Storage settings (one JSON key) and the Session Storage draft and tab-only values |
| `analysis.js` | The P1 rolling statistics. No DOM, so the worker and the main thread run the same code |
| `worker.js` | Module worker: reads IndexedDB itself, runs `analysis.js`, posts progress about every 10% |
| `chart.js` | The P2 line chart, drawn by hand on a Canvas 2D context |
| `service-worker.js` | Caches the app shell on install, cache-first fetch, deletes old caches on activate |
| `manifest.json`, `icons/` | PWA manifest (standalone, theme colours, 192 and 512 px icons) |

## 5. Each entry

| Field | Type | Why it exists | Stored in |
|---|---|---|---|
| `id` | auto number | Edit, delete and link a chart point to its record | IndexedDB (key path, autoIncrement) |
| `timestamp` | number (ms) | Rolling statistics need time order; date-range filter | IndexedDB, index `by_timestamp` |
| `lat`, `lng`, `acc` | numbers | Proves which room the viva happened in (audit trail); accuracy says how far to trust that | IndexedDB |
| `locStatus` | `gps` / `manual` / `pending` / `added-later` | An entry is never blocked by a missing fix, but the record says honestly where its location came from. Added in v2 | IndexedDB, index `by_locStatus` (v2) |
| `score` (numeric) | 0 to 100 | What the worker analyses: drift in marking | IndexedDB |
| `outcome` (category) | Pass / Borderline / Re-viva / Copy suspected | Dot colour on the chart; outcome filter; the decision the examiner has to record | IndexedDB, index `by_outcome` (v2) |
| `remarks` (free text) | up to 300 chars | Evidence for the decision. Required for "Copy suspected" | IndexedDB |
| `student` | register number | Who was examined | IndexedDB, index `by_student` |
| `examiner`, `centre` | text | Copied from the settings at save time | IndexedDB |

## 6. Design note

### a. Where each piece of data lives, and why

| Data | API | Why this API and not another |
|---|---|---|
| Viva entries (thousands) | **IndexedDB** | Structured objects, indexes and key-range queries, large capacity, and the worker can read it. Local Storage only holds strings and blocks the page |
| Settings: examiner, centre, window W, drift threshold, pass mark, default outcome, palette | **Local Storage**, one key `grillSettings` holding JSON | Small, must survive closing the browser, and read once at start-up. Not secret (never store passwords here) |
| Half-filled entry form | **Session Storage**, `grillDraft` | Belongs to this tab only: it must survive a refresh, but a new tab must not inherit another viva's half-typed record |
| Entries logged in this tab, list filter | **Session Storage**, `grillTabAdded`, `grillFilter` | Tab-only working state; meaningless in another tab or tomorrow |
| HTML, CSS, JS, manifest, icons | **Cache Storage**, `grill-109-v1` / `-v2` | Request/response pairs the service worker can serve with no network |

### b. Data flow

```mermaid
flowchart LR
  subgraph SW["Service worker + Cache grill-109-v2: everything below loads offline"]
    G["Geolocation<br/>lat, lng, ±acc"] --> F["Entry form<br/>draft → Session Storage every 3 s"]
    F -->|Save| DB[("IndexedDB grill_109<br/>by_timestamp · by_outcome · by_locStatus")]
    DB -->|cursor in time order| W["Web Worker<br/>rolling stats, W = 7"]
    W -->|typed arrays, transferred| C["Canvas line chart<br/>avg, min–max, drift"]
    C -->|click a point: IDBKeyRange.bound| DB
    LS["Local Storage grillSettings"] -->|W, drift, pass mark| W
    LS -->|palette, pass mark| C
  end
```

Remove any one API and something else stops: without Geolocation entries have no room; without Session Storage a reload loses the viva being typed; without IndexedDB the worker has nothing to read; without the worker there is nothing to draw; without the settings the window and threshold are fixed; without the service worker none of it opens in a lab with no signal.

### c. Task 6: the worker reads IndexedDB itself

The page sends the worker only the settings and the date range. The worker opens `grill_109` itself and walks the `by_timestamp` index with a cursor. Why:

- **Rolling statistics need time order**, and the `by_timestamp` index gives it while reading, so nothing is sorted afterwards.
- With 5,900 records, reading them on the main thread and copying them into `postMessage` adds work to the thread we are trying to keep free. The worker's result comes back as typed arrays in the transfer list, so it is moved, not copied.
- A worker cannot read Local Storage, so the settings go **inside the message**.

The "Run on main thread" toggle calls the same `rollingStats()` on the page, so the two runs are a fair comparison.

## 7. The analysis (P1)

For each viva, in time order, within the same day:

- **moving average, min and max** of the last W = 7 scores (W is a setting, default 7 from P1);
- the day's **opening average**: the mean of its first 2W vivas;
- a **90% bootstrap band** of the window mean: the window is resampled 2,000 times with replacement and the 5th and 95th percentiles are kept. A seeded random generator makes the worker and main-thread results identical.

A window is a drift candidate when its average is more than the threshold (default 10 points) away from the opening average **and** the whole 90% band is on that side. A viva is **flagged** only when there are at least W candidates in a row (sustained drift). I tested the rule on generated days: with the first version (any single window past 8 points) every steady day was flagged. With the sustained rule and a 10-point threshold, about 15 to 20% of steady days are flagged, and most days with real drift still are.

The bootstrap is also what makes the run heavy enough to measure: 5,900 windows × 2,000 resamples.

| Run (5,901 entries, headless Chrome on my laptop) | Analyse | Longest gap between frames | Page during run |
|---|---|---|---|
| Web Worker | ≈ 0.94 s | ≈ 17 ms | Responsive: page kept working |
| Main thread | ≈ 0.95 s | ≈ 0.95 s | Frozen: clicks and scrolling waited |

The times are about the same; the difference is that the main-thread run freezes the page. The "Page clock" next to the progress bar is updated by JavaScript on every frame. It keeps ticking during a worker run and stops during a main-thread run. The longest gap is measured with `performance.now()` inside `requestAnimationFrame`.

## 8. How each task is met

| Task | Where |
|---|---|
| 1. PWA | `manifest.json`; `service-worker.js` caches all 12 files, including `worker.js` and every module it imports; `skipWaiting` + `clients.claim`; cache-first fetch, and an uncached navigation offline gets `index.html`; online/offline badge (`navigator.onLine`, `online`/`offline` events) |
| 2. Settings | Seven settings in one JSON key. W, drift and pass mark go into the worker message; palette and pass mark go into the chart. Saving re-runs the analysis or redraws the chart. Validation messages, Reset settings |
| 3. Draft | Saved every 3 s and on every `input`. Restored after refresh ("Draft restored from this tab's session"), cleared after Save. A new tab has no draft. The draft is restored **before** any Geolocation call, and Geolocation only runs when Get location is pressed, so restored coordinates are never overwritten without the examiner asking |
| 4. Geolocation | `enableHighAccuracy: true` (rooms are 20 to 50 m apart, so a coarse fix cannot tell them apart), `timeout: 10000` (a viva slot is about 5 minutes; waiting longer holds up the next student), `maximumAge: 60000` (the examiner sits in one room for several vivas, so a 1-minute-old fix is still the right room). Accuracy shown in metres. Separate messages for codes 1, 2 and 3. Manual latitude/longitude, or save as "location pending"; pending entries get a location later from the Entries list. Start/Stop tracking with `watchPosition` / `clearWatch` |
| 5. IndexedDB | Own wrapper. Add, list (cursor, newest first, 20 at a time), edit, delete, delete all. Date range with `IDBKeyRange.bound` on `by_timestamp`, count with `index.count(range)`, outcome with `IDBKeyRange.only` on `by_outcome`. Clicking the chart lists that point's window with `IDBKeyRange.bound`. v1 → v2 migration in `onupgradeneeded` adds two indexes and fills `locStatus` on old records with a cursor. Generate test data: 5,900 records in one transaction, timed |
| 6. Worker | Separate module worker; progress about every 10%; Cancel calls `terminate()` and the next run makes a new worker; main-thread toggle; timing table |
| 7. Canvas | Axes, labels and a legend drawn on the canvas (so they are in the PNG); outcome-coloured dots; moving average with **lenient drift in red and harsh drift in blue**; min–max band; pass-mark line. `devicePixelRatio` scaling, ResizeObserver redraw. Hover tooltip and click, both hit-tested from the stored plot geometry. Export PNG with `toBlob` |
| 8. Offline | Tested: offline reload loads the app, a new entry saves as "location pending", the worker re-runs and the chart updates. Changing `CACHE` to `grill-109-v2` and reloading leaves only `grill-109-v2` |

**Extra controls and failure paths:** all three Geolocation errors, manual fallback, location pending with "Attach current location" later, watch start/stop, worker cancel, edit/delete/filter/load more, form validation (all problems listed together; "Copy suspected" needs a reason), settings validation and reset, online/offline badge, PNG export, storage use via `navigator.storage.estimate()`, an install button (`beforeinstallprompt`), and a banner if IndexedDB or the service worker fails.

**Beyond the class examples:** the domain-specific **drift alert** from the worker result, the sustained-drift rule with a bootstrap band, the "location pending" queue, the measured page-freeze figure, and the install prompt.

## 9. Bumping the cache (Task 8, and at the viva)

1. In `service-worker.js` change `const CACHE = 'grill-109-v1'` to `'grill-109-v2'`.
2. Reload. The new worker installs, `skipWaiting()` makes it active, and `activate` deletes every `grill-109-*` cache except the new one. `app.js` also calls `registration.update()` on every load, so the change is picked up without "Update on reload".
3. DevTools → Application → Cache storage shows only `grill-109-v2`. The page footer shows the cache name too.

To show the IndexedDB migration from version 1: delete the database in DevTools, set `DB_VERSION = 1` in `db.js`, reload, add an entry, then set it back to 2 and reload. The new indexes appear and the old entry has a `locStatus`.

## 10. Evidence screenshots (report)

Take these from the real Chrome DevTools Application tab:

1. Local Storage `grillSettings`; Session Storage `grillDraft`, `grillTabAdded`, `grillFilter`; IndexedDB `grill_109` version 2 with its four indexes.
2. Service workers: activated. Cache storage: `grill-109-v1`, then only `grill-109-v2`.
3. Network: Offline, page reloaded, a new entry saved ("location pending").
4. Progress bar mid-run, and the timing table with both runs.
5. The Code 1 permission-denied message with the manual fields.
6. The chart with drift highlighted.

## 11. Reflection and AI-use declaration

Both are in the PDF report (sections 6 and 7): five things that broke while building this, with the exact Console messages and the fixes, and the AI tool that was used, the prompts, and what was changed.
