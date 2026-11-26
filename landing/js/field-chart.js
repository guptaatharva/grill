// Grill Field Companion · P2 line chart (R = 109, 109 mod 4 = 1), drawn by hand with the Canvas 2D context.
// Scores over time as dots (coloured by outcome), the W-viva moving average as a line, the window
// min-max as a band, drift (the P1 result) highlighted in red / blue, and the pass mark as a dashed line.

import { OUTCOMES, dayKey } from './field-analysis.js';

export const PALETTES = {
  ember: {
    name: 'Ember',
    avg: '#ff7a2f', band: 'rgba(255,122,47,0.16)', lenient: '#e8384f', harsh: '#3d8bfd', pass: '#b3a597',
    outcomes: ['#6fbf73', '#d4a72c', '#9b7fd6', '#d9608f'],
  },
  contrast: { // Okabe-Ito colours, readable with colour-blindness
    name: 'High contrast',
    avg: null /* text colour */, band: 'rgba(128,128,128,0.22)', lenient: '#D55E00', harsh: '#0072B2', pass: '#888888',
    outcomes: ['#009E73', '#E69F00', '#56B4E9', '#CC79A7'],
  },
};

const PAD = { left: 40, right: 14, bottom: 30 };
const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtDay = (ts) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });

export class LineChart {
  constructor(canvas, tooltip) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tooltip = tooltip;
    this.data = null;       // { cols, result }
    this.settings = null;
    this.hover = -1;
    this.onPick = null;     // click handler, receives the entry index
    this.plot = null;       // plot rectangle of the last draw, used for hit-testing
    new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener('pointermove', (e) => this.#move(e));
    canvas.addEventListener('pointerleave', () => { this.hover = -1; this.tooltip.hidden = true; this.draw(); });
    canvas.addEventListener('click', (e) => {
      const i = this.hitTest(e.offsetX, e.offsetY);
      if (i >= 0 && this.onPick) this.onPick(i);
    });
  }

  setData(cols, result, settings) {
    this.data = cols && result ? { cols, result } : null;
    this.settings = settings;
    this.hover = -1;
    this.tooltip.hidden = true;
    this.draw();
  }

  setSettings(settings) { this.settings = settings; this.draw(); }

  // Canvas keeps no record of what it drew, so hit-testing uses the plot rectangle from the last draw:
  // x position -> entry index (entries are evenly spaced in time order), then the nearest dot within 14 px.
  hitTest(x, y) {
    if (!this.data || !this.plot) return -1;
    const { left, top, width, height } = this.plot;
    const n = this.data.cols.scores.length;
    if (x < left - 6 || x > left + width + 6 || y < top - 6 || y > top + height + 6 || n === 0) return -1;
    const guess = n === 1 ? 0 : Math.round(((x - left) / width) * (n - 1));
    let best = -1, bestD = 14 * 14;
    const span = Math.max(2, Math.ceil(n / width) * 3);
    for (let i = Math.max(0, guess - span); i <= Math.min(n - 1, guess + span); i++) {
      const px = this.#x(i), py = this.#y(this.data.cols.scores[i]);
      const pa = this.#y(this.data.result.series.avg[i]);
      const d = Math.min((px - x) ** 2 + (py - y) ** 2, (px - x) ** 2 + (pa - y) ** 2);
      if (d < bestD) { bestD = d; best = i; }
    }
    // Dense chart: fall back to the column under the pointer.
    return best >= 0 ? best : (n > width ? Math.max(0, Math.min(n - 1, guess)) : -1);
  }

