// Grill Field Companion · Web Worker (module worker). Runs the P1 rolling statistics off the main thread.
// Design choice: the worker opens IndexedDB itself and reads the entries in time order through the
// by_timestamp index. The page only sends the settings (a worker cannot read Local Storage) and the
// date range, so 5,900 records are never read or copied on the main thread.
import { readColumns, timeRange } from './field-db.js';
import { rollingStats } from './field-analysis.js';

self.onmessage = async (e) => {
  const { settings, from, to } = e.data;
  try {
    const t0 = performance.now();
    const cols = await readColumns(timeRange(from, to));
    const t1 = performance.now();
    self.postMessage({ type: 'progress', done: 0, total: cols.scores.length, phase: 'read' });
    const result = rollingStats(cols, settings, (done, total) => {
      self.postMessage({ type: 'progress', done, total, phase: 'analyse' });
    });
    const t2 = performance.now();
    const s = result.series;
    // Transfer the typed arrays instead of copying them.
    const transfer = [cols.ids, cols.timestamps, cols.scores, cols.outcomes, s.avg, s.min, s.max, s.lo, s.hi, s.baseline, s.flag].map((a) => a.buffer);
    self.postMessage({ type: 'done', result, cols, readMs: t1 - t0, analyseMs: t2 - t1 }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: err && err.message ? err.message : String(err) });
  }
};
