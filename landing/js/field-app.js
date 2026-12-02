// Grill Field Companion · main page logic.
// The chain: Geolocation fills the form -> Session Storage protects the draft -> IndexedDB stores the entry ->
// the Web Worker analyses the stored entries -> Canvas draws the result. Local Storage settings shape both
// the analysis (W, drift, pass mark go into the worker message) and the drawing (palette, pass mark).
// The Service Worker caches every file, so the whole chain runs offline.

import * as db from './field-db.js';
import * as geo from './field-geo.js';
import * as st from './field-storage.js';
import { rollingStats, OUTCOMES } from './field-analysis.js';
import { LineChart } from './field-chart.js';

const $ = (id) => document.getElementById(id);
const PAGE = 20;
const DEFAULT_CENTRE = { lat: 12.9346, lng: 77.6061 }; // used for test data only when no location is known

let settings = st.loadSettings();
let loc = null;          // { lat, lng, acc, status: 'gps' | 'manual' | 'pending' }
let lastFix = null;      // last successful Geolocation fix
let editing = null;      // the entry being edited, or null
let filter = st.loadFilter();
let offset = 0;
let stopTracking = null;
let draftSavedAt = 0;

// ---------------------------------------------------------------- helpers
const fmtWhen = (ts) => { const d = new Date(ts); return `${d.getDate()} ${d.toLocaleString([], { month: 'short' })}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
const nf = new Intl.NumberFormat();
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function banner(html, kind = '') {
  const div = document.createElement('div');
  div.className = `banner ${kind}`;
  div.innerHTML = `<span class="grow">${html}</span>`;
  const close = document.createElement('button');
  close.className = 'btn btn-ghost btn-s'; close.type = 'button'; close.textContent = 'Dismiss';
  close.onclick = () => div.remove();
  div.append(close);
  $('banners').append(div);
  return div;
}

function dayStart(iso) { if (!iso) return null; const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).getTime(); }
function dayEnd(iso) { const s = dayStart(iso); return s == null ? null : s + 86400000 - 1; }
function currentRange() { return db.timeRange(dayStart(filter.from), dayEnd(filter.to)); }

// ================================================================ Task 1: Service Worker + online badge
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) { $('sw-state').textContent = 'not supported'; return; }
  try {
    // Scope is this page only, so the Service Worker does not take over the other Grill pages in landing/.
    const reg = await navigator.serviceWorker.register('field-sw.js', { scope: './field.html' });
    reg.update().catch(() => {}); // check for a bumped cache version on every load (fails quietly offline)
    const show = () => {
      const w = reg.active || reg.waiting || reg.installing;
      $('sw-state').textContent = w ? `${w.state}${navigator.serviceWorker.controller ? ', controlling this page' : ''}` : 'none';
      showCacheName();
    };
    show();
    for (const w of [reg.installing, reg.waiting]) w?.addEventListener('statechange', show);
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', show));
    navigator.serviceWorker.addEventListener('controllerchange', show);
  } catch (err) {
    $('sw-state').textContent = 'failed';
    banner(`The service worker did not register, so the app will not work offline: ${err.message}`, 'bad');
  }
}

async function showCacheName() {
  if (!('caches' in self)) { $('cache-name').textContent = 'not supported'; return; }
  const keys = (await caches.keys()).filter((k) => k.startsWith('grill-109-'));
  $('cache-name').textContent = keys.join(', ') || 'not yet cached';
}

function updateNetBadge() {
  const on = navigator.onLine;
  $('net-badge').textContent = on ? 'Online' : 'Offline';
  $('net-badge').classList.toggle('offline', !on);
}

async function showStorageUse() {
  if (!navigator.storage?.estimate) { $('storage-use').textContent = 'not reported'; return; }
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  const mb = (b) => (b / 1048576 >= 1024 ? `${(b / 1073741824).toFixed(1)} GB` : `${(b / 1048576).toFixed(1)} MB`);
  $('storage-use').textContent = `${mb(usage)} of ${mb(quota)}`;
}

// Install prompt (Chrome / Edge): keep the event and show our own button.
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('install-btn').hidden = false; });
window.addEventListener('appinstalled', () => { $('install-btn').hidden = true; banner('Installed. Open Grill Field from your home screen or app list.'); });

// ================================================================ Task 2: settings (Local Storage)
function fillSettingsForm() {
  $('s-examiner').value = settings.examiner; $('s-centre').value = settings.centre;
  $('s-window').value = settings.window; $('s-drift').value = settings.drift; $('s-pass').value = settings.passMark;
  $('s-outcome').value = settings.defaultOutcome; $('s-palette').value = settings.palette;
}

function applySettings() {
  const who = [settings.examiner, settings.centre].filter(Boolean).join(' · ');
  $('who').textContent = who ? `Examiner: ${who}` : '';
  $('an-params').textContent = `(W = ${settings.window} vivas, alert at ±${settings.drift} points)`;
  chart.setSettings(settings);
}

function showErrors(listEl, errors) {
  listEl.replaceChildren(...errors.map((m) => Object.assign(document.createElement('li'), { textContent: m })));
  listEl.hidden = errors.length === 0;
}

$('settings-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const before = settings;
  const { settings: next, errors } = st.validateSettings({
    examiner: $('s-examiner').value, centre: $('s-centre').value, window: $('s-window').value,
    drift: $('s-drift').value, passMark: $('s-pass').value, defaultOutcome: $('s-outcome').value, palette: $('s-palette').value,
  });
  showErrors($('settings-errors'), errors);
  if (errors.length) { $('settings-msg').textContent = 'Not saved.'; return; }
  try { st.saveSettings(next); } catch (err) { $('settings-msg').textContent = `Could not save: ${err.message}`; return; }
  settings = next;
  applySettings();
  const rerun = before.window !== next.window || before.drift !== next.drift || before.passMark !== next.passMark;
  $('settings-msg').textContent = rerun ? `Saved. Re-running the analysis with W = ${next.window}, drift ±${next.drift}.` : 'Saved. Chart redrawn.';
  if (rerun) scheduleRun(0);
});

$('reset-settings').addEventListener('click', () => {
  settings = st.resetSettings();
  fillSettingsForm(); applySettings(); showErrors($('settings-errors'), []);
  $('settings-msg').textContent = 'Settings reset to the defaults (W = 7, drift ±10, pass 40).';
  scheduleRun(0);
});

// ================================================================ Task 3: draft (Session Storage)
const form = $('entry-form');

function formIsEmpty() {
  return !$('student').value && !$('score').value && !$('remarks').value && !loc && !editing && $('outcome').value === settings.defaultOutcome;
}

function saveDraftNow() {
  if (formIsEmpty()) { st.clearDraft(); draftSavedAt = 0; renderDraftNote(); return; }
  const ok = st.saveDraft({
    student: $('student').value, score: $('score').value, outcome: $('outcome').value, remarks: $('remarks').value,
    lat: $('lat').value, lng: $('lng').value, manual: !$('manual-fields').hidden, loc, editingId: editing?.id ?? null,
  });
  draftSavedAt = ok ? Date.now() : -1;
  renderDraftNote();
}

function renderDraftNote(restored = false) {
  const note = $('draft-note');
  if (restored) note.textContent = 'Draft restored from this tab\'s session';
  else if (draftSavedAt === -1) note.textContent = 'Draft could not be saved (Session Storage blocked or full)';
  else if (!draftSavedAt) note.textContent = 'No draft';
  else note.textContent = `Draft autosaved ${Math.round((Date.now() - draftSavedAt) / 1000)} s ago`;
}

async function restoreDraft() {
  const d = st.loadDraft();
  if (!d) return;
  if (d.editingId != null) {
    try { editing = await db.getEntry(d.editingId) || null; } catch { editing = null; }
    if (editing) { $('form-mode').textContent = `Editing #${editing.id}`; $('save-btn').textContent = 'Save changes'; $('cancel-edit').hidden = false; }
  }
  $('student').value = d.student || ''; $('score').value = d.score || ''; $('outcome').value = d.outcome || settings.defaultOutcome;
  $('remarks').value = d.remarks || ''; $('lat').value = d.lat || ''; $('lng').value = d.lng || '';
  $('manual-fields').hidden = !d.manual;
  // The draft is restored BEFORE any Geolocation call, and Geolocation only runs when the examiner presses
  // Get location. So the restored coordinates are never overwritten without the examiner asking.
  setLoc(d.loc || null);
  renderDraftNote(true);
}