  #move(e) {
    const i = this.hitTest(e.offsetX, e.offsetY);
    this.canvas.style.cursor = i >= 0 ? 'pointer' : 'default';
    if (i === this.hover) return;
    this.hover = i;
    requestAnimationFrame(() => this.draw());
    if (i < 0) { this.tooltip.hidden = true; return; }
    const { cols, result } = this.data, s = result.series;
    const drift = s.avg[i] - s.baseline[i];
    const flag = s.flag[i] === 1 ? ' (lenient drift)' : s.flag[i] === 2 ? ' (harsh drift)' : '';
    this.tooltip.innerHTML =
      `<b>#${cols.ids[i]}</b> · ${fmtDay(cols.timestamps[i])} ${fmtTime(cols.timestamps[i])} · score <b>${cols.scores[i]}</b> · ${OUTCOMES[cols.outcomes[i]]}<br>` +
      `${result.window}-viva average <b>${s.avg[i].toFixed(1)}</b> (min ${s.min[i]}, max ${s.max[i]}, 90% band ${s.lo[i].toFixed(0)}–${s.hi[i].toFixed(0)})<br>` +
      `Opening average ${s.baseline[i].toFixed(1)} → drift ${drift >= 0 ? '+' : ''}${drift.toFixed(1)}${flag}<br><span class="muted">Click to list this window's entries</span>`;
    this.tooltip.hidden = false;
    const box = this.canvas.getBoundingClientRect();
    const tw = this.tooltip.offsetWidth;
    const left = Math.min(Math.max(0, e.offsetX - tw / 2), box.width - tw);
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = `${Math.max(0, e.offsetY - this.tooltip.offsetHeight - 14)}px`;
  }

  #x(i) {
    const n = this.data.cols.scores.length;
    return this.plot.left + (n === 1 ? this.plot.width / 2 : (i / (n - 1)) * this.plot.width);
  }
  #y(v) { return this.plot.top + (1 - v / 100) * this.plot.height; }

  #colors() {
    const css = getComputedStyle(document.documentElement);
    const v = (name) => css.getPropertyValue(name).trim();
    const pal = PALETTES[this.settings?.palette] || PALETTES.ember;
    return { pal, bg: v('--surface'), text: v('--text'), muted: v('--muted'), grid: v('--border'), avg: pal.avg || v('--text') };
  }

  // Legend items wrap onto several rows on a narrow (phone) canvas. Returns the height used.
  #legend(ctx, items, width) {
    ctx.font = '12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; // the context keeps the axis labels' 'center' from the previous draw
    let x = PAD.left, y = 12;
    for (const it of items) {
      const w = 22 + ctx.measureText(it.label).width + 14;
      if (x + w > width - PAD.right && x > PAD.left) { x = PAD.left; y += 18; }
      ctx.save();
      if (it.kind === 'dot') { ctx.fillStyle = it.color; ctx.beginPath(); ctx.arc(x + 8, y, 4, 0, Math.PI * 2); ctx.fill(); }
      else if (it.kind === 'band') { ctx.fillStyle = it.color; ctx.fillRect(x, y - 6, 16, 12); }
      else { ctx.strokeStyle = it.color; ctx.lineWidth = it.width || 2.5; if (it.dash) ctx.setLineDash(it.dash); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 16, y); ctx.stroke(); }
      ctx.restore();
      ctx.fillStyle = it.text;
      ctx.fillText(it.label, x + 22, y);
      x += w;
    }
    return y + 16;
  }

  draw() {
    const { canvas, ctx } = this;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    // devicePixelRatio: a bigger backing store, then scale, so lines stay sharp on phones.
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(rect.width * dpr), H = Math.round(rect.height * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const width = rect.width, height = rect.height;
    const c = this.#colors();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = c.bg; // filled so the exported PNG is not transparent
    ctx.fillRect(0, 0, width, height);

    if (!this.data || this.data.cols.scores.length === 0) {
      ctx.fillStyle = c.muted; ctx.font = '14px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('No entries to analyse yet. Log a viva or generate test data.', width / 2, height / 2);
      ctx.textAlign = 'start';
      this.plot = null;
      return;
    }

    const { cols, result } = this.data, s = result.series, n = cols.scores.length;
    const pass = this.settings?.passMark ?? 40;
    const legendItems = [
      ...OUTCOMES.map((o, k) => ({ kind: 'dot', color: c.pal.outcomes[k], label: o, text: c.text })),
      { kind: 'line', color: c.avg, label: `${result.window}-viva average`, text: c.text },
      { kind: 'band', color: c.pal.band, label: 'Window min–max', text: c.text },
      { kind: 'line', color: c.pal.lenient, label: `Lenient drift > ${result.drift}`, text: c.text, width: 4 },
      { kind: 'line', color: c.pal.harsh, label: 'Harsh drift', text: c.text, width: 4 },
      { kind: 'line', color: c.pal.pass, label: `Pass mark ${pass}`, text: c.text, dash: [5, 4], width: 1.5 },
    ];
    const top = this.#legend(ctx, legendItems, width) + 6;
    this.plot = { left: PAD.left, top, width: width - PAD.left - PAD.right, height: height - top - PAD.bottom };
    const P = this.plot;

    // Axes and grid
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = c.grid; ctx.lineWidth = 1; ctx.fillStyle = c.muted;
    for (let v = 0; v <= 100; v += 20) {
      const y = Math.round(this.#y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(P.left, y); ctx.lineTo(P.left + P.width, y); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillText(String(v), P.left - 6, y);
    }
    ctx.save(); ctx.translate(11, P.top + P.height / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText('Viva score', 0, 0); ctx.restore();

    // X axis: day separators and dates for several days, clock times for one day.
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const days = result.days;
    if (days.length > 1) {
      const every = Math.ceil(days.length / Math.max(1, Math.floor(P.width / 64)));
      days.forEach((d, k) => {
        const x = Math.round(this.#x(d.start)) + 0.5;
        ctx.strokeStyle = c.grid; ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.moveTo(x, P.top); ctx.lineTo(x, P.top + P.height); ctx.stroke();
        ctx.globalAlpha = 1;
        if (k % every === 0) ctx.fillText(fmtDay(cols.timestamps[d.start]), Math.min(x + 18, P.left + P.width - 18), P.top + P.height + 8);
      });
    } else {
      const ticks = Math.min(n, Math.max(2, Math.floor(P.width / 80)));
      for (let t = 0; t < ticks; t++) {
        const i = Math.round((t / Math.max(1, ticks - 1)) * (n - 1));
        ctx.fillText(fmtTime(cols.timestamps[i]), Math.min(Math.max(this.#x(i), P.left + 16), P.left + P.width - 16), P.top + P.height + 8);
      }
      ctx.fillText(fmtDay(cols.timestamps[0]), P.left + P.width / 2, P.top + P.height + 20 > height - 10 ? P.top + P.height + 8 : P.top + P.height + 20);
    }

    // Window min-max band, drawn per day (windows reset each day).
    ctx.fillStyle = c.pal.band;
    const dayEnds = days.map((d, k) => [d.start, k + 1 < days.length ? days[k + 1].start - 1 : n - 1]);
    for (const [a, b] of dayEnds) {
      ctx.beginPath();
      for (let i = a; i <= b; i++) { const x = this.#x(i), y = this.#y(s.max[i]); i === a ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
      for (let i = b; i >= a; i--) ctx.lineTo(this.#x(i), this.#y(s.min[i]));
      ctx.closePath(); ctx.fill();
    }

    // Raw scores as dots, coloured by outcome (the categorical field). Below the pass mark: hollow ring.
    const r = n > 2000 ? 1.3 : n > 300 ? 2 : 3.2;
    ctx.globalAlpha = n > 2000 ? 0.55 : 0.85;
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = c.pal.outcomes[k];
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (cols.outcomes[i] !== k || cols.scores[i] < pass) continue;
        const x = this.#x(i), y = this.#y(cols.scores[i]);
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.strokeStyle = c.pal.outcomes[k]; ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (cols.outcomes[i] !== k || cols.scores[i] >= pass) continue;
        const x = this.#x(i), y = this.#y(cols.scores[i]);
        ctx.moveTo(x + r + 0.6, y); ctx.arc(x, y, r + 0.6, 0, Math.PI * 2);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Pass mark
    ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = c.pal.pass; ctx.lineWidth = 1.5;
    const py = Math.round(this.#y(pass)) + 0.5;
    ctx.beginPath(); ctx.moveTo(P.left, py); ctx.lineTo(P.left + P.width, py); ctx.stroke(); ctx.restore();

    // Moving average, one path per run of the same flag so drift segments stand out (the P1 result).
    const colorOf = (f) => (f === 1 ? c.pal.lenient : f === 2 ? c.pal.harsh : c.avg);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const [a, b] of dayEnds) {
      let i = a;
      while (i <= b) {
        const f = s.flag[i];
        let j = i;
        while (j + 1 <= b && s.flag[j + 1] === f) j++;
        ctx.strokeStyle = colorOf(f); ctx.lineWidth = f ? 3.5 : 2;
        ctx.beginPath();
        ctx.moveTo(this.#x(Math.max(a, i - 1)), this.#y(s.avg[Math.max(a, i - 1)]));
        for (let k = i; k <= j; k++) ctx.lineTo(this.#x(k), this.#y(s.avg[k]));
        if (i === j && i === a) ctx.lineTo(this.#x(i) + 0.1, this.#y(s.avg[i]));
        ctx.stroke();
        i = j + 1;
      }
    }

    // Hover marker
    if (this.hover >= 0 && this.hover < n) {
      const x = this.#x(this.hover);
      ctx.strokeStyle = c.muted; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(x, P.top); ctx.lineTo(x, P.top + P.height); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = c.text;
      ctx.beginPath(); ctx.arc(x, this.#y(cols.scores[this.hover]), 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = c.avg; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, this.#y(s.avg[this.hover]), 5, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // PNG export with toBlob; returns a Promise for the file name.
  exportPNG() {
    return new Promise((resolve, reject) => {
      this.canvas.toBlob((blob) => {
        if (!blob) { reject(new Error('The browser could not create the PNG.')); return; }
        const a = document.createElement('a');
        const name = `grill-109-drift-${dayKey(Date.now())}.png`;
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        resolve(name);
      }, 'image/png');
    });
  }
}
