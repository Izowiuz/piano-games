// Chords on the spelled pitches of spelling.js: types, symbols, the chords
// of a key and the chords on any root.

import { above, pcOf, pitchClassName } from "./spelling.js";
import { scaleAcc } from "./keys.js";

// Each type: the chord tones above the root as [semitones, letters].
// degree: the name of each tone in the chord, for the keyboard hint.
export const TYPES = {
    maj:   { symbol: "",     tones: [[0, 0], [4, 2], [7, 4]] },
    min:   { symbol: "m",    tones: [[0, 0], [3, 2], [7, 4]] },
    dim:   { symbol: "dim",  tones: [[0, 0], [3, 2], [6, 4]] },
    aug:   { symbol: "aug",  tones: [[0, 0], [4, 2], [8, 4]] },
    dom7:  { symbol: "7",    tones: [[0, 0], [4, 2], [7, 4], [10, 6]] },
    maj7:  { symbol: "maj7", tones: [[0, 0], [4, 2], [7, 4], [11, 6]] },
    min7:  { symbol: "m7",   tones: [[0, 0], [3, 2], [7, 4], [10, 6]] },
    hdim7: { symbol: "m7♭5", tones: [[0, 0], [3, 2], [6, 4], [10, 6]] },
    dim7:  { symbol: "dim7", tones: [[0, 0], [3, 2], [6, 4], [9, 6]] },
};
export const DEGREES = ["1", "3", "5", "7"];

// The setting "Chord types": the types each level allows.
export const LEVELS = {
    basic: ["maj", "min"],
    triads: ["maj", "min", "dim", "aug"],
    sevenths: ["maj", "min", "dim", "aug", "dom7", "maj7", "min7", "hdim7", "dim7"],
};

// A chord: {root, type, tones: spelled pitch classes (octave 0) from the
// root up, pcs: Set, degree (0..6, in a key) or null}.
function makeChord(root, type, degree = null) {
    const tones = TYPES[type].tones.map(([semis, letters]) => above({ ...root, octave: 0 }, semis, letters));
    return { root, type, tones, pcs: new Set(tones.map(pcOf)), degree };
}

// The staff has a double sharp but no double flat.
const playable = (chord) => chord.tones.every((t) => t.acc > -2 && t.acc < 3);

// The type of stacked thirds, by the semitones of each tone above the root.
function typeOf(semis) {
    const key = semis.join(",");
    return Object.keys(TYPES).find((t) => TYPES[t].tones.map(([s]) => s).join(",") === key) ?? null;
}

// The chords built in thirds on each degree of the key's scale, of the
// allowed types. form: the minor form (the melodic one going up).
export function keyChords(key, types, form = "natural") {
    const out = [];
    const scale = [];
    for (let i = 0; i < 7; i++) {
        const letter = (key.tonic.letter + i) % 7;
        scale.push({ letter, acc: scaleAcc(key, letter, form, true), octave: 0 });
    }
    for (let d = 0; d < 7; d++) {
        for (const size of [3, 4]) {
            const tones = [];
            for (let k = 0; k < size; k++) tones.push(scale[(d + 2 * k) % 7]);
            const root = tones[0];
            const semis = tones.map((t) => (pcOf(t) - pcOf(root) + 12) % 12);
            const type = typeOf(semis);
            if (type && types.includes(type)) {
                const chord = makeChord(root, type, d);
                if (playable(chord)) out.push(chord);
            }
        }
    }
    return out;
}

// Roots for "all roots": every letter with flat, natural and sharp, but not
// Cb, Fb, E# and B#.
const ROOTS = [];
for (let letter = 0; letter < 7; letter++) {
    for (const acc of [-1, 0, 1]) {
        const odd = (acc === -1 && (letter === 0 || letter === 3)) || (acc === 1 && (letter === 2 || letter === 6));
        if (!odd) ROOTS.push({ letter, acc, octave: 0 });
    }
}

// Every chord of the allowed types on any root, without double sharps or
// flats: A♯ major (A♯ C𝄪 E♯) is B♭ major in practice.
export function allChords(types) {
    const out = [];
    for (const root of ROOTS) for (const type of types) {
        const chord = makeChord(root, type);
        if (chord.tones.every((t) => Math.abs(t.acc) < 2)) out.push(chord);
    }
    return out;
}

// The chord symbol: C, Am, B♭maj7, F♯m7♭5, C/E. inversion: the index of the
// bass tone (0: root position).
export function chordSymbol(chord, inversion = 0) {
    const name = (sp) => pitchClassName(sp, "en");
    const base = name(chord.root) + TYPES[chord.type].symbol;
    return inversion ? base + "/" + name(chord.tones[inversion]) : base;
}

const NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII"];
const NUMERAL_SUFFIX = { maj: "", min: "", dim: "°", aug: "+", dom7: "7", maj7: "maj7", min7: "7", hdim7: "ø7", dim7: "°7" };

// The Roman numeral of a chord of a key: vi, V7, vii°, III+. Upper case for
// a major third, lower case for a minor one.
export function romanNumeral(chord) {
    const minorThird = ["min", "dim", "min7", "hdim7", "dim7"].includes(chord.type);
    const n = NUMERALS[chord.degree];
    return (minorThird ? n.toLowerCase() : n) + NUMERAL_SUFFIX[chord.type];
}