form.addEventListener('input', saveDraftNow);           // every change
setInterval(() => { if (!formIsEmpty()) saveDraftNow(); else renderDraftNote(); }, st.AUTOSAVE_MS); // P6: every 3 s

function renderTabCount() { $('tab-added').textContent = st.tabAdded(); }

// ================================================================ Task 4: Geolocation
function setLoc(next) {
  loc = next;
  const input = $('loc-display');
  if (!loc) { input.value = ''; $('loc-label').textContent = 'Location'; return; }
  if (loc.status === 'pending') { input.value = 'Location pending'; $('loc-label').textContent = 'Location'; return; }
  input.value = `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
  $('loc-label').textContent = loc.status === 'gps' ? `Location (±${loc.acc} m)` : 'Location (typed)';
}

function geoMessage(text, cls) {
  const m = $('geo-msg');
  m.textContent = text; m.className = `msg ${cls}`; m.hidden = !text;
}

$('get-loc').addEventListener('click', async () => {
  const btn = $('get-loc');
  btn.disabled = true; btn.textContent = 'Locating…';
  try {
    const p = await geo.getPosition();
    lastFix = p;
    setLoc({ ...p, status: 'gps' });
    $('manual-fields').hidden = true;
    geoMessage(`Location captured, accurate to ±${p.acc} m.${p.acc > 100 ? ' That is too coarse to tell rooms apart: a lab PC usually reports hundreds of metres.' : ''}`, 'ok');
    refreshPending();
  } catch (err) {
    setLoc({ status: 'pending' });
    $('manual-fields').hidden = false;
    geoMessage(err.message, `code-${err.code ?? 0}`);
  } finally {
    btn.disabled = false; btn.textContent = 'Get location';
    saveDraftNow();
  }
});

$('track-btn').addEventListener('click', () => {
  const btn = $('track-btn');
  if (stopTracking) {
    stopTracking(); stopTracking = null;
    btn.textContent = 'Start tracking'; btn.setAttribute('aria-pressed', 'false');
    geoMessage('Tracking stopped (clearWatch).', 'ok');
    return;
  }
  btn.textContent = 'Stop tracking'; btn.setAttribute('aria-pressed', 'true');
  geoMessage('Tracking with watchPosition…', 'code-0');
  stopTracking = geo.watch(
    (p) => { lastFix = p; setLoc({ ...p, status: 'gps' }); geoMessage(`Tracking: ±${p.acc} m, updated ${new Date(p.at).toLocaleTimeString()}.`, 'ok'); saveDraftNow(); },
    (err) => { geoMessage(err.message, `code-${err.code ?? 0}`); $('manual-fields').hidden = false; },
  );
});

$('manual-btn').addEventListener('click', () => { $('manual-fields').hidden = false; $('lat').focus(); });
$('pending-btn').addEventListener('click', () => {
  setLoc({ status: 'pending' });
  geoMessage('This entry will be saved as "location pending". Attach a location later from the Entries list.', 'code-0');
  saveDraftNow();
});

function readManual() {
  const lat = Number($('lat').value), lng = Number($('lng').value);
  if ($('lat').value === '' && $('lng').value === '') return null;
  const errors = [];
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || $('lat').value === '') errors.push('Latitude must be a number from -90 to 90.');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180 || $('lng').value === '') errors.push('Longitude must be a number from -180 to 180.');
  return errors.length ? { errors } : { lat, lng };
}
for (const id of ['lat', 'lng']) {
  $(id).addEventListener('input', () => {
    const m = readManual();
    if (m && !m.errors) setLoc({ lat: m.lat, lng: m.lng, acc: null, status: 'manual' });
  });
}

// ================================================================ Task 5: IndexedDB CRUD from the form and list
function validateEntry() {
  const errors = [];
  const student = $('student').value.trim();
  const scoreRaw = $('score').value.trim();
  const score = Number(scoreRaw);
  const outcome = $('outcome').value;
  const remarks = $('remarks').value.trim();
  const mark = (id, bad) => $(id).setAttribute('aria-invalid', bad ? 'true' : 'false');
  mark('student', !/^\d{4,12}$/.test(student));
  if (!/^\d{4,12}$/.test(student)) errors.push('Student register number: 4 to 12 digits.');
  const badScore = scoreRaw === '' || !Number.isInteger(score) || score < 0 || score > 100;
  mark('score', badScore);
  if (badScore) errors.push('Viva score: a whole number from 0 to 100.');
  if (!OUTCOMES.includes(outcome)) errors.push('Choose an outcome.');
  if (remarks.length > 300) errors.push('Remarks: at most 300 characters.');
  if (outcome === 'Copy suspected' && remarks.length < 10) errors.push('"Copy suspected" needs a remark of at least 10 characters saying why.');
  if (!$('manual-fields').hidden) {
    const m = readManual();
    if (m?.errors) errors.push(...m.errors);
  }
  return { errors, student, score, outcome, remarks };
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = validateEntry();
  showErrors($('form-errors'), v.errors);
  if (v.errors.length) return;
  // Never block the examiner: no location yet means "location pending".
  const where = loc && loc.status !== 'pending' ? loc : { status: 'pending' };
  const entry = {
    ...(editing || {}),
    timestamp: editing ? editing.timestamp : Date.now(),
    student: v.student, score: v.score, outcome: v.outcome, remarks: v.remarks,
    lat: where.lat ?? null, lng: where.lng ?? null, acc: where.acc ?? null, locStatus: where.status,
    examiner: settings.examiner, centre: settings.centre,
  };
  try {
    if (editing) {
      await db.updateEntry(entry);
      $('save-status').textContent = `Entry #${entry.id} updated in IndexedDB.`;
    } else {
      const id = await db.addEntry(entry);
      st.bumpTabAdded(); renderTabCount();
      $('save-status').textContent = `Saved to IndexedDB as #${id}${where.status === 'pending' ? ' (location pending)' : ''}.${navigator.onLine ? '' : ' You are offline: it is stored on this device.'}`;
    }
    $('save-status').classList.remove('bad');
    resetForm();
    await refreshAfterChange();
  } catch (err) {
    $('save-status').textContent = `Not saved: ${err.message}`;
    $('save-status').classList.add('bad');
  }
});

