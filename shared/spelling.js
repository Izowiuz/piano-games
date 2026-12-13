// Spelled pitches: {letter: 0..6 (C..B), acc: -1 flat, 0, +1 sharp, +2 double sharp, octave}.
// The octave belongs to the letter, so C♭4 is MIDI 59.

export const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const LETTERS_EN = "CDEFGAB";
const LETTERS_PL = ["c", "d", "e", "f", "g", "a", "h"];

export function pcOf(sp) {
    return (LETTER_PC[sp.letter] + sp.acc + 12) % 12;
}

export function midiOf(sp) {
    return 12 * (sp.octave + 1) + LETTER_PC[sp.letter] + sp.acc;
}

// One step per staff position (line or space), as stepOf() in notes.js.
export function spelledStep(sp) {
    return sp.octave * 7 + sp.letter;
}

// The pitch `semis` above `root`, written on the letter `letters` above it.
export function above(root, semis, letters) {
    const letter = (root.letter + letters) % 7;
    const octave = root.octave + Math.floor((root.letter + letters) / 7);
    const target = (pcOf(root) + semis) % 12;
    const acc = ((target - LETTER_PC[letter] + 18) % 12) - 6;
    return { letter, acc, octave };
}

// The pitch class without octave. English: B♭. Polish: b (= B♭), h (= B), fis, es.
export function pitchClassName(sp, system) {
    if (system !== "pl") return LETTERS_EN[sp.letter] + (sp.acc < 0 ? "♭" : sp.acc === 2 ? "𝄪" : sp.acc > 0 ? "♯" : "");
    let base = LETTERS_PL[sp.letter];
    if (sp.acc > 0) base += "is".repeat(sp.acc);
    if (sp.acc < 0) {
        if (base === "h") base = "b";
        else if (base === "a" || base === "e") base += "s";
        else base += "es";
    }
    return base;
}

// English: A♭4. Polish: as1, b1 (= B♭), h1 (= B), c, C.
export function spelledName(sp, system) {
    if (system !== "pl") return pitchClassName(sp, system) + sp.octave;
    const base = pitchClassName(sp, system);
    const o = sp.octave;
    if (o >= 4) return base + (o - 3);
    if (o === 3) return base;
    const upper = base.charAt(0).toUpperCase() + base.slice(1);
    if (o === 2) return upper;
    return upper + (2 - o);
}
