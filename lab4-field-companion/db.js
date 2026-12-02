// Grill Field Companion · IndexedDB, with my own Promise wrapper (no Dexie, no idb).
// P4 (R = 109): database "grill_109"; 109 is odd, so the required index is on timestamp.
// Version 2 migration adds the by_outcome and by_locStatus indexes, and a locStatus field to every old record.
// No DOM or window access here: the worker imports this file too.

export const DB_NAME = 'grill_109';
export const DB_VERSION = 2;
export const STORE = 'entries';

// Turn one IDBRequest into a Promise.
export function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

// Resolve when a transaction commits; reject if it fails or is aborted.
export function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
}

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) { reject(new Error('IndexedDB is not available in this browser.')); return; }
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = (e) => {
      const db = r.result;
      const tx = r.transaction;
      // Version 1: the store and the P4 timestamp index (R is odd).
      if (e.oldVersion < 1) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('by_timestamp', 'timestamp');
        store.createIndex('by_student', 'student');
      }
      // Version 2: index on the outcome (category), and a new locStatus field with its own index
      // ('gps' | 'manual' | 'pending' | 'added-later'). Existing records are updated in place
      // with a cursor, so no data is lost.
      if (e.oldVersion < 2) {
        const store = tx.objectStore(STORE);
        store.createIndex('by_outcome', 'outcome');
        store.createIndex('by_locStatus', 'locStatus');
        store.openCursor().onsuccess = (ev) => {
          const cur = ev.target.result;
          if (!cur) return;
          const v = cur.value;
          if (!v.locStatus) { v.locStatus = v.lat == null ? 'pending' : 'gps'; cur.update(v); }
          cur.continue();
        };
      }
    };
    r.onsuccess = () => {
      const db = r.result;
      // Another tab opened a newer version: close so it is not blocked.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    r.onerror = () => { dbPromise = null; reject(r.error); };
    r.onblocked = () => reject(new Error('The database upgrade is blocked: close the other tabs of this app and reload.'));
  });
  return dbPromise;
}

async function store(mode) {
  const db = await openDB();
  const tx = db.transaction(STORE, mode);
  return { tx, os: tx.objectStore(STORE) };
}

// ---------- CRUD ----------
export async function addEntry(entry) {
  const { tx, os } = await store('readwrite');
  const id = await req(os.add(entry));
  await done(tx);
  return id;
}

export async function getEntry(id) {
  const { os } = await store('readonly');
  return req(os.get(id));
}

export async function updateEntry(entry) {
  const { tx, os } = await store('readwrite');
  await req(os.put(entry));
  await done(tx);
}

export async function deleteEntry(id) {
  const { tx, os } = await store('readwrite');
  os.delete(id);
  await done(tx);
}

export async function clearAll() {
  const { tx, os } = await store('readwrite');
  os.clear();
  await done(tx);
}

// Many records in ONE transaction (P3 test data). No await inside the loop:
// awaiting something unrelated would let the transaction auto-commit early.
export async function addMany(entries) {
  const { tx, os } = await store('readwrite');
  for (const e of entries) os.add(e);
  await done(tx);
  return entries.length;
}

// ---------- Queries through indexes with IDBKeyRange ----------

// Key range on by_timestamp from two dates (either may be empty).
export function timeRange(fromMs, toMs) {
  if (fromMs != null && toMs != null) return IDBKeyRange.bound(fromMs, toMs);
  if (fromMs != null) return IDBKeyRange.lowerBound(fromMs);
  if (toMs != null) return IDBKeyRange.upperBound(toMs);
  return null;
}

// Count through an index, never by loading every record.
export async function countBy(indexName, range) {
  const { os } = await store('readonly');
  const src = indexName ? os.index(indexName) : os;
  return req(src.count(range ?? undefined));
}

/**
 * One page of entries, newest first, walking the by_timestamp index with a cursor.
 * Optional outcome filter is applied while walking (one index per query).
 */
export async function listPage({ range = null, outcome = '', limit = 50, offset = 0 } = {}) {
  const { os } = await store('readonly');
  const out = [];
  let skipped = 0;
  return new Promise((resolve, reject) => {
    const cursorReq = os.index('by_timestamp').openCursor(range, 'prev');
    cursorReq.onerror = () => reject(cursorReq.error);
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result;
      if (!cur || out.length >= limit) { resolve(out); return; }
      if (!outcome || cur.value.outcome === outcome) {
        if (skipped < offset) skipped++;
        else out.push(cur.value);
      }
      cur.continue();
    };
  });
}

// Count of entries for one outcome: by_outcome index + IDBKeyRange.only (used by the chart legend click).
export async function countOutcome(outcome) {
  return countBy('by_outcome', IDBKeyRange.only(outcome));
}

/**
 * Columns for the analysis, in time order, read with a cursor over by_timestamp
 * (the index gives the time order that rolling statistics need for free).
 * Returns typed arrays so the worker can transfer them back without copying.
 */
export async function readColumns(range = null) {
  const { os } = await store('readonly');
  const idx = os.index('by_timestamp');
  const n = await req(idx.count(range ?? undefined));
  const ids = new Float64Array(n), timestamps = new Float64Array(n), scores = new Uint8Array(n), outcomes = new Uint8Array(n);
  const codes = { 'Pass': 0, 'Borderline': 1, 'Re-viva': 2, 'Copy suspected': 3 };
  let i = 0;
  await new Promise((resolve, reject) => {
    const c = idx.openCursor(range);
    c.onerror = () => reject(c.error);
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur || i >= n) { resolve(); return; }
      const v = cur.value;
      ids[i] = v.id; timestamps[i] = v.timestamp; scores[i] = v.score; outcomes[i] = codes[v.outcome] ?? 0;
      i++;
      cur.continue();
    };
  });
  return { ids: ids.subarray(0, i), timestamps: timestamps.subarray(0, i), scores: scores.subarray(0, i), outcomes: outcomes.subarray(0, i) };
}

// Entries still waiting for a location (saved offline or after a denied permission),
// through the v2 by_locStatus index.
export async function pendingLocations() {
  const { os } = await store('readonly');
  return req(os.index('by_locStatus').getAll(IDBKeyRange.only('pending')));
}

// Update several records in one transaction (attach a location to the pending ones).
export async function putMany(entries) {
  const { tx, os } = await store('readwrite');
  for (const e of entries) os.put(e);
  await done(tx);
}

// Count with a date range AND an outcome: walk the by_timestamp range, test the outcome.
export async function countWhere(range, outcome) {
  if (!outcome) return countBy(range ? 'by_timestamp' : null, range);
  if (!range) return countOutcome(outcome);
  const { os } = await store('readonly');
  let n = 0;
  return new Promise((resolve, reject) => {
    const c = os.index('by_timestamp').openCursor(range);
    c.onerror = () => reject(c.error);
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) { resolve(n); return; }
      if (cur.value.outcome === outcome) n++;
      cur.continue();
    };
  });
}