function resetForm() {
  form.reset();
  editing = null;
  $('outcome').value = settings.defaultOutcome;
  $('manual-fields').hidden = true;
  $('form-mode').textContent = 'New entry'; $('save-btn').textContent = 'Save entry'; $('cancel-edit').hidden = true;
  for (const id of ['student', 'score']) $(id).removeAttribute('aria-invalid');
  showErrors($('form-errors'), []);
  geoMessage('', '');
  // Keep a live GPS fix for the next viva in the same room, but not a typed or pending one.
  setLoc(stopTracking && lastFix ? { ...lastFix, status: 'gps' } : null);
  st.clearDraft(); draftSavedAt = 0; renderDraftNote();
}

$('clear-form').addEventListener('click', () => { resetForm(); $('save-status').textContent = ''; });
$('cancel-edit').addEventListener('click', () => { resetForm(); $('save-status').textContent = 'Edit cancelled.'; });

function startEdit(entry) {
  editing = entry;
  $('student').value = entry.student; $('score').value = entry.score; $('outcome').value = entry.outcome; $('remarks').value = entry.remarks || '';
  setLoc(entry.lat != null ? { lat: entry.lat, lng: entry.lng, acc: entry.acc, status: entry.locStatus === 'manual' ? 'manual' : 'gps' } : { status: 'pending' });
  $('form-mode').textContent = `Editing #${entry.id}`; $('save-btn').textContent = 'Save changes'; $('cancel-edit').hidden = false;
  saveDraftNow();
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('student').focus({ preventScroll: true });
}

