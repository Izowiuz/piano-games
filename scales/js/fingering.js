// Standard scale fingerings: major and harmonic minor, both hands.
//
// A hand's fingering is a cycle of 7 fingers, one per scale degree from the
// tonic, read going up. The lowest and the highest note can differ from the
// cycle: the right hand ends on 5 in C major, the left hand starts on 5.
// Going down uses the same finger on each note.
//
// The natural and melodic minor use the harmonic minor fingering where it
// keeps every thumb on a white key. Where it does not (F♯ and C♯ melodic minor
// going up, G♯ natural minor), fingersFor() gives no fingering: these need a
// fingering of their own, not one made up here.

// rh, lh: the cycle, degree 1..7. rhLow, rhHigh, lhLow, lhHigh: the finger on
// the lowest and on the highest tonic (default: the cycle).
const WHITE_START = { rh: "1231234", rhHigh: 5, lh: "1432132", lhLow: 5 };   // C major pattern
const F_PATTERN = { rh: "1234123", rhHigh: 4, lh: "1432132", lhLow: 5 };
const B_PATTERN = { rh: "1231234", rhHigh: 5, lh: "1321432", lhLow: 4 };
const FLAT_LH = "3214321";   // Db, Ab, Eb, Bb major; C# and G# minor

const TABLE = {
    // major
    C: WHITE_START, G: WHITE_START, D: WHITE_START, A: WHITE_START, E: WHITE_START,
    B: B_PATTERN,
    "F#": { rh: "2341231", lh: "4321321" },
    Gb: { rh: "2341231", lh: "4321321" },
    Db: { rh: "2312341", lh: FLAT_LH },
    Ab: { rh: "3412312", lh: FLAT_LH },
    Eb: { rh: "3123412", lh: FLAT_LH },
    Bb: { rh: "4123123", rhLow: 2, lh: FLAT_LH },
    F: F_PATTERN,
    // minor
    Am: WHITE_START, Em: WHITE_START, Dm: WHITE_START, Gm: WHITE_START, Cm: WHITE_START,
    Bm: B_PATTERN,
    Fm: F_PATTERN,
    "F#m": { rh: "3412312", lh: "4321321" },
    "C#m": { rh: "3412312", lh: FLAT_LH },
    "G#m": { rh: "3412312", lh: FLAT_LH },
    "D#m": { rh: "3123412", lh: "2143213" },
    Ebm: { rh: "3123412", lh: "2143213" },
    Bbm: { rh: "4123123", rhLow: 2, lh: "2132143" },
};

// The fingers of one hand for a scale going up from tonic to tonic over
// `octaves` octaves (7 * octaves + 1 notes). hand: "rh" or "lh".
export function fingersUp(key, hand, octaves) {
    const f = TABLE[key.id];
    const cycle = [...f[hand]].map(Number);
    const out = [];
    for (let i = 0; i <= 7 * octaves; i++) out.push(cycle[i % 7]);
    out[0] = f[hand + "Low"] ?? out[0];
    out[out.length - 1] = f[hand + "High"] ?? out[out.length - 1];
    return out;
}

// The fingers for notes ([{midi}], going up from the lowest tonic), or null
// when the table puts a thumb on a black key.
export function fingersFor(key, hand, octaves, notes) {
    const f = fingersUp(key, hand, octaves);
    return notes.some((n, i) => f[i] === 1 && BLACK.has(n.midi % 12)) ? null : f;
}

const BLACK = new Set([1, 3, 6, 8, 10]);

export const FINGERED_KEYS = Object.keys(TABLE);
