// Small canvas charts: a line chart, a heatmap, a scatter plot, and HTML bars.
// Colors come from CSS variables so they follow light and dark mode: when the
// theme changes, every chart on the page redraws itself (see 'themechange').
// Each chart has one keyboard stop: arrow keys move through its values.
import { h, cssVar, showTip, hideTip, clear } from './dom.js';

// Charts still on the page, to redraw when the theme changes.
const live = new Set();
function register(chart) {
  live.add(new WeakRef(chart));
}
window.addEventListener('themechange', () => {
  for (const ref of live) {
    const chart = ref.deref();
    if (!chart) live.delete(ref);
    else chart.draw();
  }
  // shaded text and cells drawn with shade()/shadeDiverging() pick up the new ramp
  for (const el of document.querySelectorAll('[data-shade]')) shade(el, Number(el.dataset.shade));
  for (const el of document.querySelectorAll('[data-shade-div]')) shadeDiverging(el, Number(el.dataset.shadeDiv));
});

// A point on screen, shaped like a pointer event, for tooltips opened by keyboard.
function at(canvas, x, y) {
  const r = canvas.getBoundingClientRect();
  return { clientX: r.left + x, clientY: r.top + y };
}

function sizeCanvas(canvas, width, height) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function observeWidth(el, onResize) {
  let last = 0;
  const ro = new ResizeObserver(() => {
    const w = Math.floor(el.clientWidth);
    if (w > 0 && w !== last) {
      last = w;
      onResize(w);
    }
  });
  ro.observe(el);
  return ro;
}