function locCell(e) {
  if (e.locStatus === 'pending' || e.lat == null) return { text: 'pending', cls: 'loc-pending' };
  if (e.locStatus === 'manual') return { text: 'typed', cls: '' };
  if (e.locStatus === 'added-later') return { text: 'added later', cls: '' };
  return { text: `±${e.acc ?? '?'} m`, cls: '' };
}

function renderRows(entries, append, highlightId = null) {
  const tbody = $('rows');
  if (!append) tbody.replaceChildren();
  for (const e of entries) {
    const tr = document.createElement('tr');
    if (e.id === highlightId) tr.className = 'highlight';
    const cells = [String(e.id), fmtWhen(e.timestamp), e.student, String(e.score)];
    for (const text of cells) tr.append(Object.assign(document.createElement('td'), { textContent: text }));
    const out = document.createElement('td');
    out.append(Object.assign(document.createElement('span'), { className: `out out-${e.outcome.split(' ')[0]}`, textContent: e.outcome, title: e.remarks || '' }));
    tr.append(out);
    const lc = locCell(e);
    tr.append(Object.assign(document.createElement('td'), { textContent: lc.text, className: lc.cls }));
    const act = document.createElement('td'); act.className = 'actions';
    const edit = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-outline btn-s', textContent: 'Edit' });
    edit.onclick = async () => startEdit(await db.getEntry(e.id));
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-danger-outline btn-s', textContent: 'Delete' });
    del.onclick = async () => {
      if (!confirm(`Delete entry #${e.id} (${e.student}, score ${e.score})? This cannot be undone.`)) return;
      try { await db.deleteEntry(e.id); if (editing?.id === e.id) resetForm(); await refreshAfterChange(); }
      catch (err) { banner(`Could not delete #${e.id}: ${err.message}`, 'bad'); }
    };
    act.append(edit, ' ', del);
    tr.append(act);
    tbody.append(tr);
  }
}

