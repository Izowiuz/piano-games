// Keys (tonalities): major and natural minor, up to 6 sharps or flats.
// A key is {id, mode: "major" | "minor", fifths: -6..6, tonic: {letter, acc}}.
// fifths: sharps (+) or flats (-) in the key signature.

import { LETTER_PC, pitchClassName } from "./spelling.js";

// Letters in the order the key signature adds them (0 = C .. 6 = B).
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6];   // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];    // B E A D G C F

// Tonics by fifths, -6 .. +6.
const MAJOR_TONICS = ["Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#"];
const MINOR_TONICS = ["Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#"];
// The order the key list shows: C first, then sharps up, then flats up.
const LIST_ORDER = [0, 1, 2, 3, 4, 5, 6, -1, -2, -3, -4, -5, -6];

function parseTonic(t) {
    return { letter: "CDEFGAB".indexOf(t[0]), acc: t[1] === "b" ? -1 : t[1] === "#" ? 1 : 0 };
}

function makeKey(mode, fifths) {
    const t = (mode === "major" ? MAJOR_TONICS : MINOR_TONICS)[fifths + 6];
    return { id: t + (mode === "minor" ? "m" : ""), mode, fifths, tonic: parseTonic(t) };
}

export const KEYS = [
    ...LIST_ORDER.map((f) => makeKey("major", f)),
    ...LIST_ORDER.map((f) => makeKey("minor", f)),
];

export const DEFAULT_KEY = "C";

// The setting "Minor scale". harmonic: a raised 7th. melodic: a raised 6th
// and 7th going up, the natural minor going down.
export const MINOR_FORMS = ["natural", "harmonic", "melodic"];

export function keyById(id) {
    return KEYS.find((k) => k.id === id) ?? KEYS[0];
}

// English: C major, F♯ minor. Polish: C-dur, fis-moll.
export function keyName(key, system) {
    const pc = pitchClassName(key.tonic, system);
    if (system !== "pl") return pc + (key.mode === "major" ? " major" : " minor");
    if (key.mode === "major") return pc.charAt(0).toUpperCase() + pc.slice(1) + "-dur";
    return pc + "-moll";
}

// The accidental the key signature gives a letter: -1, 0 or +1.
export function keyAcc(key, letter) {
    if (key.fifths > 0) return SHARP_ORDER.indexOf(letter) < key.fifths ? 1 : 0;
    if (key.fifths < 0) return FLAT_ORDER.indexOf(letter) < -key.fifths ? -1 : 0;
    return 0;
}

// The letters of the key signature, in the order they are written.
export function signatureLetters(key) {
    return key.fifths >= 0 ? SHARP_ORDER.slice(0, key.fifths) : FLAT_ORDER.slice(0, -key.fifths);
}

// Scale degree of a letter: 0 for the tonic .. 6 for the 7th.
export function degreeOf(key, letter) {
    return (letter - key.tonic.letter + 7) % 7;
}

// The accidental of a letter in the scale: the key signature, raised by one
// on the 6th and 7th as form says. up: the melodic minor going up.
export function scaleAcc(key, letter, form = "natural", up = true) {
    const acc = keyAcc(key, letter);
    if (key.mode !== "minor") return acc;
    const deg = degreeOf(key, letter);
    if (form === "harmonic" && deg === 6) return acc + 1;
    if (form === "melodic" && up && (deg === 5 || deg === 6)) return acc + 1;
    return acc;
}

function scalePcs(key, form) {
    const out = new Set();
    for (let letter = 0; letter < 7; letter++) out.add((LETTER_PC[letter] + scaleAcc(key, letter, form) + 12) % 12);
    return out;
}

// The scale notes between lo and hi (MIDI), ascending. form: see MINOR_FORMS
// (the melodic minor in its form going up).
export function scaleNotes(key, lo, hi, form = "natural") {
    const pcs = scalePcs(key, form);
    const out = [];
    for (let m = lo; m <= hi; m++) if (pcs.has(m % 12)) out.push(m);
    return out;
}

// A MIDI note spelled for the key. Scale notes take the key's letters, also
// the raised 6th and 7th of a minor form. Other notes: sharps in sharp keys
// and C, flats in flat keys.
export function spell(midi, key, form = "natural") {
    const pc = midi % 12;
    let letter = -1, acc = 0;
    for (const f of form === "natural" ? ["natural"] : ["natural", form]) {
        for (let l = 0; l < 7 && letter < 0; l++) {
            const a = scaleAcc(key, l, f);
            if ((LETTER_PC[l] + a + 24) % 12 === pc) { letter = l; acc = a; }
        }
    }
    if (letter < 0) {
        const up = key.fifths >= 0;
        for (let l = 0; l < 7; l++) {
            if ((LETTER_PC[l] + 12) % 12 === pc) { letter = l; acc = 0; }
        }
        if (letter < 0) {
            // A black key: a sharp on the letter below or a flat on the letter above.
            letter = up ? LETTER_PC.indexOf((pc + 11) % 12) : LETTER_PC.indexOf((pc + 1) % 12);
            acc = up ? 1 : -1;
        }
    }
    const octave = Math.floor((midi - LETTER_PC[letter] - acc) / 12) - 1;
    return { letter, acc, octave };
}

// The accidental to print before a spelled note in the key: null when the key
// signature already says it, else -1, 0 (natural) or +1.
export function accidentalFor(sp, key) {
    return sp.acc === keyAcc(key, sp.letter) ? null : sp.acc;
}

