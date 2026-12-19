// SVG staff with SMuFL glyphs from the Bravura font.
// One staff space is S viewBox units. SMuFL fonts are 4 staff spaces per em.

import { isWhite, stepOf } from "./notes.js";
import { spelledStep } from "./spelling.js";
import { signatureLetters } from "./keys.js";

const NS = "http://www.w3.org/2000/svg";
export const S = 10;
const MARGIN = 5 * S;   // room for 3 ledger lines above and below
const GAP = 7 * S;      // between the treble bottom line and the bass top line
const DEFAULT_WIDTH = 24;  // staff spaces
const STAFF_X0 = 1 * S;
const NOTE_X = 14;      // staff spaces: the note column of note()

// Engraving sizes in staff spaces (Bravura metadata, rounded).
const STEM_LENGTH = 3.5;
const STEM_MIN = 2.5;       // shortest stem under a beam
const STEM_WIDTH = 0.12;
const STEM_ANCHOR_Y = 0.168; // stem start above / below the notehead centre
const BEAM_WIDTH = 0.5;
const BEAM_MAX_SLOPE = 1;   // most a beam rises or falls, end to end
const THIN_BAR = 0.16;
const THICK_BAR = 0.5;

// SMuFL code points.
const GLYPH = {
    gClef: "\uE050",
    fClef: "\uE062",
    whole: "\uE0A2",
    half: "\uE0A3",
    black: "\uE0A4",
    dot: "\uE1E7",
    flagUp: "\uE240",
    flagDown: "\uE241",
    sharp: "\uE262",
    flat: "\uE260",
    natural: "\uE261",
    doubleSharp: "\uE263",
    timeSig0: 0xE080,
    fingering0: 0xED10,
};

// Notehead per note value. width in staff spaces.
// Values: "w" whole, "h" half, "q" quarter, "e" eighth.
const HEAD = {
    w: { glyph: GLYPH.whole, width: 1.688, stem: false },
    h: { glyph: GLYPH.half, width: 1.18, stem: true },
    q: { glyph: GLYPH.black, width: 1.18, stem: true },
    e: { glyph: GLYPH.black, width: 1.18, stem: true },
};

// bottomStep: the step of the bottom line. clefStep: the line the clef sits on.
export const CLEFS = {
    treble: { bottomStep: stepOf(64), clefStep: stepOf(67), glyph: GLYPH.gClef },  // E4, G4
    bass:   { bottomStep: stepOf(43), clefStep: stepOf(53), glyph: GLYPH.fClef },  // G2, F3
};

// Key signature positions: the step of each letter (0 = C .. 6 = B) on the
// treble staff. Sharps sit F5 C5 G5 D5 A4 E5 B4, flats B4 E5 A4 D5 G4 C5 F4.
// The bass staff is two octaves (14 steps) lower.
const SHARP_STEPS = { 3: 38, 0: 35, 4: 39, 1: 36, 5: 33, 2: 37, 6: 34 };
const FLAT_STEPS = { 6: 34, 2: 37, 5: 33, 1: 36, 4: 32, 0: 35, 3: 31 };
const KEY_SIG_X = 4.6;      // staff spaces: the first accidental of a key signature
const KEY_SIG_STEP = 1.05;  // between accidentals

// Accidental glyph per value: -1 flat, 0 natural, +1 sharp, +2 double sharp.
const ACCIDENTAL = { "-1": GLYPH.flat, 0: GLYPH.natural, 1: GLYPH.sharp, 2: GLYPH.doubleSharp };

// Allowed range per clef: up to 3 ledger lines.
export const CLEF_LIMITS = {
    treble: [53, 88],  // F3 .. E6
    bass:   [33, 67],  // A1 .. G4
};

function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
}

function glyph(ch, x, y, parent, cls) {
    const t = el("text", { x, y, class: "glyph" + (cls ? " " + cls : "") }, parent);
    t.textContent = ch;
    return t;
}

export class Staff {
    constructor(svg) {
        this.svg = svg;
        this.staticLayer = el("g", {}, svg);
        this.markLayer = el("g", {}, svg);
        this.noteLayer = el("g", {}, svg);
        this.top = {};
        this.clefs = [];
    }