async function refreshList(reset = true) {
  if (reset) offset = 0;
  const range = currentRange();
  const [rows, matched, total] = await Promise.all([
    db.listPage({ range, outcome: filter.outcome, limit: PAGE, offset }),
    db.countWhere(range, filter.outcome),
    db.countBy(null, null),
  ]);
  renderRows(rows, !reset);
  offset += rows.length;
  $('total-count').textContent = nf.format(total);
  $('list-empty').hidden = matched > 0;
  $('load-more').hidden = offset >= matched;
  const parts = [];
  if (filter.from || filter.to) parts.push(`dates ${filter.from || '…'} to ${filter.to || '…'} (by_timestamp index, IDBKeyRange)`);
  if (filter.outcome) parts.push(`outcome "${filter.outcome}"${range ? '' : ' (by_outcome index, IDBKeyRange.only)'}`);
  $('filter-info').textContent = parts.length
    ? `${nf.format(matched)} of ${nf.format(total)} entries match ${parts.join(' and ')}. Newest first. The chart analyses the same date range.`
    : `Showing newest first (cursor on by_timestamp, ${PAGE} at a time).`;
}

$('load-more').addEventListener('click', () => refreshList(false));

function fillFilterForm() { $('f-from').value = filter.from; $('f-to').value = filter.to; $('f-outcome').value = filter.outcome; }

$('filter-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const next = { from: $('f-from').value, to: $('f-to').value, outcome: $('f-outcome').value };
  if (next.from && next.to && next.from > next.to) { $('filter-info').textContent = '"From" is after "To": swap the dates.'; return; }
  const datesChanged = next.from !== filter.from || next.to !== filter.to;
  filter = next; st.saveFilter(filter); // tab-only value: the filter survives a refresh of this tab
  await refreshList();
  if (datesChanged) scheduleRun(0);
});
$('f-clear').addEventListener('click', async () => {
  const hadDates = filter.from || filter.to;
  filter = { from: '', to: '', outcome: '' }; st.saveFilter(filter); fillFilterForm();
  await refreshList();
  if (hadDates) scheduleRun(0);
});

// Pending locations: an offline queue for location. When a fix is available, attach it to them.
async function refreshPending() {
  const pending = await db.pendingLocations();
  $('pending-box').hidden = pending.length === 0;
  $('pending-text').textContent = `${pending.length} ${pending.length === 1 ? 'entry is' : 'entries are'} waiting for a location.`;
  return pending;
}
$('attach-loc').addEventListener('click', async () => {
  const btn = $('attach-loc');
  btn.disabled = true;
  try {
    const p = await geo.getPosition();
    lastFix = p;
    const pending = await db.pendingLocations();
    await db.putMany(pending.map((e) => ({ ...e, lat: p.lat, lng: p.lng, acc: p.acc, locStatus: 'added-later' })));
    $('pending-text').textContent = `Location (±${p.acc} m) attached to ${pending.length} entries.`;
    await refreshList(); await refreshPending();
  } catch (err) {
    $('pending-text').textContent = err.message;
  } finally { btn.disabled = false; }
});

async function refreshAfterChange() {
  await Promise.all([refreshList(), refreshPending()]);
  showStorageUse();
  scheduleRun(0); // the worker re-runs whenever the entries change
}

// Test data: P3 = 5,000 + 100 x (109 mod 50) = 5,000 + 100 x 9 = 5,900 vivas, around the real location.
const REMARKS = {
  'Pass': ['Explained the retry loop clearly', 'Good answer on async error handling', 'Traced the request end to end', 'Knew why the index exists', 'Confident on the change request'],
  'Borderline': ['Hesitant on try/catch placement', 'Needed hints on the event loop', 'Could not say why the cache is versioned', 'Partly explained the reducer'],
  'Re-viva': ['Could not explain own fetch wrapper', 'Did not know where state is stored', 'Change request failed, no idea why'],
  'Copy suspected': ['Answer matches another student word for word', 'Code style differs from the rest of the repo', 'Could not name any function in the file'],
};

async function centreForTestData() {
  if (lastFix) return { ...lastFix, how: `your last location (±${lastFix.acc} m)` };
  try { const p = await geo.getPosition({ enableHighAccuracy: false, timeout: 6000, maximumAge: 600000 }); lastFix = p; return { ...p, how: `your current location (±${p.acc} m)` }; }
  catch { /* fall through */ }
  const m = readManual();
  if (m && !m.errors) return { ...m, how: 'the typed coordinates' };
  return { ...DEFAULT_CENTRE, how: 'the default campus point (location unavailable)' };
}

