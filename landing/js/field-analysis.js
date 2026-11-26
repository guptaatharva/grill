// Grill Field Companion · P1 analysis: rolling statistics (R = 109, 109 mod 3 = 1).
// Pure functions, no DOM: the worker and the "Run on main thread" toggle both import this file,
// so the timing comparison runs exactly the same code.

export const OUTCOMES = ['Pass', 'Borderline', 'Re-viva', 'Copy suspected'];
export const RESAMPLES = 2000; // bootstrap resamples per window (see bandOf); a standard bootstrap size

// Small seeded random generator (mulberry32). The same seed gives the same numbers,
// so the worker run and the main-thread run produce identical results.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Local calendar day of a timestamp, e.g. "2026-11-26". Windows never cross days:
// an examiner's drift is measured within one viva day.
export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 90% bootstrap band of the window mean: resample the window with replacement many times,
// sort the resampled means, and take the 5th and 95th percentiles. It answers
// "could this average be the result of one or two unusual marks?"
function bandOf(values, start, end, rand, means) {
  const n = end - start;
  for (let b = 0; b < RESAMPLES; b++) {
    let sum = 0;
    for (let k = 0; k < n; k++) sum += values[start + Math.floor(rand() * n)];
    means[b] = sum / n;
  }
  means.sort();
  return [means[Math.floor(RESAMPLES * 0.05)], means[Math.floor(RESAMPLES * 0.95) - 1]];
}

/**
 * Rolling statistics over the viva score, in time order.
 * @param {{timestamps: Float64Array, scores: Uint8Array}} data  entries sorted by timestamp
 * @param {{window: number, drift: number, passMark: number}} settings  from Local Storage
 * @param {(done: number, total: number) => void} [onProgress]  called about every 10%
 */
export function rollingStats({ timestamps, scores }, settings, onProgress) {
  const n = scores.length;
  const W = Math.max(2, Math.min(50, Math.round(settings.window)));
  const T = Number(settings.drift);
  const avg = new Float32Array(n), min = new Uint8Array(n), max = new Uint8Array(n);
  const lo = new Float32Array(n), hi = new Float32Array(n), baseline = new Float32Array(n);
  // flag: 0 = normal, 1 = lenient drift (marking higher than the day opened), 2 = harsh drift
  const flag = new Uint8Array(n);
  const rand = rng(109);
  const means = new Float64Array(RESAMPLES);
  const step = Math.max(1, Math.ceil(n / 10));

  const days = [];
  const candidate = new Int8Array(n); // +1 / -1 when this window alone is past the threshold
  let dayStart = 0, day = null;
  for (let i = 0; i < n; i++) {
    const k = dayKey(timestamps[i]);
    if (k !== day) {
      // New day: its baseline is the "opening session", the mean of its first 2W vivas.
      day = k; dayStart = i;
      let end = i;
      while (end < n && end - i < 2 * W && dayKey(timestamps[end]) === k) end++;
      let s = 0;
      for (let j = i; j < end; j++) s += scores[j];
      days.push({ day: k, start: i, count: 0, opening: s / (end - i), maxDrift: 0, maxDriftAt: i, flagged: 0 });
    }
    const d = days[days.length - 1];
    d.count++;
    const start = Math.max(dayStart, i - W + 1);
    let sum = 0, mn = 255, mx = 0;
    for (let j = start; j <= i; j++) {
      const v = scores[j];
      sum += v; if (v < mn) mn = v; if (v > mx) mx = v;
    }
    const size = i - start + 1;
    avg[i] = sum / size; min[i] = mn; max[i] = mx; baseline[i] = d.opening;
    const [l, h] = bandOf(scores, start, i + 1, rand, means);
    lo[i] = l; hi[i] = h;
    // A window is a candidate when it is full, past the threshold, and its whole 90% band is past
    // the opening average: one generous mark cannot do that on its own.
    const drift = avg[i] - d.opening;
    if (size === W && drift > T && l > d.opening) candidate[i] = 1;
    else if (size === W && drift < -T && h < d.opening) candidate[i] = -1;
    if (size === W && Math.abs(drift) > Math.abs(d.maxDrift)) { d.maxDrift = drift; d.maxDriftAt = i; }
    if (onProgress && ((i + 1) % step === 0 || i === n - 1)) onProgress(i + 1, n);
  }

  // Drift must be SUSTAINED: flag only runs of at least W candidate windows in a row (same day,
  // same direction). Random noise rarely stays past the threshold for W vivas running.
  for (let i = 0; i < n;) {
    if (!candidate[i]) { i++; continue; }
    let j = i;
    const k = dayKey(timestamps[i]);
    while (j + 1 < n && candidate[j + 1] === candidate[i] && dayKey(timestamps[j + 1]) === k) j++;
    if (j - i + 1 >= W) {
      const dd = days.find((x) => x.day === k);
      for (let m = i; m <= j; m++) flag[m] = candidate[i] === 1 ? 1 : 2;
      dd.flagged += j - i + 1;
    }
    i = j + 1;
  }

  let total = 0, belowPass = 0, lenient = 0, harsh = 0;
  for (let i = 0; i < n; i++) {
    total += scores[i];
    if (scores[i] < settings.passMark) belowPass++;
    if (flag[i] === 1) lenient++; else if (flag[i] === 2) harsh++;
  }
  // Domain alert: drift in the most recent window (what the examiner should act on right now).
  const last = n - 1;
  const latest = n ? { avg: avg[last], opening: baseline[last], drift: avg[last] - baseline[last], flag: flag[last], day: dayKey(timestamps[last]) } : null;

  return {
    window: W, drift: T, count: n,
    mean: n ? total / n : 0, belowPass, lenient, harsh,
    driftDays: days.filter((d) => d.flagged > 0).length,
    days: days.map(({ day, start, count, opening, maxDrift, maxDriftAt, flagged }) => ({ day, start, count, opening, maxDrift, maxDriftAt, flagged })),
    latest,
    series: { avg, min, max, lo, hi, baseline, flag },
  };
}