    // clefs: top to bottom, e.g. ["treble"] or ["treble", "bass"].
    // width: in staff spaces. opts.final: a final bar line at the right end.
    // opts.key: a key from keys.js; its signature follows the clef.
    // opts.viewWidth: the width (staff spaces) of the view, at least width;
    // the staff sits in its middle. A game that keeps it the same for every
    // task keeps the size of the staff on screen the same.
    // Returns the x (staff spaces) right of the clef and key signature.
    layout(clefs, width = DEFAULT_WIDTH, opts = {}) {
        this.staticLayer.replaceChildren();
        this.clear();
        this.top = {};
        this.clefs = clefs;
        const x1 = width - 1;
        const height = 2 * MARGIN + clefs.length * 4 * S + (clefs.length - 1) * GAP;
        const view = Math.max(width, opts.viewWidth ?? 0);
        this.svg.setAttribute("viewBox", `${-((view - width) / 2) * S} 0 ${view * S} ${height}`);
        // The size on screen: --staff-px per unit in every game (common.css).
        this.svg.style.setProperty("--view-w", String(view * S));
        clefs.forEach((clef, i) => {
            const top = MARGIN + i * (4 * S + GAP);
            this.top[clef] = top;
            for (let l = 0; l < 5; l++) {
                const y = top + l * S;
                el("line", { x1: STAFF_X0, x2: x1 * S, y1: y, y2: y, class: "staff-line" }, this.staticLayer);
            }
            glyph(CLEFS[clef].glyph, STAFF_X0 + 0.6 * S, this.y(clef, CLEFS[clef].clefStep), this.staticLayer);
        });
        this.barline(STAFF_X0 / S);
        if (opts.final) this.finalBarline(x1);
        else this.barline(x1);
        return opts.key ? this.keySignature(opts.key) : KEY_SIG_X;
    }

    // The x (staff spaces) right of the clef and the key signature of key,
    // as layout() returns it.
    static keySignatureEnd(key) {
        return KEY_SIG_X + signatureLetters(key).length * KEY_SIG_STEP;
    }

    // The widest keySignatureEnd of keys.
    static widestKeySignatureEnd(keys) {
        return Math.max(...keys.map((k) => Staff.keySignatureEnd(k)));
    }

    // Draws the key signature on every staff (or on clefs), from x (staff
    // spaces). Returns the x right of it.
    keySignature(key, x = KEY_SIG_X, clefs = this.clefs) {
        const letters = signatureLetters(key);
        const steps = key.fifths >= 0 ? SHARP_STEPS : FLAT_STEPS;
        const ch = key.fifths >= 0 ? GLYPH.sharp : GLYPH.flat;
        for (const clef of clefs) {
            const shift = clef === "bass" ? -14 : 0;
            letters.forEach((letter, i) => {
                glyph(ch, (x + i * KEY_SIG_STEP) * S, this.y(clef, steps[letter] + shift), this.staticLayer);
            });
        }
        return x + letters.length * KEY_SIG_STEP;
    }

    firstLine() {
        return this.top[this.clefs[0]];
    }

    lastLine() {
        return this.top[this.clefs[this.clefs.length - 1]] + 4 * S;
    }

    y(clef, step) {
        const bottom = this.top[clef] + 4 * S;
        return bottom - (step - CLEFS[clef].bottomStep) * S / 2;
    }

    // ---- static marks: bar lines and the time signature ----

    // x in staff spaces: the centre of the line.
    barline(x) {
        el("line", { x1: x * S, x2: x * S, y1: this.firstLine(), y2: this.lastLine(), class: "bar-line" }, this.staticLayer);
    }

    // A thin and a thick line. x: the right edge of the thick line.
    finalBarline(x) {
        const thickX = (x - THICK_BAR) * S;
        el("rect", {
            x: thickX, y: this.firstLine(), width: THICK_BAR * S, height: this.lastLine() - this.firstLine(),
            class: "bar-thick",
        }, this.staticLayer);
        const thinX = thickX - 0.5 * S - (THIN_BAR * S) / 2;
        el("line", { x1: thinX, x2: thinX, y1: this.firstLine(), y2: this.lastLine(), class: "bar-line" }, this.staticLayer);
    }

    // Digits of beats over beatType on every staff. x: the left edge in staff spaces.
    timeSignature(beats, beatType, x) {
        const digits = (n) => [...String(n)].map((d) => String.fromCodePoint(GLYPH.timeSig0 + Number(d))).join("");
        for (const clef of this.clefs) {
            const bottom = CLEFS[clef].bottomStep;
            // SMuFL time signature digits are centred on their baseline.
            glyph(digits(beats), x * S, this.y(clef, bottom + 6), this.staticLayer);
            glyph(digits(beatType), x * S, this.y(clef, bottom + 2), this.staticLayer);
        }
    }

    // ---- notes ----

    // Removes the notes and the marks, keeps the staff.
    clear() {
        this.markLayer.replaceChildren();
        this.noteLayer.replaceChildren();
    }

    clearNotes() {
        this.clear();
    }

