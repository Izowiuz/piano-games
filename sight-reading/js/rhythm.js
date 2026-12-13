// Random rhythms that fill whole measures. Durations count in eighths.
// No rests, no ties, no syncopation: every note of a quarter or longer starts
// on a beat, and in 4/4 a note does not cross the middle of the measure
// unless it starts the measure. Eighths start a beat only in pairs.

// value: the notehead and stem (see Staff.noteAt). weight: how often it comes.
const VALUES = [
    { d: 8, value: "w", dot: false, weight: 1 },
    { d: 6, value: "h", dot: true, weight: 1.2 },
    { d: 4, value: "h", dot: false, weight: 3 },
    { d: 3, value: "q", dot: true, weight: 1.2 },
    { d: 2, value: "q", dot: false, weight: 4 },
    { d: 1, value: "e", dot: false, weight: 3 },
];

// The setting "Shortest note": the shortest duration allowed.
export const SHORTEST = { whole: 8, half: 4, quarter: 2, eighth: 1 };

const TRIES = 200;

// One measure of beats quarter notes: [{d, value, dot, pos}], pos in eighths.
export function makeMeasure(beats, shortest) {
    const len = beats * 2;
    const allowed = VALUES.filter((v) => v.d >= (SHORTEST[shortest] ?? 2));
    for (let i = 0; i < TRIES; i++) {
        const m = attempt(len, beats, allowed);
        if (m) return m;
    }
    // Nothing allowed fills the measure (e.g. only whole notes in 3/4):
    // use the longest values that fit.
    return attempt(len, beats, VALUES, true);
}

function fits(v, pos, len, beats, needEighth) {
    if (pos + v.d > len) return false;
    if (needEighth) return v.d === 1;
    if (v.d >= 2 && pos % 2 !== 0) return false;
    if (beats === 4 && pos > 0 && pos < 4 && pos + v.d > 4) return false;
    return true;
}

// greedy: take the longest value that fits instead of a random one.
function attempt(len, beats, allowed, greedy = false) {
    const out = [];
    let pos = 0;
    let needEighth = false;   // an eighth on a beat waits for its pair
    while (pos < len) {
        const options = allowed.filter((v) => fits(v, pos, len, beats, needEighth));
        if (options.length === 0) return null;
        const v = greedy ? options[0] : pick(options);
        out.push({ d: v.d, value: v.value, dot: v.dot, pos });
        needEighth = v.d === 1 && pos % 2 === 0;
        pos += v.d;
    }
    return out;
}

function pick(options) {
    let r = Math.random() * options.reduce((a, o) => a + o.weight, 0);
    for (const o of options) {
        r -= o.weight;
        if (r <= 0) return o;
    }
    return options[options.length - 1];
}
