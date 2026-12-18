// Reads a MusicXML score (score-partwise, uncompressed) into a song.
//
// Song: {title, measures, notes}.
// measure: {index, number, start, length, fifths, mode ("major" | "minor" | null), beats, beatType, clefs: [clef1, clef2],
//   repeatStart, repeatEnd (times to play, 0: none), ending (numbers, e.g. [1]) | null,
//   endingStart, endingStop: the bracket of a volta starts or ends here}.
//   Times in quarters from the song start, clef "treble" or "bass".
// note: {measure, staff (1 | 2), voice, start, dur, rest, midi, sp, accidental,
//   value ("w" | "h" | "q" | "e"), dots, stem ("up" | "down" | null), chord,
//   tieStart, tieStop, beam ("begin" | "continue" | "end" | null), fingers: [n]}.
//   sp: a spelled pitch (spelling.js). accidental: the printed one, or null.
//   chord: the note sounds with the note before it (MusicXML <chord/>).
//
// Grace notes are left out. playOrder() unfolds the repeats.

import { midiOf } from "../../shared/spelling.js";

export class ScoreError extends Error {
    // kind: "not-musicxml" or "no-piano"
    constructor(kind) {
        super(kind);
        this.kind = kind;
    }
}

const LETTER = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const ACCIDENTAL = { sharp: 1, flat: -1, natural: 0, "double-sharp": 2, "sharp-sharp": 2 };
const VALUE = { whole: "w", breve: "w", half: "h", quarter: "q" };   // shorter: "e"

const kids = (el, tag) => [...el.children].filter((c) => c.tagName === tag);
const kid = (el, tag) => kids(el, tag)[0] ?? null;
const text = (el, tag) => kid(el, tag)?.textContent.trim() ?? null;
const num = (el, tag, def) => {
    const v = text(el, tag);
    return v === null ? def : Number(v);
};

function clefOf(clefEl) {
    return text(clefEl, "sign") === "F" ? "bass" : "treble";
}

// The first part with two staves.
function pianoPart(doc) {
    for (const part of doc.documentElement.querySelectorAll(":scope > part")) {
        const staves = part.querySelector("measure attributes staves");
        if (staves && Number(staves.textContent) === 2) return part;
    }
    return null;
}

export function parseMusicXml(source) {
    const doc = new DOMParser().parseFromString(source, "application/xml");
    if (doc.querySelector("parsererror") || doc.documentElement.tagName !== "score-partwise") {
        throw new ScoreError("not-musicxml");
    }
    const part = pianoPart(doc);
    if (!part) throw new ScoreError("no-piano");

    const title = doc.querySelector("work > work-title")?.textContent.trim()
        || doc.querySelector("movement-title")?.textContent.trim()
        || "";
    const measures = [];
    const notes = [];
    let divisions = 1;
    let fifths = 0, beats = 4, beatType = 4;
    let mode = null;   // <mode> of <key>, when the file has it
    const clefs = ["treble", "bass"];
    let songTime = 0;

    kids(part, "measure").forEach((mEl, index) => {
        for (const a of kids(mEl, "attributes")) {
            divisions = num(a, "divisions", divisions);
            const key = kid(a, "key");
            if (key) {
                fifths = num(key, "fifths", fifths);
                const m = kid(key, "mode")?.textContent.trim();
                mode = m === "major" || m === "minor" ? m : null;
            }
            const time = kid(a, "time");
            if (time) {
                beats = num(time, "beats", beats);
                beatType = num(time, "beat-type", beatType);
            }
            for (const c of kids(a, "clef")) {
                const n = Number(c.getAttribute("number") ?? 1);
                if (n === 1 || n === 2) clefs[n - 1] = clefOf(c);
            }
        }
        const m = { index, number: mEl.getAttribute("number") ?? String(index + 1), start: songTime,
            fifths, mode, beats, beatType, clefs: [...clefs],
            repeatStart: false, repeatEnd: 0, ending: null, endingStart: false, endingStop: false };
        readBarlines(mEl, m);
        let t = 0, last = 0, length = 0;
        for (const el of mEl.children) {
            if (el.tagName === "backup") t -= num(el, "duration", 0);
            else if (el.tagName === "forward") t += num(el, "duration", 0);
            else if (el.tagName === "note") {
                if (kid(el, "grace")) continue;
                const d = num(el, "duration", 0);
                const chord = !!kid(el, "chord");
                const start = chord ? last : t;
                if (!chord) {
                    last = t;
                    t += d;
                }
                length = Math.max(length, t);
                notes.push(readNote(el, m, start / divisions, d / divisions, chord));
            }
            length = Math.max(length, t);
        }
        m.length = length / divisions || beats * 4 / beatType;
        songTime += m.length;
        measures.push(m);
    });
    return { title, measures, notes };
}