function makeTestData(n, centre) {
  const out = [];
  const perDay = 100, days = Math.ceil(n / perDay);
  // Eight lab rooms within about 120 m of the centre.
  const rooms = Array.from({ length: 8 }, (_, k) => {
    const ang = (k / 8) * Math.PI * 2, dist = 40 + 80 * Math.random();
    return { lat: centre.lat + (dist * Math.cos(ang)) / 111320, lng: centre.lng + (dist * Math.sin(ang)) / (111320 * Math.cos((centre.lat * Math.PI) / 180)) };
  });
  const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  // Viva days: the last `days` days that are not Sundays, oldest first, ending today.
  const dates = [];
  for (let d = new Date(); dates.length < days; d.setDate(d.getDate() - 1)) if (d.getDay() !== 0) dates.unshift(new Date(d));
  for (let day = 0; day < days && out.length < n; day++) {
    const kind = Math.random(); // 60% steady, 25% lenient drift after lunch, 15% harsher in the afternoon
    const driftSize = kind < 0.6 ? 0 : kind < 0.85 ? 10 + Math.random() * 10 : -(8 + Math.random() * 10);
    const base = new Date(dates[day]); base.setHours(9, 0, 0, 0);
    for (let k = 0; k < perDay && out.length < n; k++) {
      const ts = base.getTime() + k * 288000 + Math.floor(Math.random() * 60000); // about every 4.8 min, 9:00 to 17:00
      const progress = Math.max(0, (k - perDay * 0.45) / (perDay * 0.55));
      const score = Math.max(0, Math.min(100, Math.round(58 + 13 * gauss() + driftSize * progress)));
      const outcome = Math.random() < 0.03 ? 'Copy suspected' : score < 35 ? 'Re-viva' : score < 50 ? 'Borderline' : 'Pass';
      const room = rooms[(Math.floor(k / 13) + day) % rooms.length];
      const list = REMARKS[outcome];
      out.push({
        timestamp: ts, student: String(2300000 + Math.floor(Math.random() * 99999)), score, outcome,
        remarks: list[Math.floor(Math.random() * list.length)],
        lat: +(room.lat + gauss() * 0.00006).toFixed(6), lng: +(room.lng + gauss() * 0.00006).toFixed(6), acc: 8 + Math.floor(Math.random() * 30),
        locStatus: 'gps', examiner: settings.examiner || 'Test examiner', centre: settings.centre || 'Test centre', synthetic: true,
      });
    }
  }
  return out;
}

$('gen-btn').addEventListener('click', async () => {
  const btn = $('gen-btn');
  btn.disabled = true;
  const status = $('gen-status');
  status.classList.remove('bad');
  try {
    status.textContent = 'Finding a centre point…';
    const centre = await centreForTestData();
    const records = makeTestData(5900, centre);
    const t0 = performance.now();
    await db.addMany(records); // ONE transaction for all 5,900
    const ms = performance.now() - t0;
    status.textContent = `✓ ${nf.format(records.length)} records written in 1 transaction, ${fmtMs(ms)}, around ${centre.how}.`;
    await refreshAfterChange();
  } catch (err) {
    status.textContent = `Test data not written: ${err.name === 'QuotaExceededError' ? 'the browser storage is full' : err.message}`;
    status.classList.add('bad');
  } finally { btn.disabled = false; }
});

$('clear-all').addEventListener('click', async () => {
  const total = await db.countBy(null, null);
  if (!total) { $('gen-status').textContent = 'There are no entries to delete.'; return; }
  if (!confirm(`Delete all ${nf.format(total)} entries from IndexedDB? This cannot be undone.`)) return;
  await db.clearAll();
  $('gen-status').textContent = `Deleted ${nf.format(total)} entries.`;
  await refreshAfterChange();
});

// ================================================================ Task 6: Web Worker, with a main-thread comparison
let worker = null, workerReject = null, running = false, rerunQueued = false, runTimer = null;
const timings = {};

// The worker reply, wrapped in a Promise. A new worker is created for every run, so Cancel can terminate() it.
function runInWorker(message, onProgress) {
  return new Promise((resolve, reject) => {
    worker = new Worker(new URL('./field-worker.js', import.meta.url), { type: 'module' });
    workerReject = reject;
    worker.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'progress') onProgress(d);
      else if (d.type === 'done') { finishWorker(); resolve(d); }
      else if (d.type === 'error') { finishWorker(); reject(new Error(d.message)); }
    };
    worker.onerror = (e) => { e.preventDefault(); finishWorker(); reject(new Error(e.message || 'The worker script failed to load.')); };
    worker.postMessage(message);
  });
}
function finishWorker() { worker?.terminate(); worker = null; workerReject = null; }

$('cancel-btn').addEventListener('click', () => {
  if (!worker) return;
  const reject = workerReject;
  finishWorker(); // terminate()
  reject?.(new DOMException('Cancelled', 'AbortError'));
});

