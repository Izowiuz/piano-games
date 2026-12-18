// Drawing helpers for the games' statistics handlers (shared/stats.js):
// a progress grid (items x attempts), a curve of one item over its
// attempts, and the color scale from slow to fast.

const NS = "http://www.w3.org/2000/svg";

export function svgEl(name, attrs = {}, parent = null) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
}

export function htmlEl(name, cls, parent = null) {
    const e = document.createElement(name);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
}

// A block of a statistics section: a heading and a note under the chart.
// Returns {block, body}: draw the chart into body.
export function statBlock(parent, title, note) {
    const block = htmlEl("div", "stat-block", parent);
    if (title) htmlEl("h3", "sub-title", block).textContent = title;
    const body = htmlEl("div", "", block);
    if (note) htmlEl("p", "stat-note", block).textContent = note;
    return { block, body };
}

const quantile = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;

// A scale over times (ms): fast (the 10th percentile) to slow (the 90th).
// color(ms, ok): a miss is the wrong color; a hit goes from the line color
// (slow) to the hit color (fast).
export function speedScale(times) {
    const s = [...times].sort((a, b) => a - b);
    const lo = quantile(s, 0.1);
    const hi = Math.max(quantile(s, 0.9), lo + 1);
    return {
        lo, hi,
        color(ms, ok) {
            if (!ok) return "var(--wrong)";
            const p = Math.round(100 * Math.min(1, Math.max(0, (hi - ms) / (hi - lo))));
            return `color-mix(in srgb, var(--hit) ${15 + Math.round(p * 0.85)}%, var(--line))`;
        },
    };
}

// rows: [{label, cells: [{color}]}], the newest cell last. Draws the last
// `columns` cells of each row, right-aligned, so the columns line up by
// recency.
export function progressGrid(parent, rows, { columns = 40, cell = 12, gap = 2, labelWidth = null } = {}) {
    labelWidth ??= Math.max(44, 8 + 6 * Math.max(...rows.map((r) => r.label.length)));
    const w = labelWidth + columns * (cell + gap);
    const h = rows.length * (cell + gap);
    const svg = svgEl("svg", { viewBox: `0 0 ${w} ${h}`, class: "stat-grid", role: "img" }, parent);
    svg.style.maxWidth = w * 1.6 + "px";
    rows.forEach((r, i) => {
        const y = i * (cell + gap);
        const label = svgEl("text", { x: labelWidth - 6, y: y + cell - 2, "text-anchor": "end", class: "stat-label" }, svg);
        label.textContent = r.label;
        const shown = r.cells.slice(-columns);
        shown.forEach((c, j) => {
            const x = labelWidth + (columns - shown.length + j) * (cell + gap);
            svgEl("rect", { x, y, width: cell, height: cell, rx: 2, fill: c.color }, svg);
        });
    });
    return svg;
}

// points: [{v (ms), ok, start (ms since 1970)}] of one item, oldest first.
// marks: times (ms since 1970) of lessons, drawn as dashed lines before the
// first attempt after them. A moving average (window 5) of the times; a
// time above the top of the chart sits at the top.
export function itemCurve(parent, points, marks, scale, { width = 640, height = 200 } = {}) {
    const pad = { l: 36, r: 8, t: 8, b: 20 };
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, class: "stat-curve", role: "img" }, parent);
    if (!points.length) return svg;
    const top = scale.hi * 1.2;
    const x = (i) => pad.l + (points.length === 1 ? 0.5 : i / (points.length - 1)) * (width - pad.l - pad.r);
    const y = (v) => pad.t + (1 - Math.min(v, top) / top) * (height - pad.t - pad.b);
    for (const v of ticks(top)) {
        svgEl("line", { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), class: "stat-grid-line" }, svg);
        const t = svgEl("text", { x: pad.l - 4, y: y(v) + 3, "text-anchor": "end", class: "stat-label" }, svg);
        t.textContent = String(+(v / 1000).toFixed(1));
    }
    for (const m of marks) {
        const i = points.findIndex((p) => p.start >= m);
        if (i <= 0) continue;
        const xm = (x(i - 1) + x(i)) / 2;
        svgEl("line", { x1: xm, x2: xm, y1: pad.t, y2: height - pad.b, class: "stat-mark" }, svg);
    }
    const avg = [];
    points.forEach((p, i) => {
        const win = points.slice(Math.max(0, i - 4), i + 1);
        avg.push([x(i), y(win.reduce((s, q) => s + q.v, 0) / win.length)]);
    });
    if (avg.length > 1) svgEl("polyline", { points: avg.map((p) => p.join(",")).join(" "), class: "stat-avg" }, svg);
    points.forEach((p, i) => {
        svgEl("circle", { cx: x(i), cy: y(p.v), r: 3.5, fill: p.ok ? "var(--hit)" : "var(--wrong)" }, svg);
    });
    return svg;
}

