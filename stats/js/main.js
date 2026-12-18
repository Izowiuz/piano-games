// The statistics page: totals per game, weak notes of the note trainer,
// hits per day, and the data file (download and upload).

import { t, localize } from "../../shared/i18n.js";
import { nameOf, isWhite } from "../../shared/notes.js";
import { CLEF_LIMITS } from "../../shared/staff.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { history, dayKey } from "../../shared/history.js";
import { arm } from "../../shared/ui.js";
import { Keyboard } from "../../shared/keyboard.js";
import { noteWeight } from "../../note-trainer/js/trainer.js";

const $ = (id) => document.getElementById(id);
const NS = "http://www.w3.org/2000/svg";

// localStorage keys of all games. The data file holds every key with one of these prefixes.
const PREFIXES = ["piano-games-", "note-trainer-", "sight-reading-", "scales-", "chords-", "intervals-", "ear-training-", "songs-"];
const FILE_FORMAT = "piano-games-data";
const FILE_VERSION = 1;
const HISTORY_DAYS = 30;

useAppearance(null);

function readJSON(key) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? {};
    } catch {
        return {};
    }
}

function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
}

// ---- totals ----

const seconds = (ms) => (ms / 1000).toFixed(2) + " s";

function showTotals(gameId, { hits = 0, misses = 0, timeSum = 0 }) {
    const days = Object.values(history()[gameId] ?? {}).filter((d) => d.hits + d.misses > 0).length;
    const tries = hits + misses;
    const rows = [
        [t("Hits"), hits],
        [t("Misses"), misses],
        [t("Accuracy"), tries ? Math.round(100 * hits / tries) + " %" : "–"],
        [t("Average time"), hits ? seconds(timeSum / hits) : "–"],
        [t("Days played"), days],
    ];
    const box = document.querySelector(`[data-game="${gameId}"] .stats`);
    box.replaceChildren(...rows.map(([label, value]) => {
        const s = $("stat-tpl").content.firstElementChild.cloneNode(true);
        s.querySelector(".value").textContent = value;
        s.querySelector(".label").textContent = label;
        return s;
    }));
}

const trainer = readJSON("note-trainer-v1").trainer ?? {};
showTotals("note-trainer", trainer);
showTotals("sight-reading", readJSON("sight-reading-v1").stats ?? {});
showTotals("scales", readJSON("scales-v1").stats ?? {});
showTotals("chords", readJSON("chords-v1").stats ?? {});
showTotals("intervals", readJSON("intervals-v1").stats ?? {});
showTotals("ear-training", readJSON("ear-training-v1").stats ?? {});
showTotals("songs", readJSON("songs-v1").stats ?? {});

// ---- tooltips ----

// rows: [[label, value]]. x, y: the anchor in px inside wrap.
function showTip(tip, title, rows, x, y) {
    const head = document.createElement("b");
    head.textContent = title;
    tip.replaceChildren(head, ...rows.map(([label, value]) => {
        const r = document.createElement("div");
        r.className = "row";
        const l = document.createElement("span");
        l.textContent = label;
        const v = document.createElement("b");
        v.textContent = value;
        r.append(l, v);
        return r;
    }));
    tip.style.left = x + "px";
    tip.style.top = y + "px";
    tip.hidden = false;
}

// The px position of an SVG point inside the chart box.
function toPx(svg, x, y) {
    const r = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    return [(x / vb.width) * r.width, (y / vb.height) * r.height];
}

// ---- weak notes: a keyboard, the weaker the note the deeper the color ----

// Weight of a note as the trainer picks it (trainer.js), merged over both clefs.
function noteScores() {
    const merged = {};
    for (const [key, s] of Object.entries(trainer.notes ?? {})) {
        if (!s.n) continue;
        const midi = Number(key.split(":")[1]);
        const m = (merged[midi] ??= { n: 0, miss: 0, t: 0 });
        m.miss = (m.miss * m.n + s.miss * s.n) / (m.n + s.n);
        m.t = (m.t * m.n + s.t * s.n) / (m.n + s.n);
        m.n += s.n;
    }
    return merged;
}

