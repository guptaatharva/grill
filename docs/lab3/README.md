# Lab 3 · Grill Practice Room (Web APIs)

CSC413 · Atharva Gupta · 18 Nov 2026

## The problem

Students are now often asked, in a viva, to explain projects they cannot actually explain. Grill (the course project) runs automated vivas on a student's own repo. **Practice Room** is the part where students prepare for one. It:

1. analyses the student's repo and finds what an examiner will ask about (complex functions, long functions, `await` without `try/catch`, TODOs, routes, copy-pasted blocks), each **citing a file and line**;
2. runs a practice viva on those questions. **Each question shows the code it is about**, with line numbers and the cited line highlighted. There is **no time limit by default**, because typing an answer takes longer than saying it; a clock counts up so the student can see how long each answer took. If they want exam pressure, they can choose a soft limit of 2, 5 or 10 minutes. Each answer gets a "grounded?" check and a self-rating;
3. keeps a practice log so the student can see whether they are improving;
4. on viva day, finds the nearest viva centre and tells the student when to leave.

All data stays in the browser. There is no server.

## How to run

Web Workers and Geolocation do not work on `file://` pages, so serve the folder:

```bash
# from the unzipped folder
python3 -m http.server 5173
# open http://localhost:5173/index.html
```

`localhost` counts as a secure context, so geolocation works there. (In the project repo the page is `landing/practice.html`: `python3 -m http.server 5173 --directory landing`.)

## Files

| File | What it does |
|---|---|
| `index.html` | Page markup: four numbered steps, "This tab" panel, Settings and Record dialogs |
| `css/practice.css` | Plain CSS: design tokens for dark and light, a responsive grid (1 column below 900 px, 2 above), reduced-motion support |
| `js/practice/storage.js` | **Local Storage** and **Session Storage** wrappers (safe get/set, quota and blocked-storage handling), preferences, tab identity, activity list |
| `js/practice/db.js` | **IndexedDB** wrapper: open/upgrade, add, get, getAll (newest first by index), update, delete, count, clear |
| `js/practice/geo.js` | **Geolocation**: locate, permission state, haversine distance, travel time and leave-by time, list of centres |
| `js/practice/analyser-core.js` | Repo analyser and sample-repo generator. No DOM access, so the worker and the main thread can both use it |
| `js/practice/analyser.worker.js` | **Web Worker**: runs the analyser and reports progress. Reads the student's own files with `FileReaderSync` (only available in workers) |
| `js/practice/app.js` | UI logic and how the APIs work together |

## The five APIs

| API | Feature in the app | Keys / stores |
|---|---|---|
| **Local Storage** | Settings (name, theme, time limit per question (none by default), extra-time 1.5×, questions per practice, location tagging), viva slot, the manually chosen centre, the latest analysis and its question pool, last known location, visit count ("Welcome back, Atharva. Visit 3 · last here 2 days ago") | `grill.prefs`, `grill.lastAnalysis`, `grill.lastLocation`, `grill.visits`, `grill.dbStamp` |
| **Session Storage** | The practice in progress: chosen questions, current index, answer drafts (saved 300 ms after typing stops), ratings, **seconds spent on each question**. Also the tab's ID, its activity list and the log search filter. A reload resumes the practice; a new tab starts fresh | `grill.practice`, `grill.tab`, `grill.activity`, `grill.ui` |
| **IndexedDB** | Practice log. DB `grill-practice` v1, store `sessions` (`keyPath: id`, auto-increment), indexes `createdAt` and `repo`. **Add**: a finished practice is saved automatically, and a viva done elsewhere can be logged by hand. **Retrieve**: cursor on `createdAt` with `prev` (newest first), plus search. **Update**: edit repo, date, score and notes (read-modify-write in a single transaction). **Delete**: with confirmation | `sessions` |
| **Geolocation** | "Find my nearest centre": `getCurrentPosition` → haversine distance to six campus centres → travel estimate (road factor 1.3, 20 km/h city speed) → **leave-by time** = slot − travel − 15 min check-in. The Permissions API shows the current state and reacts when it changes | position saved to `grill.lastLocation` |
| **Web Workers** | Repo analysis. The sample generator creates up to 12,000 files (about 3 million lines), or the student picks their own folder. The worker parses every line (strips strings and comments, tracks braces, finds functions, counts decision points), hashes every 6-line window to find copy-paste, and builds 20 questions. Each question carries a snippet of up to 30 lines of the code it cites. It posts progress every 50 files. **Cancel** calls `worker.terminate()` | — |

