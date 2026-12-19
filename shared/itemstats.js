// The common statistics of a game with items (notes, intervals, chords,
// scales, lines, song parts): a progress grid (one row per group of items,
// one cell per attempt) and the curve of one chosen row. Each game gives how
// to group its attempts, the value of an attempt (ms, lower is better) and
// its texts.

import { t } from "./i18n.js";
import { KEYS, keyName } from "./keys.js";
import { nameOf } from "./notes.js";
import { effective } from "./settings.js";
import { speedScale, progressGrid, itemCurve, htmlEl, statBlock, tiles, trendChart, smoothSlider, localDay } from "./statviz.js";

// The labels of the tiles and of the main chart.
export const LABELS = {
    allTime: t("All time"), today: t("Today"), time: t("Time"),
    best: t("Best time"), average: t("Average time"),
    empty: t("This game has no data yet. Play the game to see its statistics."),
    trendTitle: t("Speed and accuracy"),
    trendNote: t("Each grey dot is one attempt. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
    lessonNote: t("A dashed line shows a lesson."),
    changeNote: t("A colored line shows a change of the game settings."),
};

// A setting value as the settings panel shows it: a key by its name, a
// range by its notes, a word as on its button.
const WORDS = { rh: "right", lh: "left" };
function settingText(name, v, names) {
    if (v === null || v === undefined) return "–";
    if (name === "key") {
        const key = KEYS.find((k) => k.id === v);
        return key ? keyName(key, names) : t(String(v));
    }
    if (Array.isArray(v)) return v.map((m) => (typeof m === "number" ? nameOf(m, names) : String(m))).join("–");
    if (typeof v === "number") return String(v);
    return t(WORDS[v] ?? String(v));
}

// The changes of the settings between attempts. labels: {setting: label};
// a setting that is an object (ranges) gives one entry per part, labeled
// with the part ("Range (treble)"). Returns Map index -> [[label, before,
// after]] for the points (oldest first) whose settings differ from the
// point before.
function settingChanges(points, labels, names) {
    const out = new Map();
    if (!labels) return out;
    const flat = (settings) => {
        const f = new Map();
        for (const [k, label] of Object.entries(labels)) {
            const v = settings?.[k];
            if (v && typeof v === "object" && !Array.isArray(v)) {
                for (const [sub, sv] of Object.entries(v)) f.set(`${k}.${sub}`, [`${label} (${t(sub)})`, k, sv]);
            } else {
                f.set(k, [label, k, v]);
            }
        }
        return f;
    };
    let before = null;
    points.forEach((p, i) => {
        const now = flat(p.attempt.config?.settings);
        if (before) {
            const rows = [];
            for (const [path, [label, k, v]] of now) {
                const old = before.get(path);
                if (!old || JSON.stringify(old[2]) === JSON.stringify(v)) continue;
                rows.push([label, settingText(k, old[2], names), settingText(k, v, names)]);
            }
            if (rows.length) out.set(i, rows);
        }
        before = now;
    });
    return out;
}

// 1:05 (h:mm) for a duration in ms.
export const hoursMinutes = (ms) => {
    const m = Math.round(ms / 60000);
    return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
};
const seconds = (ms) => (ms / 1000).toFixed(1);

// opts.rowOf(attempt): {key, label, order} or null (the attempt is left out)
// opts.value(attempt): ms, lower is better
// opts.texts: {gridTitle, gridNote, curveTitle, curveNote, count (the tile of
//   the number of attempts), clean (of the attempts without a mistake), best
//   and average (default: LABELS)}
// opts.settings: {setting: label} of the game settings that change the
//   results; a change of one of them is marked on the main chart.
// Returns {rows, scale} for more blocks of the game, or null without data.
export function itemStats(el, attempts, log, { rowOf, value, texts, settings = null }) {
    const rows = new Map();
    for (const a of attempts) {
        if (a.status !== "done") continue;
        const r = rowOf(a);
        const v = r ? value(a) : null;
        if (!r || !Number.isFinite(v) || v <= 0) continue;
        if (!rows.has(r.key)) rows.set(r.key, { ...r, list: [] });
        rows.get(r.key).list.push({ v, ok: a.ok, start: a.start, attempt: a });
    }
    if (!rows.size) {
        htmlEl("p", "stat-note", el).textContent = LABELS.empty;
        return null;
    }
    const list = [...rows.values()].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
    const scale = speedScale(list.flatMap((r) => r.list.map((p) => p.v)));
    const lessons = log.marks.filter((m) => m.kind === "lesson").map((m) => m.time);

    // Summary tiles: each value of all time, and of today under it.
    const all = list.flatMap((r) => r.list).sort((a, b) => a.start - b.start);
    const today = localDay(Date.now());
    const todays = all.filter((p) => localDay(p.start) === today);
    // Time: every attempt of the game (also skipped and aborted ones).
    const time = (onlyToday) => hoursMinutes(attempts.filter((a) => !onlyToday || localDay(a.start) === today).reduce((s, a) => s + a.duration, 0));
    const best = (points) => (points.length ? seconds(Math.min(...points.map((p) => p.v))) : "–");
    const average = (points) => (points.length ? seconds(points.reduce((s, p) => s + p.v, 0) / points.length) : "–");
    const clean = (points) => (points.length ? Math.round(100 * points.filter((p) => p.ok).length / points.length) + "%" : "–");
    tiles(statBlock(el, "", "").body, [
        [LABELS.time, time(false), [LABELS.today, time(true)]],
        [texts.count, String(all.length), [LABELS.today, String(todays.length)]],
        [texts.best ?? LABELS.best, best(all), [LABELS.today, best(todays)]],
        [texts.average ?? LABELS.average, average(all), [LABELS.today, average(todays)]],
        [texts.clean, clean(all), [LABELS.today, clean(todays)]],
    ]);

    // The main chart: every attempt of the game, smoothed, with the lessons
    // and the changes of the settings.
    const changes = settingChanges(all, settings, effective().names ?? "en");
    const firstShown = all.length ? all[0].start : 0;
    const notes = [texts.trendNote ?? LABELS.trendNote];
    if (lessons.some((m) => m > firstShown)) notes.push(LABELS.lessonNote);
    if (changes.size) notes.push(LABELS.changeNote);
    const trend = statBlock(el, LABELS.trendTitle, notes.join(" "));
    const trendHolder = htmlEl("div", "", trend.body);
    const drawTrend = (n) => {
        trendHolder.replaceChildren();
        trendChart(trendHolder, all, n, lessons, changes);
    };
    const smooth = Math.min(10, Math.max(1, Math.round(all.length / 10)));
    smoothSlider(trend.body, smooth, 50, drawTrend);
    drawTrend(smooth);

    // The grid and the curve side by side on a wide screen.
    const pair = htmlEl("div", "stat-pair", el);
    const grid = statBlock(pair, texts.gridTitle, texts.gridNote);
    progressGrid(grid.body, list.map((r) => ({
        label: r.label,
        cells: r.list.map((p) => ({ color: scale.color(p.v, p.ok), v: p.v, ok: p.ok, start: p.start })),
    })));

    // The curve of one row; at first the slowest one.
    const curve = statBlock(pair, texts.curveTitle, texts.curveNote);
    const pick = htmlEl("select", "select", curve.body);
    for (const r of list) {
        const o = htmlEl("option", "", pick);
        o.value = r.key;
        o.textContent = r.label;
    }
    pick.value = [...list].sort((a, b) => median(b.list) - median(a.list))[0].key;
    const holder = htmlEl("div", "", curve.body);
    const draw = () => {
        holder.replaceChildren();
        itemCurve(holder, rows.get(pick.value).list, lessons, scale);
    };
    pick.addEventListener("change", draw);
    draw();
    return { rows: list, scale };
}

export function median(points) {
    const s = points.map((p) => p.v).sort((a, b) => a - b);
    return s.length ? s[Math.floor(s.length / 2)] : 0;
}
