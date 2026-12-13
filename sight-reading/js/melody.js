// Random exercise lines: mostly steps, some leaps, inside a range of white keys.
// Works in diatonic steps: an index into the list of white keys.

// Relative weight of a move by d steps (0 = repeat, 1 = second, ... 7 = octave).
const MOVE_WEIGHT = [0.4, 6, 3, 1.5, 1.2, 0.6, 0.4, 0.6];

// keys: ascending white keys of the range. maxStep: largest move in steps.
export function makeLine(keys, length, maxStep) {
    const n = keys.length;
    if (n === 0) return [];
    // Start in the middle half of the range.
    let i = Math.min(n - 1, Math.floor(n / 4 + Math.random() * n / 2));
    const out = [keys[i]];
    let lastMove = 0;
    let repeats = 0;
    while (out.length < length) {
        const options = [];
        for (let d = -maxStep; d <= maxStep; d++) {
            const j = i + d;
            if (j < 0 || j >= n) continue;
            const size = Math.abs(d);
            // At most two equal notes in a row.
            if (size === 0 && repeats > 0 && n > 1) continue;
            let w = MOVE_WEIGHT[size];
            // After a leap, prefer to move back in the other direction.
            if (Math.abs(lastMove) > 2 && size > 0 && Math.sign(d) !== Math.sign(lastMove)) w *= 3;
            // Pull toward the middle near the ends of the range.
            const centre = (n - 1) / 2;
            if (size > 0 && Math.sign(d) === Math.sign(centre - i)) w *= 1 + Math.abs(centre - i) / Math.max(1, n);
            options.push({ d, w });
        }
        if (options.length === 0) options.push({ d: 0, w: 1 });
        const d = pick(options);
        repeats = d === 0 ? repeats + 1 : 0;
        lastMove = d;
        i += d;
        out.push(keys[i]);
    }
    return out;
}

function pick(options) {
    let r = Math.random() * options.reduce((a, o) => a + o.w, 0);
    for (const o of options) {
        r -= o.w;
        if (r <= 0) return o.d;
    }
    return options[options.length - 1].d;
}
