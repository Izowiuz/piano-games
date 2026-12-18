// The counters of a game, from the practice log (log.js): a table with the
// periods Session, Since lesson and Total as columns.
//
// kind "task": the game gives short tasks (a note, an interval, a chord).
//   Rows: Tasks, First try, Median time.
// kind "notes": a task is long (a scale, a line, a pass through a song part).
//   Rows: Passes, First try, Notes per minute.
//
// Tasks and passes count the attempts that ended done. First try: the part
// of those with no miss. Median time: of those. Notes per minute: the hit
// keys over the time of all attempts, aborted ones too.
//
// Session: the attempts with no pause longer than SESSION_GAP_MS between
// them, up to now. Since lesson: from the start of the day of the setting
// lastLesson.

import { t } from "./i18n.js";
import * as settings from "./settings.js";
import * as log from "./log.js";

export const SESSION_GAP_MS = 15 * 60 * 1000;
const REFRESH_MS = 60 * 1000;   // the session can end with no attempt

function sessionOf(list, now) {
    let edge = now;
    let i = list.length;
    while (i > 0) {
        const x = list[i - 1];
        if (edge - (x.start + x.duration) > SESSION_GAP_MS) break;
        edge = x.start;
        i--;
    }
    return list.slice(i);
}

function lessonStart() {
    const d = settings.effective(null).lastLesson;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d ?? "");
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null;
}

function median(values) {
    if (!values.length) return null;
    const v = [...values].sort((a, b) => a - b);
    const mid = v.length >> 1;
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// The three values of a period: [count, first try, time or speed] as text.
function values(list, kind) {
    if (!list) return ["–", "–", "–"];
    const done = list.filter((x) => x.status === "done");
    const first = done.length ? Math.round(100 * done.filter((x) => x.ok).length / done.length) + " %" : "–";
    let third;
    if (kind === "task") {
        const m = median(done.map((x) => x.duration));
        third = m === null ? "–" : (m / 1000).toFixed(1) + " s";
    } else {
        const time = list.reduce((s, x) => s + x.duration, 0);
        const hits = list.reduce((s, x) => s + x.hits, 0);
        third = time > 0 ? String(Math.round(60000 * hits / time)) : "–";
    }
    return [String(done.length), first, third];
}

// Fills container with the counters of game and keeps them up to date.
export function logStats(container, game, kind) {
    const labels = kind === "task"
        ? [t("Tasks"), t("First try"), t("Median time")]
        : [t("Passes"), t("First try"), t("Notes per minute")];
    const table = document.createElement("table");
    table.className = "log-stats";
    const head = table.createTHead().insertRow();
    head.append(document.createElement("th"));
    for (const [text, cls] of [[t("Session"), ""], [t("Since lesson"), ""], [t("Total"), "total"]]) {
        const th = document.createElement("th");
        th.textContent = text;
        if (cls) th.className = cls;
        head.append(th);
    }
    const body = table.createTBody();
    const cells = labels.map((label) => {
        const tr = body.insertRow();
        const th = document.createElement("th");
        th.scope = "row";
        th.textContent = label;
        tr.append(th);
        return [0, 1, 2].map((i) => {
            const td = tr.insertCell();
            if (i === 2) td.className = "total";
            return td;
        });
    });
    container.replaceChildren(table);

    let list = [];
    const show = () => {
        const now = Date.now();
        const sorted = [...list].sort((a, b) => a.start - b.start);
        const from = lessonStart();
        const periods = [sessionOf(sorted, now), from === null ? null : sorted.filter((x) => x.start >= from), sorted];
        periods.forEach((p, col) => {
            values(p, kind).forEach((v, row) => { cells[row][col].textContent = v; });
        });
    };
    show();
    log.history(game).then((l) => {
        list = l;
        show();
    });
    log.onAttempt((x) => {
        if (x.game !== game) return;
        // history() adds it to its list in a microtask: show after that.
        setTimeout(show, 0);
    });
    settings.onChange(show);
    setInterval(show, REFRESH_MS);
}
