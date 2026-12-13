// Pitch helpers. MIDI 60 is C4 (English) = c1 (Polish).

const LETTERS_EN = ["C", "D", "E", "F", "G", "A", "B"];
const LETTERS_PL = ["c", "d", "e", "f", "g", "a", "h"];

// Pitch class -> letter index, black keys spelled as sharps.
const PC_LETTER = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const PC_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

export function isWhite(midi) {
    return !PC_BLACK[midi % 12];
}

export function octaveOf(midi) {
    return Math.floor(midi / 12) - 1;
}

// Diatonic step: one step per staff position (line or space).
export function stepOf(midi) {
    return octaveOf(midi) * 7 + PC_LETTER[midi % 12];
}

// English: C4, F♯3, B4. Polish: c1, fis, h1, C, C1 (kontra).
export function nameOf(midi, system) {
    const o = octaveOf(midi);
    const li = PC_LETTER[midi % 12];
    const sharp = PC_BLACK[midi % 12];
    if (system !== "pl") {
        return LETTERS_EN[li] + (sharp ? "♯" : "") + o;
    }
    const base = LETTERS_PL[li] + (sharp ? "is" : "");
    if (o >= 4) return base + (o - 3);
    if (o === 3) return base;
    const upper = base.charAt(0).toUpperCase() + base.slice(1);
    if (o === 2) return upper;
    return upper + (2 - o);
}

export function whiteKeys(lo, hi) {
    const out = [];
    for (let m = lo; m <= hi; m++) {
        if (isWhite(m)) out.push(m);
    }
    return out;
}