// Round tick values (ms) from 0 up to top, about 4 of them.
function ticks(top) {
    const raw = top / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((f) => f * mag).find((s) => s >= raw);
    const out = [];
    for (let v = 0; v <= top; v += step) out.push(v);
    return out;
}

// A confusion matrix: rows are the asked items, columns the answers.
// counts: Map "row|col" -> n. A cell's color: its share of the row; the
// diagonal (right answers) in the hit color, the rest in the wrong color.
export function confusionMatrix(parent, labels, counts, { cell = 22, labelWidth = 40 } = {}) {
    const n = labels.length;
    const w = labelWidth + n * cell;
    const svg = svgEl("svg", { viewBox: `0 0 ${w} ${w}`, class: "stat-matrix", role: "img" }, parent);
    svg.style.maxWidth = w * 1.6 + "px";
    labels.forEach((l, i) => {
        const x = labelWidth + i * cell + cell / 2;
        svgEl("text", { x, y: labelWidth - 6, "text-anchor": "middle", class: "stat-label" }, svg).textContent = l;
        svgEl("text", { x: labelWidth - 6, y: labelWidth + i * cell + cell / 2 + 3, "text-anchor": "end", class: "stat-label" }, svg).textContent = l;
    });
    labels.forEach((row, i) => {
        const total = labels.reduce((s, col) => s + (counts.get(`${row}|${col}`) ?? 0), 0);
        labels.forEach((col, j) => {
            const c = counts.get(`${row}|${col}`) ?? 0;
            const p = total ? Math.round(100 * c / total) : 0;
            const color = c ? `color-mix(in srgb, var(${i === j ? "--hit" : "--wrong"}) ${15 + Math.round(p * 0.85)}%, var(--card))` : "var(--line)";
            svgEl("rect", { x: labelWidth + j * cell + 1, y: labelWidth + i * cell + 1, width: cell - 2, height: cell - 2, rx: 2, fill: color }, svg);
            if (c) {
                svgEl("text", { x: labelWidth + j * cell + cell / 2, y: labelWidth + i * cell + cell / 2 + 3, "text-anchor": "middle", class: "stat-label" }, svg).textContent = c;
            }
        });
    });
    return svg;
}

// Value tiles: cells [[label, value]].
export function tiles(parent, cells) {
    const box = htmlEl("div", "stats", parent);
    for (const [label, value] of cells) {
        const s = htmlEl("div", "stat", box);
        htmlEl("span", "value", s).textContent = value;
        htmlEl("span", "label", s).textContent = label;
    }
    return box;
}

const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const localDay = (ms) => dayOf(new Date(ms));

