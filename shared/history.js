// Daily sums per game, for the history on the statistics page.
// Storage: {gameId: {"YYYY-MM-DD": {hits, misses, time}}}, time in ms.

const STORE_KEY = "piano-games-history-v1";

// The local date as YYYY-MM-DD.
export function dayKey(date = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function history() {
    try {
        return JSON.parse(localStorage.getItem(STORE_KEY)) ?? {};
    } catch {
        return {};
    }
}

// Adds to today's sums of a game.
export function record(gameId, { hits = 0, misses = 0, time = 0 }) {
    const all = history();
    const days = (all[gameId] ??= {});
    const d = (days[dayKey()] ??= { hits: 0, misses: 0, time: 0 });
    d.hits += hits;
    d.misses += misses;
    d.time += time;
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
}
