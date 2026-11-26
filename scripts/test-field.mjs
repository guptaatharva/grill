// Tests for the Lab 4 (HTML5 APIs) rolling statistics. Usage: node scripts/test-field.mjs
import assert from 'node:assert/strict';
import { rollingStats, dayKey, rng } from '../landing/js/field-analysis.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ok', name); };
const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime();
const cols = (rows) => ({ timestamps: Float64Array.from(rows.map((r) => r[0])), scores: Uint8Array.from(rows.map((r) => r[1])) });
const S = { window: 3, drift: 10, passMark: 40 };

test('moving average, min and max over the last W entries', () => {
  const r = rollingStats(cols([[at(2, 9), 10], [at(2, 10), 20], [at(2, 11), 60], [at(2, 12), 30]]), S);
  assert.deepEqual([...r.series.avg].map((v) => +v.toFixed(2)), [10, 15, 30, 36.67]);
  assert.deepEqual([...r.series.min], [10, 10, 10, 20]);
  assert.deepEqual([...r.series.max], [10, 20, 60, 60]);
});

test('windows reset at the start of each day', () => {
  const r = rollingStats(cols([[at(2, 16), 90], [at(2, 17), 90], [at(3, 9), 10], [at(3, 10), 20]]), S);
  assert.equal(r.days.length, 2);
  assert.equal(r.series.avg[2], 10); // the 90s from the day before are not in the window
  assert.equal(r.series.max[3], 20);
});

test('opening average is the first 2W vivas of the day', () => {
  const rows = [50, 50, 50, 50, 50, 50, 99].map((s, k) => [at(4, 9, k), s]);
  assert.equal(rollingStats(cols(rows), S).days[0].opening, 50);
});

test('sustained lenient drift is flagged, one high mark is not', () => {
  const steady = Array.from({ length: 12 }, (_, k) => [at(5, 9, k), 50 + (k % 2)]);
  const spike = [...steady, [at(5, 11), 100], ...Array.from({ length: 6 }, (_, k) => [at(5, 12, k), 50])];
  assert.equal(rollingStats(cols(spike), S).lenient, 0);
  const drift = [...steady, ...Array.from({ length: 12 }, (_, k) => [at(5, 13, k), 75 + (k % 3)])];
  const r = rollingStats(cols(drift), S);
  assert.ok(r.lenient >= 3, `lenient ${r.lenient}`);
  assert.equal(r.latest.flag, 1);
  assert.equal(r.driftDays, 1);
});

test('harsh drift is flagged as 2', () => {
  const rows = [...Array.from({ length: 12 }, (_, k) => [at(6, 9, k), 70]), ...Array.from({ length: 10 }, (_, k) => [at(6, 14, k), 40 + (k % 2)])];
  const r = rollingStats(cols(rows), S);
  assert.ok(r.harsh >= 3); assert.equal(r.latest.flag, 2);
});

test('the setting W changes the result (settings reach the analysis)', () => {
  const rows = Array.from({ length: 30 }, (_, k) => [at(7, 9, k), (k * 37) % 100]);
  const a = rollingStats(cols(rows), { ...S, window: 3 }), b = rollingStats(cols(rows), { ...S, window: 10 });
  assert.notEqual(a.series.avg[29], b.series.avg[29]);
  assert.equal(b.window, 10);
});

test('same input gives the same bootstrap band (seeded), so worker and main thread agree', () => {
  const rows = Array.from({ length: 40 }, (_, k) => [at(8, 9, k), (k * 53) % 100]);
  const a = rollingStats(cols(rows), S), b = rollingStats(cols(rows), S);
  assert.deepEqual([...a.series.lo], [...b.series.lo]);
  assert.ok(a.series.lo.every((v, i) => v <= a.series.avg[i] + 1e-6 && a.series.hi[i] >= v));
});

test('progress is reported about every 10%', () => {
  const rows = Array.from({ length: 100 }, (_, k) => [at(9, 9, k), 50]);
  const seen = [];
  rollingStats(cols(rows), S, (done) => seen.push(done));
  assert.deepEqual(seen, [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
});

test('helpers', () => {
  assert.equal(dayKey(at(26, 23, 59)), '2026-11-26');
  const r1 = rng(1), r2 = rng(1);
  assert.equal(r1(), r2());
});

console.log(`${passed} tests passed`);