function niceTicks(min, max, count = 5) {
  const span = max - min || 1;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

const FONT = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

// ---------------------------------------------------------------------------
// Line chart (loss curves). Hover shows a crosshair and values; click picks x.
// ---------------------------------------------------------------------------
export class LineChart {
  constructor({ height = 260, xLabel = '', yLabel = '', onPick = null, formatX = (x) => x, formatY = (y) => y.toFixed(3) } = {}) {
    this.height = height;
    this.xLabel = xLabel;
    this.yLabel = yLabel;
    this.onPick = onPick;
    this.formatX = formatX;
    this.formatY = formatY;
    this.series = [];
    this.refs = [];
    this.marks = [];
    this.canvas = h('canvas', { class: 'chart-canvas', tabindex: '0', role: 'img', 'aria-roledescription': 'chart' });
    this.legend = h('div', { class: 'legend' });
    this.el = h('div', { class: 'chart' }, this.legend, this.canvas);
    this.width = 600;
    observeWidth(this.el, (w) => {
      this.width = w;
      this.draw();
    });
    this.canvas.addEventListener('pointermove', (e) => this.hover(e));
    this.canvas.addEventListener('pointerdown', (e) => e.pointerType !== 'mouse' && this.hover(e));
    this.canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return; // a tap leaves the values showing
      this.hoverX = null;
      hideTip();
      this.draw();
    });
    this.canvas.addEventListener('click', (e) => {
      const x = this.xAt(e);
      if (x !== null && this.onPick) this.onPick(x);
    });
    // keyboard: left/right walk through the data, Enter picks
    this.canvas.addEventListener('keydown', (e) => this.key(e));
    this.canvas.addEventListener('blur', () => {
      this.hoverX = null;
      hideTip();
      this.draw();
    });
    register(this);
  }

  xs() {
    const set = new Set();
    for (const s of this.series) for (const [x] of s.points) set.add(x);
    return [...set].sort((a, b) => a - b);
  }

  key(e) {
    const xs = this.xs();
    if (!xs.length) return;
    let i = this.hoverX === null || this.hoverX === undefined ? -1 : xs.indexOf(this.hoverX);
    if (e.key === 'ArrowRight') i = Math.min(xs.length - 1, i + 1);
    else if (e.key === 'ArrowLeft') i = i < 0 ? xs.length - 1 : Math.max(0, i - 1);
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = xs.length - 1;
    else if ((e.key === 'Enter' || e.key === ' ') && this.onPick && i >= 0) {
      e.preventDefault();
      this.onPick(xs[i]);
      return;
    } else return;
    e.preventDefault();
    this.showAt(xs[i]);
  }

  // Show the crosshair and values at data x, as hovering there would.
  showAt(x) {
    const { m, w, hgt } = this.layout();
    const b = this.bounds();
    const px = m.left + ((x - b.xMin) / (b.xMax - b.xMin || 1)) * w;
    this.hoverX = x;
    this.draw();
    this.tip(at(this.canvas, px, m.top + hgt / 3), x);
  }

  // A sentence for screen readers: what each line shows, and where it ends.
  summary() {
    const parts = [];
    for (const s of this.series) {
      const last = s.points[s.points.length - 1];
      parts.push(last ? `${s.name}: ${s.points.length} points, latest ${this.formatY(last[1])} at ${this.xLabel} ${this.formatX(last[0])}` : `${s.name}: no data yet`);
    }
    for (const r of this.refs) parts.push(`${r.label} line at ${this.formatY(r.y)}`);
    const keys = this.onPick ? 'Use the left and right arrow keys to read values, and Enter to pick one.' : 'Use the left and right arrow keys to read values.';
    return `${this.yLabel ? `${this.yLabel} by ${this.xLabel}. ` : ''}${parts.join('. ')}. ${keys}`;
  }

  // series: [{ name, color: '--series-1', points: [[x, y], ...], dashed }]
  // refs: horizontal reference lines [{ y, label }]
  // marks: x positions to highlight with a dot on the first series [x, ...]
  setData({ series = this.series, refs = this.refs, marks = this.marks } = {}) {
    this.series = series;
    this.refs = refs;
    this.marks = marks;
    clear(this.legend);
    if (series.length > 1) {
      for (const s of series) {
        this.legend.append(h('span', { class: 'legend-item' },
          h('span', { class: `swatch line${s.dots ? ' dots' : ''}${s.dashed ? ' dashed-line' : ''}`, style: { color: `var(${s.color})` } }), s.name));
      }
    }
    for (const r of refs) {
      this.legend.append(h('span', { class: 'legend-item' }, h('span', { class: 'swatch dashed' }), r.label));
    }
    this.canvas.setAttribute('aria-label', this.summary());
    this.draw();
  }

  bounds() {
    let xMax = 1;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const s of this.series) {
      for (const [x, y] of s.points) {
        if (x > xMax) xMax = x;
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
    for (const r of this.refs) {
      if (r.y < yMin) yMin = r.y;
      if (r.y > yMax) yMax = r.y;
    }
    if (!isFinite(yMin)) {
      yMin = 0;
      yMax = 1;
    }
    const pad = (yMax - yMin) * 0.08 || Math.max(0.5, Math.abs(yMax) * 0.05); // flat data: pad by its size
    return { xMin: 0, xMax, yMin: Math.max(0, yMin - pad), yMax: yMax + pad };
  }

  layout() {
    const m = { left: 48, right: 16, top: 10, bottom: 34 };
    return { m, w: this.width - m.left - m.right, hgt: this.height - m.top - m.bottom };
  }

  xAt(e) {
    const rect = this.canvas.getBoundingClientRect();
    const { m, w } = this.layout();
    const b = this.bounds();
    const px = e.clientX - rect.left - m.left;
    if (px < -10 || px > w + 10) return null;
    const x = b.xMin + (px / w) * (b.xMax - b.xMin);
    // snap to the nearest real data point
    let best = null;
    let bestD = Infinity;
    for (const s of this.series) {
      for (const [sx] of s.points) {
        const d = Math.abs(sx - x);
        if (d < bestD) {
          bestD = d;
          best = sx;
        }
      }
    }
    return best;
  }

  hover(e) {
    const x = this.xAt(e);
    this.hoverX = x;
    this.draw();
    if (x === null) return hideTip();
    this.tip(e, x);
  }

  tip(e, x) {
    const lines = [h('div', { class: 'tip-title' }, `${this.xLabel} ${this.formatX(x)}`)];
    for (const s of this.series) {
      const pt = nearest(s.points, x);
      if (pt) {
        lines.push(h('div', { class: 'tip-row' },
          h('span', { class: 'swatch', style: { background: `var(${s.color})` } }),
          `${s.name}: ${this.formatY(pt[1])}`));
      }
    }
    for (const r of this.refs) lines.push(h('div', { class: 'tip-row muted' }, `${r.label}: ${this.formatY(r.y)}`));
    if (this.onPick) lines.push(h('div', { class: 'tip-row muted' }, 'Click or press Enter to see this moment'));
    showTip(e, h('div', {}, lines));
  }

  draw() {
    const ctx = sizeCanvas(this.canvas, this.width, this.height);
    const { m, w, hgt } = this.layout();
    const b = this.bounds();
    const X = (x) => m.left + ((x - b.xMin) / (b.xMax - b.xMin || 1)) * w;
    const Y = (y) => m.top + hgt - ((y - b.yMin) / (b.yMax - b.yMin || 1)) * hgt;
    const grid = cssVar('--grid');
    const muted = cssVar('--text-secondary');

    ctx.font = FONT;
    ctx.fillStyle = muted;
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const t of niceTicks(b.yMin, b.yMax, 4)) {
      const y = Y(t);
      ctx.beginPath();
      ctx.moveTo(m.left, y);
      ctx.lineTo(m.left + w, y);
      ctx.stroke();
      ctx.fillText(t.toFixed(t < 10 ? 1 : 0), m.left - 6, y);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let lastLabel = null;
    for (const t of niceTicks(b.xMin, b.xMax, 6)) {
      const label = String(this.formatX(t));
      if (label !== lastLabel) ctx.fillText(label, X(t), m.top + hgt + 6); // short runs: no "0 0 0 1 1 1"
      lastLabel = label;
    }
    if (this.xLabel) {
      ctx.textAlign = 'right';
      ctx.fillText(this.xLabel, m.left + w, m.top + hgt + 20);
    }
    if (this.yLabel) {
      ctx.save();
      ctx.translate(12, m.top + hgt / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.yLabel, 0, 0);
      ctx.restore();
    }

    // reference lines
    ctx.setLineDash([5, 4]);
    for (const r of this.refs) {
      const y = Y(r.y);
      ctx.strokeStyle = muted;
      ctx.beginPath();
      ctx.moveTo(m.left, y);
      ctx.lineTo(m.left + w, y);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(r.label, m.left + 6, y - 3);
    }
    ctx.setLineDash([]);

    // series
    for (const s of this.series) {
      if (!s.points.length) continue;
      ctx.strokeStyle = cssVar(s.color);
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      if (s.dashed) ctx.setLineDash([6, 4]);
      if (s.dots && !s.dashed) ctx.setLineDash([2, 3]); // dotted line + markers: tells it apart without color
      ctx.beginPath();
      s.points.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      ctx.stroke();
      ctx.setLineDash([]);
      if (s.points.length === 1 || s.dots) {
        for (const [x, y] of s.points) dot(ctx, X(x), Y(y), 4, cssVar(s.color), cssVar('--surface-2'));
      }
    }

    // highlighted marks (for example the sample being viewed)
    const first = this.series[0];
    if (first) {
      for (const mx of this.marks) {
        const pt = nearest(first.points, mx);
        if (pt) dot(ctx, X(pt[0]), Y(pt[1]), 6, cssVar(first.color), cssVar('--surface'));
      }
    }

    // crosshair
    if (this.hoverX !== null && this.hoverX !== undefined) {
      ctx.strokeStyle = muted;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(X(this.hoverX), m.top);
      ctx.lineTo(X(this.hoverX), m.top + hgt);
      ctx.stroke();
      for (const s of this.series) {
        const pt = nearest(s.points, this.hoverX);
        if (pt) dot(ctx, X(pt[0]), Y(pt[1]), 4, cssVar(s.color), cssVar('--surface'));
      }
    }
  }
}

