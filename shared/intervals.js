// Intervals up to an octave, on the spelled pitches of spelling.js.
// semis: semitones. letters: staff steps (a third spans 2 letters).
// The tritone is an augmented fourth going up and a diminished fifth going
// down, so its letters depend on the direction.

import { LETTER_PC, pcOf, midiOf, above } from "./spelling.js";
import { keyById, spell } from "./keys.js";

export const INTERVALS = [
    { name: "minor second", semis: 1, letters: 1 },
    { name: "major second", semis: 2, letters: 1 },
    { name: "minor third", semis: 3, letters: 2 },
    { name: "major third", semis: 4, letters: 2 },
    { name: "perfect fourth", semis: 5, letters: 3 },
    { name: "tritone", semis: 6, letters: 3, lettersDown: 4 },
    { name: "perfect fifth", semis: 7, letters: 4 },
    { name: "minor sixth", semis: 8, letters: 5 },
    { name: "major sixth", semis: 9, letters: 5 },
    { name: "minor seventh", semis: 10, letters: 6 },
    { name: "major seventh", semis: 11, letters: 6 },
    { name: "octave", semis: 12, letters: 7 },
];

// The setting "Largest interval": the most semitones each value allows.
export const LARGEST = { third: 4, fifth: 7, octave: 12 };

// The note `interval` above (up) or below (down) the spelled pitch `from`.
export function intervalFrom(from, interval, up) {
    if (up) return above(from, interval.semis, interval.letters);
    const letters = interval.lettersDown ?? interval.letters;
    const index = from.octave * 7 + from.letter - letters;
    const letter = ((index % 7) + 7) % 7;
    const octave = Math.floor(index / 7);
    const target = (pcOf(from) - interval.semis + 120) % 12;
    const acc = ((target - LETTER_PC[letter] + 18) % 12) - 6;
    const sp = { letter, acc, octave };
    return midiOf(sp) === midiOf(from) - interval.semis ? sp : null;
}

// Both notes of a task stay in this range on each staff.
export const RANGE = {
    treble: [57, 84],   // A3 .. C6
    bass:   [36, 64],   // C2 .. E4
};

const WHITE = [0, 2, 4, 5, 7, 9, 11];

// Every task the settings allow: a white start key, an interval and a
// direction, with both notes in the RANGE of the clef and no double
// accidental. largest: a key of LARGEST. direction: "up", "down" or "both".
// clefs: e.g. ["treble"]. Returns [{interval, up, clef, from, to}] with
// from and to as {sp, midi}.
export function intervalTasks(largest, direction, clefs) {
    const list = [];
    const dirs = direction === "both" ? [true, false] : [direction === "up"];
    const intervals = INTERVALS.filter((i) => i.semis <= LARGEST[largest]);
    const cMajor = keyById("C");
    for (const clef of clefs) {
        const [lo, hi] = RANGE[clef];
        for (let midi = lo; midi <= hi; midi++) {
            if (!WHITE.includes(midi % 12)) continue;
            const sp = spell(midi, cMajor);
            for (const interval of intervals) {
                for (const up of dirs) {
                    const to = intervalFrom(sp, interval, up);
                    if (!to || Math.abs(to.acc) > 1) continue;
                    const toMidi = midiOf(to);
                    if (toMidi < lo || toMidi > hi) continue;
                    list.push({ interval, up, clef, from: { sp, midi }, to: { sp: to, midi: toMidi } });
                }
            }
        }
    }
    return list;
}