// Page clock: updated by JavaScript on every frame. Its longest gap during a run is the freeze we report.
let lastFrame = performance.now(), maxGap = 0, beatOn = true;
const t0Clock = performance.now();
(function tick() {
  // performance.now(), not the rAF timestamp: Chrome stamps a frame with its vsync time,
  // which can fall inside a long task and hide the freeze.
  const now = performance.now();
  maxGap = Math.max(maxGap, now - lastFrame);
  lastFrame = now;
  $('clock').textContent = `${((now - t0Clock) / 1000).toFixed(1)} s`;
  const on = Math.floor(now / 500) % 2 === 0;
  if (on !== beatOn) { beatOn = on; $('beat').style.opacity = on ? '1' : '.25'; }
  requestAnimationFrame(tick);
})();

function setProgress(done, total, text) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  $('progress-bar').style.width = `${pct}%`;
  $('progress').setAttribute('aria-valuenow', String(pct));
  $('progress-text').textContent = text ?? `${pct}% (${nf.format(done)} of ${nf.format(total)} entries)`;
}

function scheduleRun(delay = 300) {
  clearTimeout(runTimer);
  runTimer = setTimeout(() => runAnalysis({ auto: true }), delay);
}

async function runAnalysis({ auto = false } = {}) {
  if (running) { if (auto) rerunQueued = true; return; }
  running = true;
  const onMain = !auto && $('main-thread').checked; // automatic re-runs always use the worker
  const range = currentRange();
  const message = {
    settings: { window: settings.window, drift: settings.drift, passMark: settings.passMark }, // Local Storage -> worker
    from: dayStart(filter.from), to: dayEnd(filter.to),
  };
  $('run-btn').disabled = true;
  $('cancel-btn').disabled = onMain;
  setProgress(0, 1, onMain ? 'Running on the main thread: the page is frozen until it finishes…' : 'Worker: reading entries from IndexedDB…');
  await nextFrame();
  maxGap = 0; lastFrame = performance.now();
  try {
    let cols, result, readMs, analyseMs;
    if (onMain) {
      const t0 = performance.now();
      cols = await db.readColumns(range);
      const t1 = performance.now();
      await nextFrame(); // let the message above paint before the long synchronous run
      maxGap = 0; lastFrame = performance.now();
      result = rollingStats(cols, message.settings, (done, total) => setProgress(done, total, `Main thread: ${Math.round((done / total) * 100)}%`));
      readMs = t1 - t0; analyseMs = performance.now() - t1;
    } else {
      const reply = await runInWorker(message, (d) => {
        if (d.phase === 'read') setProgress(0, d.total, `Worker: analysing ${nf.format(d.total)} entries…`);
        else setProgress(d.done, d.total, `Worker: ${Math.round((d.done / d.total) * 100)}% (${nf.format(d.done)} of ${nf.format(d.total)} entries)`);
      });
      ({ cols, result, readMs, analyseMs } = reply);
    }
    await nextFrame(); // measure the freeze up to the first frame after the run
    const freeze = maxGap;
    const mode = onMain ? 'main' : 'worker';
    if (cols.scores.length && (!auto || !timings.worker)) timings[mode] = { entries: cols.scores.length, readMs, analyseMs, freeze };
    renderTimings();
    setProgress(1, 1, `Done ${onMain ? 'on the main thread' : 'in the worker'}: ${nf.format(cols.scores.length)} entries, ${result.lenient + result.harsh} in a drift window.`);
    showResult(cols, result);
  } catch (err) {
    if (err.name === 'AbortError') setProgress(0, 1, 'Cancelled: the worker was terminated. Press Run analysis to start again.');
    else { setProgress(0, 1, `Analysis failed: ${err.message}`); console.error(err); }
  } finally {
    running = false;
    $('run-btn').disabled = false; $('cancel-btn').disabled = true;
    if (rerunQueued) { rerunQueued = false; scheduleRun(100); }
  }
}

$('run-btn').addEventListener('click', () => runAnalysis());

function renderTimings() {
  const rows = [];
  for (const [mode, label] of [['worker', 'Web Worker'], ['main', 'Main thread']]) {
    const t = timings[mode];
    if (!t) continue;
    const tr = document.createElement('tr');
    const page = t.freeze > 200 ? `Frozen ${fmtMs(t.freeze)}: clicks and scrolling waited` : 'Responsive: page kept working';
    for (const text of [label, nf.format(t.entries), fmtMs(t.readMs), fmtMs(t.analyseMs), fmtMs(t.freeze), page]) tr.append(Object.assign(document.createElement('td'), { textContent: text }));
    rows.push(tr);
  }
  if (rows.length) $('timing-rows').replaceChildren(...rows);
}

