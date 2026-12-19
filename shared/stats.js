// Statistics handlers. Every game registers its own handler in
// <game>/js/stats.js; the statistics page loads those files, reads the log
// once, and gives each handler the attempts of its game.
//
// A handler: {render(el, attempts, log)}
//   el        an empty element of the statistics page for the game
//   attempts  the attempts of the game, oldest first (see decode)
//   log       the whole decoded log: {attempts, marks, songs, plans}

import * as log from "./log.js";
import { tiles, calendar, statBlock, localDay } from "./statviz.js";
import { hoursMinutes, LABELS } from "./itemstats.js";
import { t } from "./i18n.js";

// The labels of the overview.
export const OVERVIEW = {
    time: t("Time"), days: t("Days played"),
    empty: t("The log has no data yet."),
    calendarTitle: t("Practice calendar"),
    calendarNote: t("Each square is one day. A darker color shows more minutes of practice. A square with a border shows a lesson day."),
};

const handlers = new Map();

export function register(game, handler) {
    if (!(game in log.GAME_CODES)) throw new Error(`unknown game ${game}`);
    handlers.set(game, handler);
}

export function handlerOf(game) {
    return handlers.get(game) ?? null;
}

// Imports <game>/js/stats.js of every game; a game without the file has no
// handler. base: the URL of the piano-games root.
export async function loadHandlers(base) {
    await Promise.all(Object.keys(log.GAME_CODES).map((g) =>
        import(new URL(`${g}/js/stats.js`, base).href).catch(() => null)));
}

const JUDGE_NAMES = Object.keys(log.JUDGE);
const STATUS_NAMES = Object.keys(log.STATUS);
const GAME_NAMES = Object.fromEntries(Object.entries(log.GAME_CODES).map(([g, c]) => [c, g]));

// The raw log (log.readAll()) as objects.
// attempt: {index, game, item, config {settings, shared, device, rules, tz},
//   plan (or null), start (ms since 1970), duration (ms), ok, status
//   ("done" ...), changed, keys}
// key: {dt (ms from the start; for an unplayed note the due time), moment
//   (or null), midi, velocity (0: up), screen, judge ("none" ...), answer
//   (midi = the answer index), cue, unplayed, control (midi = the
//   controller, velocity = the value)}
export function decode(all) {
    const a = new DataView(all.attempts);
    const k = new DataView(all.keys);
    const configs = all.configs.map((text) => {
        try {
            return JSON.parse(text);
        } catch {
            return {};
        }
    });
    // A plan is stored as JSON text.
    const plans = new Map(Object.entries(all.plans).map(([item, p]) => {
        try {
            return [item, typeof p === "string" ? JSON.parse(p) : p];
        } catch {
            return [item, null];
        }
    }));
    const attempts = [];
    for (let i = 0; i < all.counts.attempts; i++) {
        const o = i * log.ATTEMPT_BYTES;
        const first = a.getUint32(o + 10, true);
        const n = a.getUint16(o + 14, true);
        const outcome = a.getUint8(o + 17);
        const item = all.items[a.getUint32(o + 20, true)];
        const keys = [];
        for (let j = first; j < first + n; j++) {
            const p = j * log.KEY_BYTES;
            const f = k.getUint8(p + 8);
            const moment = k.getUint16(p + 4, true);
            const midi = k.getUint8(p + 6);
            const answer = (f & 16) !== 0;
            keys.push({
                dt: k.getUint32(p, true),
                moment: moment === log.NO_MOMENT ? null : moment,
                midi,
                velocity: k.getUint8(p + 7),
                screen: (f & 1) !== 0,
                judge: JUDGE_NAMES[(f >> 1) & 7] ?? "none",
                answer: answer && midi !== log.CUE,
                cue: answer && midi === log.CUE,
                unplayed: (f & 32) !== 0,
                control: (f & 64) !== 0,
            });
        }
        attempts.push({
            index: i,
            game: GAME_NAMES[a.getUint8(o + 16)] ?? null,
            item,
            config: configs[a.getUint16(o + 18, true)] ?? {},
            plan: plans.get(item) ?? null,
            start: log.EPOCH + a.getUint32(o, true) * 1000 + a.getUint16(o + 4, true),
            duration: a.getUint32(o + 6, true),
            ok: (outcome & 1) !== 0,
            status: STATUS_NAMES[(outcome >> 1) & 3] ?? "done",
            changed: (outcome & 8) !== 0,
            keys,
        });
    }
    return { attempts, marks: all.marks.filter(Boolean), songs: all.songs.filter(Boolean), plans: all.plans };
}

// The overview of all games: time, attempts and days, and a practice
// calendar (minutes per day, lesson days outlined).
export function renderOverview(el, data) {
    if (!data.attempts.length) {
        statBlock(el, "", OVERVIEW.empty);
        return;
    }
    const minutes = new Map();
    for (const a of data.attempts) {
        const d = localDay(a.start);
        minutes.set(d, (minutes.get(d) ?? 0) + a.duration / 60000);
    }
    const today = data.attempts.filter((a) => localDay(a.start) === localDay(Date.now()));
    tiles(statBlock(el, "", "").body, [
        [OVERVIEW.time, hoursMinutes(data.attempts.reduce((s, a) => s + a.duration, 0)),
            [LABELS.today, hoursMinutes(today.reduce((s, a) => s + a.duration, 0))]],
        [OVERVIEW.days, String(minutes.size)],
    ]);
    const lessons = new Set(data.marks.filter((m) => m.kind === "lesson").map((m) => localDay(m.time)));
    calendar(statBlock(el, OVERVIEW.calendarTitle, OVERVIEW.calendarNote).body, minutes, lessons);
}

// Reads the log, draws the overview into overviewEl (if any) and gives
// every registered handler its game's attempts.
// sectionOf(game): the element for the game, or null to skip the game.
export async function renderAll(sectionOf, overviewEl = null) {
    const data = decode(await log.readAll());
    if (overviewEl) renderOverview(overviewEl, data);
    for (const [game, h] of handlers) {
        const el = sectionOf(game);
        if (!el) continue;
        h.render(el, data.attempts.filter((x) => x.game === game), data);
    }
}