function drawKeys() {
    const wrap = $("keys-wrap");
    const tip = $("key-tip");
    const names = effective().names;
    const scores = noteScores();
    // Weight as the trainer picks notes (trainer.js). The scale is relative:
    // the weakest tested note is the deepest, the surest one the lightest.
    const ws = Object.values(scores).map(noteWeight);
    const wMin = Math.min(...ws), wMax = Math.max(...ws);
    const kb = new Keyboard(wrap, {
        onHover: (m, rect) => {
            if (m === null) { tip.hidden = true; return; }
            const box = wrap.getBoundingClientRect();
            const s = scores[m];
            showTip(tip, nameOf(m, names), s ? [[t("Average time"), seconds(s.t)]] : [],
                rect.left + rect.width / 2 - box.left, rect.top - box.top);
        },
    });
    kb.setLabels("c", names);
    kb.setRange(Math.min(CLEF_LIMITS.bass[0], CLEF_LIMITS.treble[0]), Math.max(CLEF_LIMITS.bass[1], CLEF_LIMITS.treble[1]), true);
    for (const [midi, s] of Object.entries(scores)) {
        const k = wMax > wMin ? (noteWeight(s) - wMin) / (wMax - wMin) : 0;
        // White keys start light; on black keys the red needs more to show.
        const pct = isWhite(Number(midi)) ? 8 + 80 * k : 25 + 65 * k;
        kb.setFill(Number(midi), `color-mix(in srgb, var(--wrong) ${Math.round(pct)}%, var(${isWhite(Number(midi)) ? "--kb-white" : "--kb-black"}))`);
    }
}

// ---- history: hits per day, all games ----

function niceMax(v) {
    if (v <= 0) return 10;
    const p = 10 ** Math.floor(Math.log10(v));
    for (const f of [1, 2, 5, 10]) if (f * p >= v) return f * p;
    return 10 * p;
}

function drawHistory() {
    const svg = $("history");
    const tip = $("tip");
    const all = history();
    const days = [];
    for (let i = HISTORY_DAYS - 1; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const key = dayKey(d);
        let hits = 0, misses = 0;
        for (const game of Object.values(all)) {
            hits += game[key]?.hits ?? 0;
            misses += game[key]?.misses ?? 0;
        }
        days.push({ key, hits, misses });
    }

    const W = 1000, H = 220, L = 40, R = 8, T = 10, B = 26;
    const plotW = W - L - R, plotH = H - T - B;
    const max = niceMax(Math.max(...days.map((d) => d.hits)));
    const y = (v) => T + plotH - (v / max) * plotH;
    const slot = plotW / days.length;
    const bw = Math.min(22, slot * 0.6);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.replaceChildren();

    for (const v of [0, max / 2, max]) {
        el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid-line" }, svg);
        el("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end", class: "axis-text" }, svg).textContent = v;
    }

    days.forEach((d, i) => {
        const cx = L + slot * (i + 0.5);
        // Every 7th day from today backwards gets a date label.
        if ((days.length - 1 - i) % 7 === 0) {
            el("text", { x: cx, y: H - 8, "text-anchor": "middle", class: "axis-text" }, svg).textContent = d.key.slice(5);
        }
        // The hit target is the whole column, wider than the bar.
        const hit = el("rect", { x: L + slot * i, y: T, width: slot, height: plotH, class: "bar-hit" }, svg);
        let bar = null;
        if (d.hits > 0) {
            // A bar with 4 px rounded top corners on the baseline.
            const top = y(d.hits), x0 = cx - bw / 2, r = Math.min(4, (y(0) - top) / 2, bw / 2);
            bar = el("path", {
                d: `M${x0},${y(0)} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bw - r} Q${x0 + bw},${top} ${x0 + bw},${top + r} V${y(0)} Z`,
                class: "bar", "pointer-events": "none",
            }, svg);
        }
        hit.addEventListener("mouseenter", () => {
            bar?.classList.add("active");
            const [px, py] = toPx(svg, cx, d.hits > 0 ? y(d.hits) : y(0));
            showTip(tip, d.key, [[t("Hits"), d.hits], [t("Misses"), d.misses]], px, py);
        });
        hit.addEventListener("mouseleave", () => { bar?.classList.remove("active"); tip.hidden = true; });
    });
}

drawKeys();
drawHistory();

// ---- data file ----

const ours = (key) => PREFIXES.some((p) => key.startsWith(p));

$("download").addEventListener("click", () => {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (ours(k)) data[k] = localStorage.getItem(k);
    }
    const file = { format: FILE_FORMAT, version: FILE_VERSION, exported: new Date().toISOString(), data };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `piano-games-${dayKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
});

// Returns the data of a valid file, else null.
function parseFile(text) {
    try {
        const f = JSON.parse(text);
        if (f?.format !== FILE_FORMAT || f.version !== FILE_VERSION) return null;
        if (!f.data || typeof f.data !== "object") return null;
        for (const [k, v] of Object.entries(f.data)) {
            if (!ours(k) || typeof v !== "string") return null;
        }
        return f.data;
    } catch {
        return null;
    }
}

function replaceAll(data) {
    const old = [];
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (ours(k)) old.push(k);
    }
    for (const k of old) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
    location.reload();
}

$("upload").addEventListener("click", () => {
    // While armed, arm() takes the click.
    if (!$("upload").dataset.armed) $("file").click();
});

$("file").addEventListener("change", async () => {
    const f = $("file").files[0];
    $("file").value = "";
    if (!f) return;
    const data = parseFile(await f.text());
    $("error-file").hidden = data !== null;
    if (data) arm($("upload"), t("Click again to replace all data."), () => replaceAll(data));
});
localize();