// ================================================================ Task 7: Canvas
const chart = new LineChart($('chart'), $('tooltip'));
let lastCols = null, lastResult = null;

function showResult(cols, result) {
  lastCols = cols; lastResult = result;
  chart.setData(cols, result, settings);
  const stat = (v, label) => `<div class="stat"><b>${v}</b><span>${label}</span></div>`;
  $('stats').innerHTML = result.count ? [
    stat(nf.format(result.count), 'vivas analysed'), stat(result.days.length, 'viva days'),
    stat(result.mean.toFixed(1), 'mean score'), stat(nf.format(result.belowPass), `below pass (${settings.passMark})`),
    stat(nf.format(result.lenient), 'in lenient drift'), stat(nf.format(result.harsh), 'in harsh drift'),
    stat(`${result.driftDays} / ${result.days.length}`, 'days with drift'),
  ].join('') : '';
  // Domain alert from the worker result: is the examiner drifting right now?
  const a = $('drift-alert'), L = result.latest;
  if (!L) { a.hidden = true; return; }
  const today = new Date().toDateString() === new Date(cols.timestamps[cols.timestamps.length - 1]).toDateString();
  const when = today ? 'today' : `on ${L.day}`;
  a.hidden = false;
  a.classList.toggle('calm', L.flag === 0);
  if (L.flag === 1) a.innerHTML = `<b>Drift alert:</b> your last ${result.window} vivas ${when} average <b>${L.avg.toFixed(1)}</b>, ${L.drift.toFixed(1)} points above the opening average of ${L.opening.toFixed(1)}. You may be marking more generously as the day goes on: check the last few marks against the rubric.`;
  else if (L.flag === 2) a.innerHTML = `<b>Drift alert:</b> your last ${result.window} vivas ${when} average <b>${L.avg.toFixed(1)}</b>, ${Math.abs(L.drift).toFixed(1)} points below the opening average of ${L.opening.toFixed(1)}. Fatigue can make marking harsher late in the day: take a short break before the next viva.`;
  else a.innerHTML = `No sustained drift in the latest window ${when}: average ${L.avg.toFixed(1)} against an opening average of ${L.opening.toFixed(1)}. Drift was found on ${result.driftDays} of ${result.days.length} days in this range.`;
}

// Click on the chart: list the W entries behind that moving average, through an IDBKeyRange on by_timestamp.
chart.onPick = async (i) => {
  if (!lastResult) return;
  const day = [...lastResult.days].reverse().find((d) => d.start <= i);
  const start = Math.max(day ? day.start : 0, i - lastResult.window + 1);
  const range = IDBKeyRange.bound(lastCols.timestamps[start], lastCols.timestamps[i]);
  const rows = await db.listPage({ range, limit: lastResult.window });
  renderRows(rows, false, lastCols.ids[i]);
  $('load-more').hidden = true; $('list-empty').hidden = rows.length > 0;
  $('filter-info').textContent = `The ${rows.length} entries behind the ${lastResult.window}-viva average at #${lastCols.ids[i]} (by_timestamp index, IDBKeyRange.bound). Press Clear to go back to the list.`;
  $('pick-info').textContent = `Listed the window for #${lastCols.ids[i]} in Entries.`;
  if (matchMedia('(max-width: 999px)').matches) $('list-title').scrollIntoView({ behavior: 'smooth' });
};

$('export-btn').addEventListener('click', async () => {
  try { $('pick-info').textContent = `Exported ${await chart.exportPNG()}.`; }
  catch (err) { $('pick-info').textContent = err.message; }
});

// ================================================================ start-up
async function start() {
  updateNetBadge();
  window.addEventListener('online', updateNetBadge);
  window.addEventListener('offline', updateNetBadge);
  registerServiceWorker();
  showStorageUse();
  fillSettingsForm(); applySettings();
  $('outcome').value = settings.defaultOutcome;
  renderTabCount();
  fillFilterForm();
  if (!geo.supported()) geoMessage('This browser has no Geolocation: type the coordinates or save as location pending.', 'code-0');
  try {
    await db.openDB();
    await restoreDraft();
    await Promise.all([refreshList(), refreshPending()]);
    runAnalysis({ auto: true });
  } catch (err) {
    banner(`IndexedDB could not open, so entries cannot be saved: ${err.message}`, 'bad');
    chart.setData(null, null, settings);
  }
}

$('install-btn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null; $('install-btn').hidden = true;
});

start();