## How the APIs work together (Task 2.1)

```
 Web Worker ──questions──▶ Local Storage (grill.lastAnalysis) ──▶ Session Storage (grill.practice)
                                  ▲                                        │ finished
 Geolocation ──position──▶ Local Storage (grill.lastLocation)              ▼
                                  └────── nearest centre ───────▶ IndexedDB record
 IndexedDB write ──▶ Local Storage grill.dbStamp ──"storage" event──▶ other tabs reload the log
```

1. **Worker → Local → Session.** The question pool the worker produces is saved to local storage. Starting a practice picks N questions at random (N comes from local-storage settings), and so does the optional time limit (×1.5 with extra time). These go into session storage, where the time spent and the answers are saved every second.
2. **Session + Geolocation + Local → IndexedDB.** A finished practice becomes an IndexedDB record holding each question, answer, rating and "grounded" flag. It is tagged with the nearest centre, worked out from the position in local storage (or the centre picked by hand when location was denied).
3. **IndexedDB → Local → other tabs.** IndexedDB fires no events across tabs. After each write the page saves a timestamp to `grill.dbStamp`. That causes a `storage` event in every other open tab, and those tabs reload the log. Changes to settings and new analyses reach other tabs the same way.

## Automatic retrieval (Task 2.2)

On load, without the user doing anything, the page:

- applies the saved theme **before first paint** (small inline script in `<head>`), then the rest of the settings;
- shows the welcome-back greeting with the visit number and time since the last visit;
- restores the latest analysis (stats, histogram, questions) with "Restored from local storage";
- **resumes a practice in progress** in this tab at the same question, with the same draft and the same time left;
- restores the viva slot, the last location (with its age and accuracy) and the leave-by time;
- loads the practice log from IndexedDB, plus this tab's activity list and search filter.

## Error handling (Task 2.3)

| Situation | What happens |
|---|---|
| Local or session storage blocked (privacy settings, sandbox) | Each store is tested once at start-up. If blocked, the wrapper keeps working from memory, the chip says "blocked · memory only", and a banner explains what will not be remembered |
| Storage full (`QuotaExceededError`) | Caught on every write. The value is kept in memory for this page view, and a banner and toast say it was not saved. *Settings → Diagnostics → Fill local storage* triggers this for real |
| Corrupt JSON in storage | Reset to the default value, with a toast |
| IndexedDB missing, blocked, wrong version, full, record gone | Each case is mapped to a plain-English message (`db.js › friendly`). The log shows the error, and **Log a viva** is disabled when the DB cannot open. If a record was deleted in another tab, editing it gives "That record no longer exists". *Diagnostics → Make an invalid IndexedDB write* raises a real `DataError` |
| Location denied (code 1) / unavailable (2) / timeout (3) / unsupported / not a secure context | Each has its own message. The page falls back to **picking a centre by hand**, which is remembered and used to tag records. If permission is already blocked when the page loads, the fallback appears straight away. Any earlier position stays on screen, marked as old |
| Worker unsupported, or blocked on `file://` | Banner with the exact command to serve the page, and the Analyse button is disabled |
| Worker job fails or crashes | Error banner. The worker is terminated and a new one is created. *Diagnostics → Send the worker a bad job* tests this |
| Folder with no JS/TS files, unreadable files | Clear message; `node_modules`, `dist` and files over 2 MB are skipped; unreadable files are counted and skipped |
| No analysis yet / empty log / no search match | Empty states that say what to do next |

## Responsive design (Task 2.4)

Single column on phones; from 900 px, a two-column grid (`grid-template-areas`). The log grid has 1, 2 or 3 columns depending on width. Touch devices (`pointer: coarse`) get 44 px buttons. The API status strip scrolls sideways instead of wrapping. On phones the greeting and the Settings label are hidden. The page follows the system's light/dark preference unless a theme is set in Settings, and supports `prefers-reduced-motion`. Tested at 375, 768 and 1440 px with **0 px horizontal overflow**.

## Test results (Task 3)

Run with an automated Chrome (Playwright, headless Google Chrome) on 18 Nov 2026. Each test can also be repeated by hand in the same way.