    // A thin vertical bar behind the notes at x (staff spaces), over all staves.
    // notes: [{clef, midi, sp}] the bar must also reach, e.g. one on ledger lines.
    // Look: the .cursor rule and its --cursor-* variables in common.css.
    cursor(x, notes = []) {
        const pad = 1.5 * S;
        let y0 = this.firstLine() - pad;
        let y1 = this.lastLine() + pad;
        for (const { clef, midi, sp } of notes) {
            const y = this.y(clef, sp ? spelledStep(sp) : stepOf(midi));
            y0 = Math.min(y0, y - pad);
            y1 = Math.max(y1, y + pad);
        }
        el("line", { x1: x * S, x2: x * S, y1: y0, y2: y1, class: "cursor" }, this.markLayer);
    }

    // cls: "target", "hit" or "wrong". dx shifts the note right in staff spaces.
    // opts: as in noteAt().
    note(clef, midi, cls, dx = 0, opts = {}) {
        this.noteAt(clef, midi, cls, NOTE_X + dx, opts);
    }

    // Stem direction by the usual rule: down from the middle line up. step: staff step.
    stemDir(clef, step) {
        return step >= CLEFS[clef].bottomStep + 4 ? "down" : "up";
    }

    // The y of a free stem's end. A stem reaches at least the middle line.
    stemEnd(clef, step, dir) {
        const y = this.y(clef, step);
        const middle = this.y(clef, CLEFS[clef].bottomStep + 4);
        return dir === "up" ? Math.min(y - STEM_LENGTH * S, middle) : Math.max(y + STEM_LENGTH * S, middle);
    }

    // x of the stem of a notehead centred on cx (viewBox units).
    stemX(cx, dir) {
        const off = (HEAD.q.width / 2 - STEM_WIDTH / 2) * S;
        return dir === "up" ? cx + off : cx - off;
    }

    // x: the notehead centre in staff spaces.
    // opts.value: "w" (default), "h", "q" or "e". opts.dot: a dotted note.
    // opts.stem: "up", "down" or "none" (default: by stemDir).
    // opts.stemEnd: the y where the stem ends (for beams). opts.flag: false
    // draws no flag on an eighth (for beams).
    // opts.sp: the spelled pitch (spelling.js) that places the note; without it
    // a black key is a sharp. opts.accidental: -1, 0, +1 or +2 to print before the
    // note with opts.sp (null: none). opts.accDx: the accidental further left,
    // in staff spaces (for chords).
    noteAt(clef, midi, cls, x, opts = {}) {
        const g = el("g", { class: cls }, this.noteLayer);
        const head = HEAD[opts.value ?? "w"];
        const step = opts.sp ? spelledStep(opts.sp) : stepOf(midi);
        const accidental = opts.sp ? opts.accidental ?? null : (isWhite(midi) ? null : 1);
        const bottomStep = CLEFS[clef].bottomStep;
        const topStep = bottomStep + 8;
        const cx = x * S;
        const ledgerHalf = (head.width / 2 + 0.45) * S;
        const ledger = (st) => {
            const y = this.y(clef, st);
            el("line", { x1: cx - ledgerHalf, x2: cx + ledgerHalf, y1: y, y2: y, class: "ledger-line" }, g);
        };
        for (let st = bottomStep - 2; st >= step; st -= 2) ledger(st);
        for (let st = topStep + 2; st <= step; st += 2) ledger(st);
        const y = this.y(clef, step);
        if (accidental !== null) glyph(ACCIDENTAL[accidental], cx - (head.width / 2 + 1.45 + (opts.accDx ?? 0)) * S, y, g);
        glyph(head.glyph, cx - (head.width / 2) * S, y, g);

        if (opts.dot) {
            // A note on a line has its dot in the space above.
            const onLine = (step - bottomStep) % 2 === 0;
            glyph(GLYPH.dot, cx + (head.width / 2 + 0.35) * S, onLine ? y - S / 2 : y, g);
        }

        if (!head.stem || opts.stem === "none") return;
        const dir = opts.stem ?? this.stemDir(clef, step);
        const sx = this.stemX(cx, dir);
        const end = opts.stemEnd ?? this.stemEnd(clef, step, dir);
        const start = dir === "up" ? y - STEM_ANCHOR_Y * S : y + STEM_ANCHOR_Y * S;
        el("line", { x1: sx, x2: sx, y1: start, y2: end, class: "stem" }, g);
        if (opts.value === "e" && opts.flag !== false) {
            glyph(dir === "up" ? GLYPH.flagUp : GLYPH.flagDown, sx - (STEM_WIDTH / 2) * S, end, g);
        }
    }