// A practice calendar of the last 53 weeks: columns are weeks (Monday on
// top), a cell's color the minutes of the day against the busiest day; a
// lesson day has an outline. minutes: Map day ("YYYY-MM-DD") -> minutes.
export function calendar(parent, minutes, lessonDays, { cell = 12, gap = 2, lang = "en" } = {}) {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - 52 * 7 - ((start.getDay() + 6) % 7));
    const top = 14;
    const w = 53 * (cell + gap);
    const svg = svgEl("svg", { viewBox: `0 0 ${w} ${top + 7 * (cell + gap)}`, class: "stat-calendar", role: "img" }, parent);
    const max = Math.max(1, ...minutes.values());
    let lastMonth = -1;
    for (let d = new Date(start), i = 0; d <= today; d.setDate(d.getDate() + 1), i++) {
        const col = Math.floor(i / 7);
        const row = i % 7;
        if (row === 0 && d.getMonth() !== lastMonth) {
            lastMonth = d.getMonth();
            svgEl("text", { x: col * (cell + gap), y: 10, class: "stat-label" }, svg).textContent =
                d.toLocaleDateString(lang, { month: "short" });
        }
        const key = dayOf(d);
        const m = minutes.get(key) ?? 0;
        const fill = m ? `color-mix(in srgb, var(--accent) ${20 + Math.round(80 * m / max)}%, var(--card))` : "var(--line)";
        const r = svgEl("rect", { x: col * (cell + gap), y: top + row * (cell + gap), width: cell, height: cell, rx: 2, fill }, svg);
        if (lessonDays.has(key)) r.setAttribute("class", "stat-lesson");
        const tip = svgEl("title", {}, r);
        tip.textContent = `${key}  ${Math.round(m)}`;
    }
    return svg;
}

// The main chart of a game: x the attempt number, the value (ms, left
// axis) and the share of clean attempts (%, right axis), both as moving
// averages over `smooth` attempts; faint dots are the single values.
export function trendChart(parent, points, smooth, { width = 640, height = 220 } = {}) {
    const pad = { l: 36, r: 36, t: 8, b: 20 };
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, class: "stat-trend", role: "img" }, parent);
    if (points.length < 2) return svg;
    const sorted = points.map((p) => p.v).sort((a, b) => a - b);
    const top = sorted[Math.floor(0.95 * (sorted.length - 1))] * 1.2;
    const x = (i) => pad.l + (i / (points.length - 1)) * (width - pad.l - pad.r);
    const yv = (v) => pad.t + (1 - Math.min(v, top) / top) * (height - pad.t - pad.b);
    const yp = (p) => pad.t + (1 - p / 100) * (height - pad.t - pad.b);
    for (const v of ticks(top)) {
        svgEl("line", { x1: pad.l, x2: width - pad.r, y1: yv(v), y2: yv(v), class: "stat-grid-line" }, svg);
        svgEl("text", { x: pad.l - 4, y: yv(v) + 3, "text-anchor": "end", class: "stat-label" }, svg).textContent = String(+(v / 1000).toFixed(1));
    }
    for (const p of [0, 50, 100]) {
        svgEl("text", { x: width - pad.r + 4, y: yp(p) + 3, class: "stat-label stat-ok-label" }, svg).textContent = p + "%";
    }
    for (let n = 0; n < points.length; n++) svgEl("circle", { cx: x(n), cy: yv(points[n].v), r: 2, class: "stat-dot" }, svg);
    const v = [];
    const ok = [];
    for (let n = 0; n < points.length; n++) {
        const win = points.slice(Math.max(0, n - smooth + 1), n + 1);
        v.push([x(n), yv(win.reduce((s, q) => s + q.v, 0) / win.length)]);
        ok.push([x(n), yp(100 * win.filter((q) => q.ok).length / win.length)]);
    }
    svgEl("polyline", { points: ok.map((p) => p.join(",")).join(" "), class: "stat-ok" }, svg);
    svgEl("polyline", { points: v.map((p) => p.join(",")).join(" "), class: "stat-avg" }, svg);
    return svg;
}

// A smoothness slider (1..max) under a chart: onChange(n).
export function smoothSlider(parent, value, max, onChange) {
    const input = htmlEl("input", "stat-smooth", parent);
    input.type = "range";
    input.min = "1";
    input.max = String(max);
    input.value = String(value);
    input.addEventListener("input", () => onChange(Number(input.value)));
    return input;
}
