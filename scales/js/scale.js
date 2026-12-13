// Scale notes, spelled in the key.

import { midiOf, LETTER_PC } from "../../shared/spelling.js";
import { scaleAcc } from "../../shared/keys.js";

// The tonic of key in octave (spelled). Cb and the like belong to the
// octave of their letter, as in spelling.js.
export function tonicIn(key, octave) {
    return { letter: key.tonic.letter, acc: key.tonic.acc, octave };
}

// The notes from the tonic `low` (spelled) up over `octaves` octaves:
// [{sp, midi}], 7 * octaves + 1 notes. form: a value of MINOR_FORMS.
// up: the melodic minor going up (raised 6th and 7th) or down (natural).
export function scaleUp(key, low, octaves, form, up = true) {
    const out = [];
    for (let i = 0; i <= 7 * octaves; i++) {
        const letter = (low.letter + i) % 7;
        const octave = low.octave + Math.floor((low.letter + i) / 7);
        const sp = { letter, acc: scaleAcc(key, letter, form, up), octave };
        out.push({ sp, midi: midiOf(sp) });
    }
    return out;
}

// The MIDI note of the tonic in octave, for placing a scale.
export function tonicMidi(key, octave) {
    return 12 * (octave + 1) + LETTER_PC[key.tonic.letter] + key.tonic.acc;
}