function nearest(points, x) {
  let best = null;
  let bestD = Infinity;
  for (const p of points) {
    const d = Math.abs(p[0] - x);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

function dot(ctx, x, y, r, fill, ring) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = ring;
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Colors for heatmaps
// ---------------------------------------------------------------------------
function hexToRgb(hex) {
  const v = hex.replace('#', '');
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function rampColor(stops, t) {
  t = Math.min(1, Math.max(0, t));
  const pos = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(pos));
  const f = pos - i;
  const a = stops[i];
  const b = stops[i + 1];
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`;
}

export function sequentialColor(t) {
  const stops = cssVar('--heat-ramp').split(',').map((s) => hexToRgb(s.trim()));
  return rampColor(stops, t);
}

// Readable text on top of a background color, in either theme.
function inkFor(rgb) {
  const [r, g, b] = rgb.match(/\d+/g).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.28 ? '#ffffff' : '#1f2328';
}

// Shade an element by t in [0, 1] on the sequential ramp, with readable text.
// It is shaded again automatically when the theme changes.
export function shade(el, t) {
  const bg = sequentialColor(t);
  el.dataset.shade = String(t);
  el.style.background = bg;
  el.style.color = inkFor(bg);
  return el;
}

// Same for t in [-1, 1] on the diverging ramp (no text on these).
export function shadeDiverging(el, t) {
  el.dataset.shadeDiv = String(t);
  el.style.background = divergingColor(t);
  return el;
}

export function divergingColor(t) {
  // t in [-1, 1]: negative = blue, 0 = neutral gray, positive = red
  const neg = cssVar('--div-neg').split(',').map((s) => hexToRgb(s.trim()));
  const pos = cssVar('--div-pos').split(',').map((s) => hexToRgb(s.trim()));
  return t < 0 ? rampColor(neg, -t) : rampColor(pos, t);
}

// ---------------------------------------------------------------------------
// Heatmap: a grid of cells, darker = bigger.
// ---------------------------------------------------------------------------
export class Heatmap {
  constructor({ rowLabels = [], colLabels = [], cell = 18, onHover = null, onClick = null, diverging = false, gamma = 0.5, rowTitle = '', colTitle = '' } = {}) {
    this.rowLabels = rowLabels;
    this.colLabels = colLabels;
    this.cell = cell;
    this.onHover = onHover;
    this.onClick = onClick;
    this.diverging = diverging;
    this.gamma = gamma;
    this.rowTitle = rowTitle;
    this.colTitle = colTitle;
    this.values = null;
    this.selectedRow = -1;
    this.cursor = null; // the cell reached by keyboard
    this.canvas = h('canvas', { class: 'chart-canvas heatmap', role: 'img', 'aria-roledescription': 'heatmap' });
    if (onHover || onClick) this.canvas.tabIndex = 0;
    this.el = h('div', { class: 'chart heatmap-wrap' }, this.canvas);
    this.canvas.addEventListener('pointermove', (e) => {
      const hit = this.hit(e);
      if (!hit) return hideTip();
      this.canvas.style.cursor = this.onClick ? 'pointer' : 'default';
      if (this.onHover) this.onHover(hit.r, hit.c, e);
    });
    this.canvas.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hideTip());
    this.canvas.addEventListener('click', (e) => {
      const hit = this.hit(e);
      if (hit && this.onClick) this.onClick(hit.r, hit.c);
    });
    this.canvas.addEventListener('keydown', (e) => this.key(e));
    this.canvas.addEventListener('blur', () => {
      this.cursor = null;
      hideTip();
      this.draw();
    });
    register(this);
  }

  key(e) {
    const rows = this.rowLabels.length;
    const cols = this.colLabels.length;
    if (!rows || !cols) return;
    const c0 = this.cursor || { r: Math.max(0, this.selectedRow), c: 0 };
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dr, dc] = this.cursor ? moves[e.key] : [0, 0];
      this.cursor = { r: Math.min(rows - 1, Math.max(0, c0.r + dr)), c: Math.min(cols - 1, Math.max(0, c0.c + dc)) };
      this.draw();
      const { left, top } = this.margins();
      if (this.onHover) this.onHover(this.cursor.r, this.cursor.c, at(this.canvas, left + (this.cursor.c + 1) * this.cell, top + (this.cursor.r + 1) * this.cell));
    } else if ((e.key === 'Enter' || e.key === ' ') && this.cursor && this.onClick) {
      e.preventDefault();
      this.onClick(this.cursor.r, this.cursor.c);
    }
  }

  setData(values, { rowLabels = this.rowLabels, colLabels = this.colLabels, max = null } = {}) {
    this.values = values;
    this.rowLabels = rowLabels;
    this.colLabels = colLabels;
    let m = max;
    if (m === null) {
      m = 0;
      for (let i = 0; i < values.length; i++) m = Math.max(m, Math.abs(values[i]));
    }
    this.max = m || 1;
    this.draw();
  }

  margins() {
    return { left: 30 + (this.rowTitle ? 16 : 0), top: 30 + (this.colTitle ? 16 : 0) };
  }

  hit(e) {
    const rect = this.canvas.getBoundingClientRect();
    const { left, top } = this.margins();
    const c = Math.floor((e.clientX - rect.left - left) / this.cell);
    const r = Math.floor((e.clientY - rect.top - top) / this.cell);
    if (r < 0 || c < 0 || r >= this.rowLabels.length || c >= this.colLabels.length) return null;
    return { r, c };
  }

  draw() {
    if (!this.values) return;
    const rows = this.rowLabels.length;
    const cols = this.colLabels.length;
    const { left, top } = this.margins();
    const cs = this.cell;
    const width = left + cols * cs + 4;
    const height = top + rows * cs + 4;
    const ctx = sizeCanvas(this.canvas, width, height);
    const surface = cssVar('--surface');
    const muted = cssVar('--text-secondary');
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = this.values[r * cols + c];
        let color;
        if (this.diverging) color = divergingColor(Math.sign(v) * Math.pow(Math.abs(v) / this.max, this.gamma));
        else color = sequentialColor(Math.pow(Math.max(0, v) / this.max, this.gamma));
        ctx.fillStyle = color;
        ctx.fillRect(left + c * cs, top + r * cs, cs - 1, cs - 1);
      }
    }
    ctx.font = MONO;
    ctx.fillStyle = muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let c = 0; c < cols; c++) ctx.fillText(this.colLabels[c], left + c * cs + cs / 2, top - 10);
    for (let r = 0; r < rows; r++) ctx.fillText(this.rowLabels[r], left - 12, top + r * cs + cs / 2);
    ctx.font = FONT;
    if (this.colTitle) {
      ctx.textAlign = 'left';
      ctx.fillText(this.colTitle, left, 9);
    }
    if (this.rowTitle) {
      ctx.save();
      ctx.translate(9, top + (rows * cs) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.fillText(this.rowTitle, 0, 0);
      ctx.restore();
    }
    if (this.selectedRow >= 0) {
      ctx.strokeStyle = cssVar('--accent');
      ctx.lineWidth = 2;
      ctx.strokeRect(left - 1, top + this.selectedRow * cs - 1, cols * cs + 1, cs + 1);
    }
    if (this.cursor) {
      ctx.strokeStyle = cssVar('--text');
      ctx.lineWidth = 2;
      ctx.strokeRect(left + this.cursor.c * cs - 1, top + this.cursor.r * cs - 1, cs + 1, cs + 1);
    }
    ctx.fillStyle = surface;
    const keys = this.onClick ? ' Arrow keys move between cells; Enter selects a row.' : ' Arrow keys move between cells.';
    this.canvas.setAttribute('aria-label', `${this.rowTitle || 'rows'} by ${this.colTitle || 'columns'}: ${rows} by ${cols} cells, darker means larger.${this.canvas.tabIndex >= 0 ? keys : ''}`);
  }
}

// ---------------------------------------------------------------------------
// Scatter plot with text labels (embedding maps).
// points: [{ x, y, label, group: 0..2, faded, big }], lines: [[fromIndex, toIndex]]
// ---------------------------------------------------------------------------
export class Scatter {
  constructor({ height = 360, onHover = null, onClick = null, groups = [] } = {}) {
    this.height = height;
    this.onHover = onHover;
    this.onClick = onClick;
    this.groups = groups;
    this.points = [];
    this.lines = [];
    this.cursor = -1; // the point reached by keyboard
    this.selected = -1; // a point to ring, e.g. the chunk being read
    this.canvas = h('canvas', { class: 'chart-canvas', role: 'img', 'aria-roledescription': 'scatter plot' });
    if (onHover || onClick) this.canvas.tabIndex = 0;
    this.legend = h('div', { class: 'legend' });
    this.el = h('div', { class: 'chart' }, this.legend, this.canvas);
    this.width = 600;
    observeWidth(this.el, (w) => {
      this.width = w;
      this.draw();
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const i = this.hit(e);
      this.canvas.style.cursor = i >= 0 && this.onClick ? 'pointer' : 'default';
      if (i < 0) return hideTip();
      if (this.onHover) this.onHover(i, e);
    });
    this.canvas.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hideTip());
    this.canvas.addEventListener('click', (e) => {
      const i = this.hit(e);
      if (i >= 0 && this.onClick) this.onClick(i);
    });
    this.canvas.addEventListener('keydown', (e) => {
      const n = this.points.length;
      if (!n) return;
      if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        this.cursor = this.cursor < 0 ? (d > 0 ? 0 : n - 1) : (this.cursor + d + n) % n;
        this.draw();
        const [x, y] = this.project()(this.points[this.cursor]);
        if (this.onHover) this.onHover(this.cursor, at(this.canvas, x, y));
      } else if ((e.key === 'Enter' || e.key === ' ') && this.cursor >= 0 && this.onClick) {
        e.preventDefault();
        this.onClick(this.cursor);
      }
    });
    this.canvas.addEventListener('blur', () => {
      this.cursor = -1;
      hideTip();
      this.draw();
    });
    register(this);
  }

  setData(points, lines = []) {
    this.points = points;
    this.lines = lines;
    clear(this.legend);
    this.groups.forEach((g, i) => {
      this.legend.append(h('span', { class: 'legend-item' },
        h('span', { class: `swatch${i === 1 && points.some((p) => p.star) ? ' star' : ''}`, style: { background: `var(--series-${i + 1})` } }), g));
    });
    const counts = this.groups.map((g, i) => `${points.filter((p) => (p.group ?? 0) === i).length} ${g}`).join(', ');
    this.canvas.setAttribute('aria-label', `A 2D map of ${points.length} points (${counts}). Nearby points are similar.${this.canvas.tabIndex >= 0 ? ' Arrow keys step through the points.' : ''}`);
    this.draw();
  }

  project() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of this.points) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    const pad = 22;
    const w = this.width - pad * 2;
    const hgt = this.height - pad * 2;
    const sx = (x1 - x0) || 1;
    const sy = (y1 - y0) || 1;
    return (p) => [pad + ((p.x - x0) / sx) * w, pad + hgt - ((p.y - y0) / sy) * hgt];
  }

  hit(e) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const P = this.project();
    let best = -1;
    let bestD = 14 * 14;
    this.points.forEach((p, i) => {
      const [x, y] = P(p);
      const d = (x - mx) ** 2 + (y - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  draw() {
    const ctx = sizeCanvas(this.canvas, this.width, this.height);
    if (!this.points.length) return;
    const P = this.project();
    const surface = cssVar('--surface');
    ctx.strokeStyle = cssVar('--series-2');
    ctx.lineWidth = 2;
    for (const [a, b] of this.lines) {
      const [x1, y1] = P(this.points[a]);
      const [x2, y2] = P(this.points[b]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.font = MONO;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const order = this.points.map((p, i) => i).sort((a, b) => (this.points[a].big ? 1 : 0) - (this.points[b].big ? 1 : 0));
    for (const i of order) {
      const p = this.points[i];
      const [x, y] = P(p);
      ctx.globalAlpha = p.faded ? 0.3 : 1;
      const color = cssVar(`--series-${(p.group ?? 0) + 1}`);
      if (p.star) drawStar(ctx, x, y, 9, color, surface);
      else dot(ctx, x, y, p.big ? 7 : 5, color, surface);
      if (i === this.cursor || i === this.selected) {
        ctx.beginPath();
        ctx.arc(x, y, 11, 0, Math.PI * 2);
        ctx.strokeStyle = cssVar('--text');
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (p.label) {
        ctx.fillStyle = cssVar('--text');
        ctx.fillText(p.label, x + 8, y);
      }
    }
    ctx.globalAlpha = 1;
  }
}

function drawStar(ctx, x, y, r, fill, ring) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = ring;
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Probability bars (HTML). items: [{ label, value, note, highlight, onClick }]
// ---------------------------------------------------------------------------
// An item with `rank` gets a rank column; `ariaLabel` names a clickable row for screen readers.
export function barList(items, { max = null, format = (v) => `${(v * 100).toFixed(1)}%`, color = '--series-1', mono = true } = {}) {
  let top = max;
  if (top === null) {
    top = 1e-9;
    for (const i of items) if (i.value > top) top = i.value;
  }
  const ranked = items.some((i) => i.rank !== undefined);
  return h('div', { class: `bars${ranked ? ' ranked' : ''}` }, items.map((item) => {
    const row = h(item.onClick ? 'button' : 'div', {
      class: `bar-row${item.highlight ? ' highlight' : ''}${item.onClick ? ' clickable' : ''}`,
      onclick: item.onClick,
      type: item.onClick ? 'button' : undefined,
      title: item.title,
      'aria-label': item.ariaLabel,
    },
    ranked ? h('span', { class: 'bar-rank' }, item.rank !== undefined ? `#${item.rank}` : '') : null,
    h('span', { class: `bar-label${mono ? ' mono' : ''}` }, item.label),
    h('span', { class: 'bar-track' },
      h('span', { class: 'bar-fill', style: { width: `${Math.max(0.5, (item.value / top) * 100)}%`, background: `var(${item.color || color})` } })),
    h('span', { class: 'bar-value' }, item.note ?? format(item.value)));
    return row;
  }));
}

// Draw a bar list into `container`. Each bar glides from its previous length
// to the new one (or grows from zero the first time), with a little spring.
export function renderBars(container, items, opts) {
  const before = [...container.querySelectorAll('.bar-fill')].map((f) => f.style.width);
  const list = barList(items, opts);
  const fills = [...list.querySelectorAll('.bar-fill')];
  const targets = fills.map((f) => f.style.width);
  fills.forEach((f, i) => { f.style.width = before[i] ?? '0%'; });
  container.replaceChildren(list);
  void list.offsetWidth; // let the browser see the starting widths first
  fills.forEach((f, i) => { f.style.width = targets[i]; });
  return list;
}