    // A chord of stemless notes at x (staff spaces). notes: [{midi, sp,
    // accidental, cls}] (sp and accidental as in noteAt()). value: "w" or "q".
    // A note a second above an unshifted note moves right of the stack.
    // Accidentals of notes closer than a sixth take columns further left.
    chordAt(clef, notes, x, value = "w") {
        const head = HEAD[value];
        const sorted = [...notes].sort((a, b) => spelledStep(a.sp) - spelledStep(b.sp));
        let prev = null;   // the step of the last unshifted note
        const shifted = sorted.map((n) => {
            const step = spelledStep(n.sp);
            const shift = prev !== null && step - prev === 1;
            prev = shift ? null : step;
            return shift;
        });
        // Accidental columns, from the top down.
        const cols = new Map();
        const colLast = [];   // per column: the step of its lowest accidental
        for (let i = sorted.length - 1; i >= 0; i--) {
            if (sorted[i].accidental === null || sorted[i].accidental === undefined) continue;
            const step = spelledStep(sorted[i].sp);
            let c = 0;
            while (colLast[c] !== undefined && colLast[c] - step < 6) c++;
            colLast[c] = step;
            cols.set(i, c);
        }
        sorted.forEach((n, i) => {
            this.noteAt(clef, n.midi, n.cls, x + (shifted[i] ? head.width - 0.12 : 0), {
                value, stem: "none", sp: n.sp, accidental: n.accidental ?? null,
                accDx: (cols.get(i) ?? 0) * 1.15 + (shifted[i] ? head.width - 0.12 : 0),
            });
        });
    }

    // A finger number (0..5) for the note at x (staff spaces) on staff step:
    // above the staff or the note, or below them. cls: the color class.
    fingering(clef, x, step, n, where, cls) {
        const noteY = this.y(clef, step);
        const y = where === "above"
            ? Math.min(this.top[clef] - 1.3 * S, noteY - 1.6 * S)
            : Math.max(this.top[clef] + 4 * S + 2.3 * S, noteY + 2.5 * S);
        const t = el("text", { x: x * S, y, "text-anchor": "middle", class: "glyph fingering " + (cls ?? "") }, this.noteLayer);
        t.textContent = String.fromCodePoint(GLYPH.fingering0 + n);
    }

    // Eighths joined by one beam. notes: [{midi, x, cls, dot, sp, accidental}],
    // x in staff spaces, at least two; sp and accidental as in noteAt().
    // beamCls: the class of the beam. dir: "up" or "down" to force the stem
    // direction (e.g. for a voice); default: from the note farthest from the middle line.
    beamGroup(clef, notes, beamCls, dir = null) {
        const stepOfNote = (n) => (n.sp ? spelledStep(n.sp) : stepOf(n.midi));
        // One direction for the group: from the note farthest from the middle line.
        const middle = CLEFS[clef].bottomStep + 4;
        const far = notes.reduce((a, n) => (Math.abs(stepOfNote(n) - middle) > Math.abs(stepOfNote(a) - middle) ? n : a));
        dir ??= this.stemDir(clef, stepOfNote(far));
        const up = dir === "up";

        const first = notes[0];
        const last = notes[notes.length - 1];
        const xa = this.stemX(first.x * S, dir);
        const xb = this.stemX(last.x * S, dir);
        let ya = this.stemEnd(clef, stepOfNote(first), dir);
        let yb = this.stemEnd(clef, stepOfNote(last), dir);
        // Limit the slope.
        const maxRise = BEAM_MAX_SLOPE * S;
        if (Math.abs(yb - ya) > maxRise) {
            const mid = (ya + yb) / 2;
            const half = Math.sign(yb - ya) * maxRise / 2;
            ya = mid - half;
            yb = mid + half;
        }
        const beamY = (x) => ya + (yb - ya) * (x - xa) / ((xb - xa) || 1);
        // Every stem at least STEM_MIN long: move the beam away from the heads.
        let shift = 0;
        for (const n of notes) {
            const head = this.y(clef, stepOfNote(n));
            const by = beamY(this.stemX(n.x * S, dir));
            const need = up ? by - (head - STEM_MIN * S) : (head + STEM_MIN * S) - by;
            shift = Math.max(shift, need);
        }
        ya += up ? -shift : shift;
        yb += up ? -shift : shift;

        for (const n of notes) {
            const sx = this.stemX(n.x * S, dir);
            this.noteAt(clef, n.midi, n.cls, n.x, {
                value: "e", dot: n.dot, sp: n.sp, accidental: n.accidental, stem: dir, stemEnd: beamY(sx), flag: false,
            });
        }
        // The beam's outer edge is at the stem ends.
        const t = (up ? 1 : -1) * BEAM_WIDTH * S;
        const xl = xa - (STEM_WIDTH / 2) * S;
        const xr = xb + (STEM_WIDTH / 2) * S;
        const yl = beamY(xl);
        const yr = beamY(xr);
        el("polygon", {
            points: `${xl},${yl} ${xr},${yr} ${xr},${yr + t} ${xl},${yl + t}`,
            class: "beam " + beamCls,
        }, this.noteLayer);
    }
}
