// Rows of the statistics of the interval games: an item
// "<clef>:<code><+|-><pitch>" (log.intervalText) grouped by interval and
// direction, e.g. "M3↑".

import { INTERVALS } from "./intervals.js";
import { INTERVAL_CODE } from "./log.js";

export const CODES = INTERVALS.map((i) => INTERVAL_CODE[i.name]);

export function intervalRow(a) {
    const m = /^\w+:(\w+)([+-])/.exec(a.item ?? "");
    if (!m || !CODES.includes(m[1])) return null;
    const up = m[2] === "+";
    return { key: m[1] + m[2], label: m[1] + (up ? "↑" : "↓"), order: `${String(CODES.indexOf(m[1])).padStart(2, "0")}${up ? 0 : 1}`, code: m[1] };
}