// Repeat signs and volta brackets of a measure.
let openEnding = null;   // the numbers of a volta that is still open
function readBarlines(mEl, m) {
    if (m.index === 0) openEnding = null;
    for (const b of kids(mEl, "barline")) {
        const rep = kid(b, "repeat");
        if (rep?.getAttribute("direction") === "forward") m.repeatStart = true;
        if (rep?.getAttribute("direction") === "backward") m.repeatEnd = Number(rep.getAttribute("times") ?? 2) || 2;
        const end = kid(b, "ending");
        if (!end) continue;
        const type = end.getAttribute("type");
        const numbers = (end.getAttribute("number") ?? "1").split(/[ ,]+/).map(Number).filter((n) => n > 0);
        if (type === "start") {
            openEnding = numbers;
            m.endingStart = true;
        } else if (type === "stop" || type === "discontinue") {
            m.ending = openEnding ?? numbers;
            m.endingStop = type === "stop";
            openEnding = null;
        }
    }
    if (openEnding) m.ending = openEnding;
}

// The measure indexes from first to last (included) in playing order, the
// repeats and volta brackets unfolded. A repeat with no start sign in the range
// goes back to first.
export function playOrder(measures, first, last) {
    const order = [];
    const done = new Map();   // measure index of a repeat end -> passes so far
    let back = first;
    let pass = 1;
    let i = first;
    while (i <= last && order.length < 10000) {
        const m = measures[i];
        if (m.repeatStart && !done.has(i)) back = i;
        if (m.ending && !m.ending.includes(pass)) {
            i++;
            continue;
        }
        order.push(i);
        if (m.repeatEnd) {
            const n = done.get(i) ?? 1;
            if (n < m.repeatEnd) {
                done.set(i, n + 1);
                pass = n + 1;
                i = back;
                continue;
            }
            done.delete(i);
            pass = 1;
            back = i + 1;
        }
        i++;
    }
    return order;
}

function readNote(el, m, start, dur, chord) {
    const pitch = kid(el, "pitch");
    const type = text(el, "type");
    const ties = kids(el, "tie").map((x) => x.getAttribute("type"));
    const beam = kids(el, "beam").find((b) => (b.getAttribute("number") ?? "1") === "1");
    const stem = text(el, "stem");
    const note = {
        measure: m.index,
        staff: num(el, "staff", 1),
        voice: text(el, "voice") ?? "1",
        start: m.start + start,
        dur,
        rest: !pitch,
        chord,
        value: VALUE[type] ?? (type ? "e" : dur >= 4 ? "w" : dur >= 2 ? "h" : dur >= 1 ? "q" : "e"),
        dots: kids(el, "dot").length,
        stem: stem === "up" || stem === "down" ? stem : null,
        tieStart: ties.includes("start"),
        tieStop: ties.includes("stop"),
        beam: beam ? beam.textContent.trim() : null,
        fingers: [...el.querySelectorAll("notations technical fingering")]
            .map((f) => parseInt(f.textContent, 10))
            .filter((n) => n >= 0 && n <= 5),
        midi: null,
        sp: null,
        accidental: null,
    };
    if (kid(el, "rest")?.getAttribute("measure") === "yes") note.value = "w";
    if (pitch) {
        note.sp = {
            letter: LETTER[text(pitch, "step")],
            acc: Math.round(num(pitch, "alter", 0)),
            octave: num(pitch, "octave", 4),
        };
        note.midi = midiOf(note.sp);
        const acc = text(el, "accidental");
        if (acc in ACCIDENTAL) note.accidental = ACCIDENTAL[acc];
    }
    return note;
}
