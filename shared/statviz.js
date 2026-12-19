// Drawing helpers for the games' statistics handlers (shared/stats.js):
// value tiles, a trend chart, a progress grid (items x attempts), a curve of
// one item over its attempts, a confusion matrix and a practice calendar.
//
// The charts use D3 (vendor/d3, loaded by the page as the global d3). Each
// chart draws at the width of its holder and draws again when the width
// changes, so the text keeps its size. A hover shows the values under the
// pointer in a tooltip (.tip).

import { effective } from "./settings.js";
import { t } from "./i18n.js";

// D3 is read when a chart draws: a game page loads it only when its
// statistics panel opens (ui.js statsPanel).
let d3 = globalThis.d3;
const NS = "http://www.w3.org/2000/svg";
// The labels of the values in the tooltips.
const TIP = {
    meanTime: t("mean time"), clean: t("clean attempts"), time: t("time"),
    practice: t("practice time"), answers: t("answers"), share: t("share of the row"),
};
const lang = () => (effective().language === "pl" ? "pl" : "en");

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
    const body = htmlEl("div", "stat-body", block);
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

// ---- common parts ----

const seconds = (ms) => `${+(ms / 1000).toFixed(1)} s`;
const hoursMinutes = (min) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, "0")}`;
const dateShort = (ms) => new Date(ms).toLocaleDateString(lang(), { day: "numeric", month: "short" });
const timeShort = (ms) => new Date(ms).toLocaleTimeString(lang(), { hour: "2-digit", minute: "2-digit" });
const dateLong = (ms) => new Date(ms).toLocaleDateString(lang(), { weekday: "short", day: "numeric", month: "long", year: "numeric" });
const dateTime = (ms) => new Date(ms).toLocaleString(lang(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// A holder that calls draw(holder, width) now and again when its width
// changes. Returns the holder.
function responsive(parent, cls, draw) {
    const holder = htmlEl("div", `stat-chart ${cls}`, parent);
    let last = 0;
    const run = () => {
        const w = Math.round(holder.clientWidth);
        if (!w || w === last) return;
        last = w;
        d3 = globalThis.d3;
        holder.replaceChildren();
        draw(holder, w);
    };
    new ResizeObserver(run).observe(holder);
    run();
    return holder;
}

// A tooltip in holder. show(x, y, head, rows): rows [[color|null,
// label|null, value]].
function tooltip(holder) {
    const tip = htmlEl("div", "tip", holder);
    tip.hidden = true;
    return {
        show(x, y, head, rows = []) {
            tip.replaceChildren();
            htmlEl("b", "", tip).textContent = head;
            for (const [color, label, value] of rows) {
                const r = htmlEl("div", "tip-row", tip);
                if (color) htmlEl("i", "tip-swatch", r).style.background = color;
                if (label) htmlEl("span", "tip-label", r).textContent = label;
                htmlEl("span", "tip-value", r).textContent = value;
            }
            tip.hidden = false;
            const w = holder.clientWidth;
            const tw = tip.offsetWidth;
            tip.style.left = `${Math.max(tw / 2, Math.min(w - tw / 2, x))}px`;
            tip.style.top = `${y}px`;
        },
        hide() { tip.hidden = true; },
    };
}

// A moving mean of f over the last n points.
function moving(points, n, f) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
        sum += f(points[i]);
        if (i >= n) sum -= f(points[i - n]);
        out.push(sum / Math.min(n, i + 1));
    }
    return out;
}

// Ticks on an attempt axis: about one per 110 px, labeled with the date of
// the attempt.
function dateAxis(g, x, points, width) {
    const n = points.length;
    const count = Math.max(2, Math.floor(width / 110));
    const idx = [...new Set(d3.range(count).map((k) => Math.round(k * (n - 1) / (count - 1))))];
    // All in about one day: the hour instead of the date.
    const oneDay = points[n - 1].start - points[0].start < 36 * 3600e3;
    const label = (i) => (oneDay ? timeShort(points[i].start) : dateShort(points[i].start));
    g.call(d3.axisBottom(x).tickValues(idx).tickFormat(label).tickSizeOuter(0));
}

// The index of the point nearest to the pointer.
function nearest(x, n, event, el) {
    const [px] = d3.pointer(event, el.ownerSVGElement ?? el);
    return Math.max(0, Math.min(n - 1, Math.round(x.invert(px))));
}

// Lesson lines between the attempts before and after each lesson.
function lessonLines(g, x, points, marks, top, bottom) {
    for (const m of marks) {
        const i = points.findIndex((p) => p.start >= m);
        if (i <= 0) continue;
        const xm = (x(i - 1) + x(i)) / 2;
        g.append("line").attr("class", "stat-mark").attr("x1", xm).attr("x2", xm).attr("y1", top).attr("y2", bottom);
    }
}

// ---- charts ----

// rows: [{label, cells: [{color, v, ok, start}]}], the newest cell last.
// Draws the last cells of each row that fit, right-aligned, so the columns
// line up by recency.
export function progressGrid(parent, rows) {
    return responsive(parent, "stat-grid", (holder, width) => {
        const labelWidth = Math.max(44, 12 + 7 * Math.max(...rows.map((r) => r.label.length)));
        const gap = 3;
        const longest = Math.max(1, ...rows.map((r) => r.cells.length));
        const columns = Math.max(10, Math.min(longest, Math.floor((width - labelWidth) / (14 + gap))));
        const cell = Math.max(8, Math.min(18, Math.floor((width - labelWidth) / columns) - gap));
        const h = rows.length * (cell + gap);
        const svg = d3.select(holder).append("svg").attr("width", width).attr("height", h).attr("role", "img");
        const tip = tooltip(holder);
        rows.forEach((r, i) => {
            const y = i * (cell + gap);
            svg.append("text").attr("class", "stat-label").attr("x", labelWidth - 8).attr("y", y + cell / 2)
                .attr("dy", "0.35em").attr("text-anchor", "end").text(r.label);
            const shown = r.cells.slice(-columns);
            const g = svg.append("g");
            g.selectAll("rect").data(shown).join("rect")
                .attr("class", "stat-cell")
                .attr("x", (_, j) => labelWidth + (columns - shown.length + j) * (cell + gap))
                .attr("y", y).attr("width", cell).attr("height", cell).attr("rx", Math.min(4, cell / 4))
                .attr("fill", (c) => c.color)
                .on("pointerenter", function (event, c) {
                    const x = +this.getAttribute("x") + cell / 2;
                    tip.show(x, y - 4, r.label, [
                        [null, null, dateTime(c.start)],
                        [c.ok ? "var(--hit)" : "var(--wrong)", TIP.time, seconds(c.v)],
                    ]);
                })
                .on("pointerleave", () => tip.hide());
        });
    });
}

// points: [{v (ms), ok, start (ms since 1970)}] of one item, oldest first.
// marks: times (ms since 1970) of lessons, drawn as dashed lines before the
// first attempt after them. A moving mean (window 5) of the times; a time
// above the top of the chart sits at the top.
export function itemCurve(parent, points, marks, scale) {
    return responsive(parent, "stat-curve", (holder, width) => {
        if (!points.length) return;
        const height = 220;
        const m = { l: 40, r: 12, t: 12, b: 28 };
        const n = points.length;
        const x = n === 1
            ? d3.scaleLinear([-1, 1], [m.l, width - m.r])
            : d3.scaleLinear([0, n - 1], [m.l, width - m.r]);
        const y = d3.scaleLinear([0, scale.hi * 1.2], [height - m.b, m.t]).nice();
        const top = y.domain()[1];
        const svg = d3.select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "img");
        svg.append("g").attr("class", "stat-axis stat-grid-lines").attr("transform", `translate(${m.l},0)`)
            .call(d3.axisLeft(y).ticks(4).tickSize(-(width - m.l - m.r)).tickFormat((v) => +(v / 1000).toFixed(1)))
            .call((g) => g.select(".domain").remove());
        if (n > 1) dateAxis(svg.append("g").attr("class", "stat-axis").attr("transform", `translate(0,${height - m.b})`), x, points, width);
        lessonLines(svg, x, points, marks, m.t, height - m.b);
        const avg = moving(points, 5, (p) => p.v);
        if (n > 1) {
            svg.append("path").attr("class", "stat-avg")
                .attr("d", d3.line().x((_, i) => x(i)).y((v) => y(Math.min(v, top))).curve(d3.curveMonotoneX)(avg));
        }
        svg.append("g").selectAll("circle").data(points).join("circle")
            .attr("cx", (_, i) => x(i)).attr("cy", (p) => y(Math.min(p.v, top))).attr("r", 4)
            .attr("class", (p) => (p.ok ? "stat-hit" : "stat-miss"));
        const tip = tooltip(holder);
        const focus = svg.append("circle").attr("class", "stat-focus").attr("r", 7).style("display", "none");
        svg.append("rect").attr("class", "stat-overlay").attr("x", m.l).attr("y", m.t)
            .attr("width", width - m.l - m.r).attr("height", height - m.t - m.b)
            .on("pointermove", function (event) {
                const i = nearest(x, n, event, this);
                const p = points[i];
                focus.style("display", null).attr("cx", x(i)).attr("cy", y(Math.min(p.v, top)));
                tip.show(x(i), y(Math.min(p.v, top)) - 10, dateTime(p.start), [
                    [p.ok ? "var(--hit)" : "var(--wrong)", TIP.time, seconds(p.v)],
                ]);
            })
            .on("pointerleave", () => { focus.style("display", "none"); tip.hide(); });
    });
}

// A confusion matrix: rows are the asked items, columns the answers.
// counts: Map "row|col" -> n. A cell's color: its share of the row; the
// diagonal (right answers) in the hit color, the rest in the wrong color.
export function confusionMatrix(parent, labels, counts) {
    return responsive(parent, "stat-matrix", (holder, width) => {
        const n = labels.length;
        const labelWidth = 44;
        const cell = Math.max(20, Math.min(40, Math.floor((width - labelWidth) / n)));
        const size = labelWidth + n * cell;
        const svg = d3.select(holder).append("svg").attr("width", size).attr("height", size).attr("role", "img");
        const tip = tooltip(holder);
        labels.forEach((l, i) => {
            const c = labelWidth + i * cell + cell / 2;
            svg.append("text").attr("class", "stat-label").attr("x", c).attr("y", labelWidth - 10).attr("text-anchor", "middle").text(l);
            svg.append("text").attr("class", "stat-label").attr("x", labelWidth - 8).attr("y", c).attr("dy", "0.35em").attr("text-anchor", "end").text(l);
        });
        labels.forEach((row, i) => {
            const total = labels.reduce((s, col) => s + (counts.get(`${row}|${col}`) ?? 0), 0);
            labels.forEach((col, j) => {
                const c = counts.get(`${row}|${col}`) ?? 0;
                const p = total ? Math.round(100 * c / total) : 0;
                const fill = c ? `color-mix(in srgb, var(${i === j ? "--hit" : "--wrong"}) ${15 + Math.round(p * 0.85)}%, var(--card))` : "var(--line)";
                const x = labelWidth + j * cell;
                const y = labelWidth + i * cell;
                svg.append("rect").attr("class", "stat-cell").attr("x", x + 1.5).attr("y", y + 1.5)
                    .attr("width", cell - 3).attr("height", cell - 3).attr("rx", 4).attr("fill", fill)
                    .on("pointerenter", () => tip.show(x + cell / 2, y - 2, `${row} → ${col}`, [[null, TIP.answers, String(c)], [null, TIP.share, `${p}%`]]))
                    .on("pointerleave", () => tip.hide());
                if (c) {
                    svg.append("text").attr("class", "stat-label stat-count")
                        .attr("x", x + cell / 2).attr("y", y + cell / 2).attr("dy", "0.35em").attr("text-anchor", "middle").text(c);
                }
            });
        });
    });
}

// Value tiles: cells [[label, value, today?]]. today: [label, value], a
// smaller line under the value.
export function tiles(parent, cells) {
    const box = htmlEl("div", "stats", parent);
    for (const [label, value, today] of cells) {
        const s = htmlEl("div", "stat", box);
        htmlEl("span", "value", s).textContent = value;
        htmlEl("span", "label", s).textContent = label;
        if (today) {
            const sub = htmlEl("span", "today", s);
            htmlEl("span", "", sub).textContent = today[0];
            htmlEl("b", "", sub).textContent = today[1];
        }
    }
    return box;
}

const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const localDay = (ms) => dayOf(new Date(ms));

// A practice calendar of the last 53 weeks (on a narrow screen, of the
// last weeks that fit): columns are weeks (Monday on top), a cell's color
// the minutes of the day against the busiest day in four steps; a lesson
// day has an outline. minutes: Map day ("YYYY-MM-DD") -> minutes.
export function calendar(parent, minutes, lessonDays) {
    return responsive(parent, "stat-calendar", (holder, width) => {
        const left = 30;
        const top = 18;
        const gap = 3;
        const cell = Math.max(10, Math.min(20, Math.floor((width - left) / 53) - gap));
        const weeks = Math.max(8, Math.min(53, Math.floor((width - left) / (cell + gap))));
        const today = new Date();
        today.setHours(12, 0, 0, 0);
        const start = new Date(today);
        start.setDate(start.getDate() - (weeks - 1) * 7 - ((start.getDay() + 6) % 7));
        const svg = d3.select(holder).append("svg").attr("width", left + weeks * (cell + gap)).attr("height", top + 7 * (cell + gap)).attr("role", "img");
        const tip = tooltip(holder);
        const max = Math.max(1, ...minutes.values());
        const level = (m) => (m ? 1 + Math.min(3, Math.floor(4 * Math.sqrt(m / max) - 1e-9)) : 0);
        const fills = ["var(--line)", ...[30, 55, 78, 100].map((p) => `color-mix(in srgb, var(--accent) ${p}%, var(--card))`)];
        // Monday, Wednesday and Friday on the left.
        for (const row of [0, 2, 4]) {
            const d = new Date(start);
            d.setDate(d.getDate() + row);
            svg.append("text").attr("class", "stat-label").attr("x", left - 6).attr("y", top + row * (cell + gap) + cell / 2)
                .attr("dy", "0.35em").attr("text-anchor", "end").text(d.toLocaleDateString(lang(), { weekday: "short" }));
        }
        const days = [];
        for (let d = new Date(start), i = 0; d <= today; d.setDate(d.getDate() + 1), i++) {
            days.push({ i, time: d.getTime(), key: dayOf(d), month: d.getMonth() });
        }
        let lastMonth = -1;
        for (const d of days) {
            if (d.i % 7 !== 0 || d.month === lastMonth) continue;
            lastMonth = d.month;
            if (d.i / 7 > weeks - 3) continue;
            svg.append("text").attr("class", "stat-label").attr("x", left + (d.i / 7) * (cell + gap)).attr("y", 11)
                .text(new Date(d.time).toLocaleDateString(lang(), { month: "short" }));
        }
        svg.append("g").selectAll("rect").data(days).join("rect")
            .attr("x", (d) => left + Math.floor(d.i / 7) * (cell + gap))
            .attr("y", (d) => top + (d.i % 7) * (cell + gap))
            .attr("width", cell).attr("height", cell).attr("rx", Math.min(4, cell / 4))
            .attr("fill", (d) => fills[level(minutes.get(d.key) ?? 0)])
            .attr("class", (d) => `stat-cell${lessonDays.has(d.key) ? " stat-lesson" : ""}`)
            .on("pointerenter", function (_, d) {
                tip.show(+this.getAttribute("x") + cell / 2, +this.getAttribute("y") - 4, dateLong(d.time),
                    [["var(--accent)", TIP.practice, hoursMinutes(minutes.get(d.key) ?? 0)]]);
            })
            .on("pointerleave", () => tip.hide());
    });
}

// The main chart of a game: x the attempt number, the value (ms, left
// axis) and the share of clean attempts (%, right axis), both as moving
// means over `smooth` attempts; faint dots are the single values. marks:
// lesson times, as in itemCurve. changes: Map index -> [[label, before,
// after]], the changes of the game settings at that point (a colored line
// before the point; a hover near it lists the changes).
export function trendChart(parent, points, smooth, marks = [], changes = new Map()) {
    return responsive(parent, "stat-trend", (holder, width) => {
        if (points.length < 2) return;
        const height = 260;
        const m = { l: 40, r: 44, t: 12, b: 28 };
        const n = points.length;
        const sorted = points.map((p) => p.v).sort((a, b) => a - b);
        const x = d3.scaleLinear([0, n - 1], [m.l, width - m.r]);
        const yv = d3.scaleLinear([0, sorted[Math.floor(0.95 * (n - 1))] * 1.2], [height - m.b, m.t]).nice();
        const top = yv.domain()[1];
        const yp = d3.scaleLinear([0, 100], [height - m.b, m.t]);
        const svg = d3.select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "img");
        const id = `g${Math.random().toString(36).slice(2, 8)}`;
        const grad = svg.append("defs").append("linearGradient").attr("id", id).attr("x1", 0).attr("x2", 0).attr("y1", 0).attr("y2", 1);
        grad.append("stop").attr("offset", "0%").attr("stop-color", "var(--accent)").attr("stop-opacity", 0.28);
        grad.append("stop").attr("offset", "100%").attr("stop-color", "var(--accent)").attr("stop-opacity", 0);

        svg.append("g").attr("class", "stat-axis stat-grid-lines").attr("transform", `translate(${m.l},0)`)
            .call(d3.axisLeft(yv).ticks(5).tickSize(-(width - m.l - m.r)).tickFormat((v) => +(v / 1000).toFixed(1)))
            .call((g) => g.select(".domain").remove());
        svg.append("g").attr("class", "stat-axis stat-ok-axis").attr("transform", `translate(${width - m.r},0)`)
            .call(d3.axisRight(yp).tickValues([0, 50, 100]).tickFormat((p) => `${p}%`).tickSize(0).tickPadding(8))
            .call((g) => g.select(".domain").remove());
        dateAxis(svg.append("g").attr("class", "stat-axis").attr("transform", `translate(0,${height - m.b})`), x, points, width);
        lessonLines(svg, x, points, marks, m.t, height - m.b);
        const changeX = new Map([...changes.keys()].map((i) => [i, (x(i - 1) + x(i)) / 2]));
        for (const xc of changeX.values()) {
            svg.append("line").attr("class", "stat-change").attr("x1", xc).attr("x2", xc).attr("y1", m.t).attr("y2", height - m.b);
        }

        svg.append("g").selectAll("circle").data(points).join("circle")
            .attr("class", "stat-dot").attr("r", 2)
            .attr("cx", (_, i) => x(i)).attr("cy", (p) => yv(Math.min(p.v, top)));
        const v = moving(points, smooth, (p) => p.v);
        const ok = moving(points, smooth, (p) => (p.ok ? 100 : 0));
        svg.append("path").attr("fill", `url(#${id})`)
            .attr("d", d3.area().x((_, i) => x(i)).y0(height - m.b).y1((d) => yv(Math.min(d, top))).curve(d3.curveMonotoneX)(v));
        svg.append("path").attr("class", "stat-ok")
            .attr("d", d3.line().x((_, i) => x(i)).y((d) => yp(d)).curve(d3.curveMonotoneX)(ok));
        svg.append("path").attr("class", "stat-avg")
            .attr("d", d3.line().x((_, i) => x(i)).y((d) => yv(Math.min(d, top))).curve(d3.curveMonotoneX)(v));

        const tip = tooltip(holder);
        const rule = svg.append("line").attr("class", "stat-rule").attr("y1", m.t).attr("y2", height - m.b).style("display", "none");
        const fv = svg.append("circle").attr("class", "stat-focus").attr("r", 5).style("display", "none");
        const fo = svg.append("circle").attr("class", "stat-focus stat-focus-ok").attr("r", 4).style("display", "none");
        svg.append("rect").attr("class", "stat-overlay").attr("x", m.l).attr("y", m.t)
            .attr("width", width - m.l - m.r).attr("height", height - m.t - m.b)
            .on("pointermove", function (event) {
                const [px] = d3.pointer(event, this.ownerSVGElement);
                for (const [ci, xc] of changeX) {
                    if (Math.abs(px - xc) > 6) continue;
                    rule.style("display", "none");
                    fv.style("display", "none");
                    fo.style("display", "none");
                    tip.show(xc, m.t, dateTime(points[ci].start),
                        changes.get(ci).map(([label, before, after]) => ["var(--change)", label, `${before} → ${after}`]));
                    return;
                }
                const i = nearest(x, n, event, this);
                const xi = x(i);
                rule.style("display", null).attr("x1", xi).attr("x2", xi);
                fv.style("display", null).attr("cx", xi).attr("cy", yv(Math.min(v[i], top)));
                fo.style("display", null).attr("cx", xi).attr("cy", yp(ok[i]));
                tip.show(xi, m.t, dateTime(points[i].start), [
                    ["var(--accent)", TIP.meanTime, seconds(v[i])],
                    ["var(--hit)", TIP.clean, `${Math.round(ok[i])}%`],
                ]);
            })
            .on("pointerleave", () => { rule.style("display", "none"); fv.style("display", "none"); fo.style("display", "none"); tip.hide(); });
    });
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