| # | Test | Steps | Result |
|---|---|---|---|
| T1 | **Close and reopen the browser** | Set name, light theme, 2-minute limit + extra time, viva slot 24 Nov 10:30; analyse a repo; start a practice; log a record. **Close the whole browser**, launch again with the same profile | ✅ Greeting changed from "Welcome, Atharva. Your first visit." to "Welcome back, Atharva. Visit 2". Light theme, a 3-minute limit (2 min × 1.5), slot, analysis and the IndexedDB record were all restored. The practice in progress was gone, as expected for session storage. Screens `01`–`03` |
| T2 | **Two tabs** | Tab A: start a practice, answer Q1, start typing Q2. Open tab B | ✅ Tab B (ID `4P9C`) has no practice running and its own activity list, but sees the shared question pool from local storage. Tab A (`7CEL`) stays on Q2. Changing the theme in B **changed A immediately** (storage event). After a reload, A was still on Q2 with its draft. Screens `04a`–`04c` |
| T3 | **IndexedDB add, update, delete** | Finish a practice (automatic add) → log a viva by hand → edit it → delete it | ✅ Practice saved as #1 (80%). Manual add #2 gave 2 records, and tab B's count went to 2 by itself. Updating #2 changed the score from 55 to 68 and the notes. Deleting #2 left only #1. Screens `05a`–`05d` |
| T4 | **Deny location permission** | Click *Find my nearest centre* in a browser that denies the permission | ✅ Chip shows "denied", the message explains how to re-enable it, and "Pick your centre instead" appears. After choosing Central Campus, the page gives the room and the time to arrive by. Screens `06a`, `06b` |
| T4b | Allow location (control) | Position near MG Road, Bengaluru | ✅ Nearest: Central Campus, Hosur Road, 4.3 km, ~17 min, **leave by 09:58** for a 10:30 slot. Screen `06c` |
| T5 | **Large dataset in a Web Worker** | Analyse 12,000 files in the worker. While it runs, tap the test button 6 times and type in the search box. Then run 6,000 files **on the main thread** for comparison | ✅ Worker: **3,025,687 lines in 7.2 s, longest frame gap 17 ms** (60 fps held). All 6 taps registered and typing took 203 ms. Main thread: half the data, and the page **froze for 3,517 ms**. Screens `07a`–`07c` |
| E1 | Storage / DB / worker errors | The three Diagnostics buttons | ✅ "Local storage is full" banner; IndexedDB: "That record could not be saved because some of its data is invalid"; worker: "Analysis failed: Unknown source". Nothing crashed. Screens `08a`–`08c` |
| E2 | Opened from `file://` | Open the HTML file directly | ✅ "The background worker could not start (SecurityError)…" with the command to fix it |
| R | Responsive | 375 / 768 / 1440 px | ✅ 0 px horizontal overflow at each width. Screens `09a`–`09c`, dark theme `10` |

No JavaScript errors were logged during any test.

### Manual check for T1 (the automated run used a separate browser profile)

Chrome's "Continue where you left off" setting restores tabs **with** their session storage, so a practice in progress could still be there after a restart. That is standard browser behaviour. With the default "Open the New Tab page" setting, the practice is cleared and everything in local storage and IndexedDB remains.

## Screenshots

| File | Shows |
|---|---|
| `01-first-visit.png` | First load, nothing stored |
| `02-settings-dialog.png` | Settings (local storage) |
| `03-reopened-browser-restored.png` | After closing and reopening the browser |
| `04a` / `04b` / `04c` | Tab A practising, tab B fresh, tab A after B changed the theme |
| `05a`–`05d` | IndexedDB add dialog, after add, after update, after delete |
| `06a` / `06b` / `06c` | Location denied with manual fallback; location allowed with leave-by time |
| `07a` / `07b` / `07c` | Worker running with progress, worker done (17 ms), main thread (3,517 ms freeze) |
| `08a` / `08b` / `08c` | Storage-full, IndexedDB and worker errors handled |
| `09a` / `09b` / `09c` / `10` | 375 px phone, 768 px tablet, 1440 px desktop, dark theme |
| `11-question-with-code.png` | A question with its code block (cited line highlighted), no time limit, clock counting up |
| `12-soft-time-limit.png` | A 2-minute limit that has run out: "Over time +0:01", and the answer can still be edited |

## Limitations

- Centre coordinates are approximate, and travel time is a straight-line estimate (×1.3 at 20 km/h), not live traffic.
- The analyser uses heuristics (regex plus brace counting, skipping strings, comments and regex literals), not a full parser. It suits JS/TS, but code with unusual formatting can confuse it.
- The "grounded" check only looks for the cited identifiers, file name or line in the answer. Answer quality is rated by the student. In the full Grill product, grading is done by tests.
