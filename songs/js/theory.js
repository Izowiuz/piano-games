// The theory card of a score element under the mouse: what the element is
// and what it means. explain(target, song, system) returns
// {title, raise, rows: [[label, value]], sentences: [text]} or null.
// raise: the title is a lowercase fragment; the card raises its first letter.
// A row with an empty label continues the row above it.
//
// target (render.js): {kind: "note" | "rest" | "tie", note},
// {kind: "clef", clef}, {kind: "key" | "time" | "ending", measure},
// {kind: "repeat", side: "start" | "end", measure}.

import { t } from "../../shared/i18n.js";
import { spelledName, pitchClassName, spelledStep, above, pcOf } from "../../shared/spelling.js";
import { KEYS, keyName, keyAcc, signatureLetters } from "../../shared/keys.js";
import { INTERVALS } from "../../shared/intervals.js";
import { TYPES, chordSymbol } from "../../shared/chords.js";

const VALUE = { w: "whole", h: "half", q: "quarter", e: "eighth" };
const DOTTED = { w: "dotted whole", h: "dotted half", q: "dotted quarter", e: "dotted eighth" };
const BEAT = { 1: "whole", 2: "half", 4: "quarter", 8: "eighth" };
const FINGER = ["", "thumb", "index finger", "middle finger", "ring finger", "little finger"];
const ACC = { 1: "sharp", [-1]: "flat", 0: "natural", 2: "double sharp" };
const TRIAD = { maj: "major triad", min: "minor triad", dim: "diminished triad", aug: "augmented triad" };
const INVERSION = ["root position", "first inversion", "second inversion", "third inversion"];
const CLEF_NOTE = {
    treble: { sp: { letter: 4, acc: 0, octave: 4 }, text: "The treble clef puts {note} on the second line." },
    bass: { sp: { letter: 3, acc: 0, octave: 3 }, text: "The bass clef puts {note} on the fourth line." },
};
const FRACTIONS = [[1 / 2, "½"], [1 / 4, "¼"], [3 / 4, "¾"], [1 / 8, "⅛"], [3 / 8, "⅜"], [5 / 8, "⅝"], [7 / 8, "⅞"],
    [1 / 3, "⅓"], [2 / 3, "⅔"], [1 / 6, "⅙"], [5 / 6, "⅚"]];

// 1.5 -> "1½", 0.25 -> "¼", 3 -> "3".
export function beatsText(v) {
    const whole = Math.floor(v + 1e-6);
    const rest = v - whole;
    if (rest < 1e-6) return String(whole);
    const f = FRACTIONS.find(([x]) => Math.abs(x - rest) < 1e-6);
    if (!f) return String(Math.round(v * 100) / 100);
    return (whole ? String(whole) : "") + f[1];
}

const accName = (acc) => (acc === 0 ? t("natural", "accidental") : t(ACC[acc]));
const beats = (dur, m) => dur * m.beatType / 4;

export function explain(target, song, system) {
    const ms = song.measures;
    switch (target.kind) {
    case "note": return noteCard(target.note, song, system);
    case "rest": {
        const n = target.note;
        return {
            title: t("rest"), raise: true, sentences: [],
            rows: [[t("Note value"), valueName(n)], [t("Beats"), beatsText(beats(n.dur, ms[n.measure]))]],
        };
    }
    case "tie":
        return {
            title: t("tie"), raise: true, rows: [],
            sentences: [t("A tie joins two notes of the same pitch."), t("Play the first note and hold it for both.")],
        };
    case "clef": {
        const c = CLEF_NOTE[target.clef];
        if (!c) return null;
        return {
            title: t(target.clef === "treble" ? "treble clef" : "bass clef"), raise: true, rows: [],
            sentences: [t(c.text).replace("{note}", spelledName(c.sp, system))],
        };
    }
    case "key": return keyCard(target.measure, system);
    case "time": {
        const m = target.measure;
        const rows = [[t("Beats per measure"), String(m.beats)]];
        if (BEAT[m.beatType]) rows.push([t("Beat"), t(BEAT[m.beatType])]);
        return { title: t("time signature"), raise: true, rows, sentences: [] };
    }
    case "repeat": {
        const card = { title: t("repeat sign"), raise: true, rows: [], sentences: [] };
        if (target.side === "start") card.sentences.push(t("The repeated part starts here."));
        else if (hasStart(ms, target.measure.index)) card.sentences.push(t("Go back to the start repeat sign and play the part again."));
        else card.sentences.push(t("With no start repeat sign, go back to the start of the song."));
        return card;
    }
    case "ending":
        return { title: t("ending"), raise: true, rows: [[t("Play on pass"), target.measure.ending.join(", ")]], sentences: [] };
    }
    return null;
}

// A start repeat sign before the end repeat sign of measure k, after the
// repeat before it.
function hasStart(ms, k) {
    for (let i = k; i >= 0; i--) {
        if (ms[i].repeatStart) return true;
        if (i < k && ms[i].repeatEnd) return false;
    }
    return false;
}

function valueName(n) {
    const table = n.dots ? DOTTED : VALUE;
    return t(table[n.value] ?? VALUE.e);
}

function noteCard(n, song, system) {
    const ms = song.measures;
    const m = ms[n.measure];
    const rows = [[t("Note value"), valueName(n)], [t("Beats"), beatsText(beats(n.dur, m))]];
    if (n.tieFrom || n.tieTo) {
        let first = n;
        while (first.tieFrom) first = first.tieFrom;
        let total = 0;
        for (let x = first; x; x = x.tieTo) total += beats(x.dur, ms[x.measure]);
        rows.push([t("Beats with ties"), beatsText(total)]);
    }
    const d = n.fingers[0];
    if (d >= 1 && d <= 5) rows.push([t("Finger"), `${d}, ${t(FINGER[d])}`]);
    rows.push([t("Hand"), t(n.staff === 1 ? "right" : "left")]);
    rows.push([t("Measure"), String(m.number)]);
    const fromKey = keyAcc({ fifths: m.fifths }, n.sp.letter);
    if (n.accidental !== null) rows.push([t("Accidental"), accName(n.accidental)]);
    else if (n.sp.acc !== 0 && n.sp.acc === fromKey) rows.push([t("Accidental"), `${accName(n.sp.acc)} ${t("(key signature)")}`]);
    else if (n.sp.acc !== fromKey && ACC[n.sp.acc] !== undefined) rows.push([t("Accidental"), accName(n.sp.acc)]);

    // A chord: the notes of the staff that start with this one.
    const all = m.notes[n.staff - 1].filter((o) => !o.rest && Math.abs(o.start - n.start) < 1e-6);
    const notes = [...new Map(all.map((o) => [o.midi, o])).values()].sort((a, b) => a.midi - b.midi);
    if (notes.length >= 2) {
        const low = notes[0];
        notes.slice(1).forEach((o, i) => {
            const semis = o.midi - low.midi;
            const letters = spelledStep(o.sp) - spelledStep(low.sp);
            const iv = INTERVALS.find((v) => v.semis === semis && (v.letters === letters || v.lettersDown === letters));
            const pair = `${spelledName(low.sp, system)}–${spelledName(o.sp, system)}`;
            rows.push([i ? "" : t("Intervals"), iv ? `${pair} ${t(iv.name)}` : pair]);
        });
        const chord = findChord(notes.map((o) => o.sp));
        if (chord) {
            rows.push([t("Chord"), chordSymbol(chord, chord.inversion)]);
            if (TRIAD[chord.type]) rows.push(["", t(TRIAD[chord.type])]);
            rows.push([t("Inversion"), t(INVERSION[chord.inversion])]);
        }
    }
    return { title: spelledName(n.sp, system), raise: false, rows, sentences: [] };
}

// The chord type and root whose tones are the pitch classes of sps (lowest
// first), spelled the same. null when no type fits exactly.
function findChord(sps) {
    const key = (sp) => `${sp.letter}|${sp.acc}`;
    const have = new Set(sps.map(key));
    const bass = sps[0];
    for (const root of sps) {
        for (const [type, def] of Object.entries(TYPES)) {
            if (def.tones.length !== have.size) continue;
            const tones = def.tones.map(([semis, letters]) => above(root, semis, letters));
            if (!tones.every((sp) => have.has(key(sp)))) continue;
            const inversion = tones.findIndex((sp) => sp.letter === bass.letter && pcOf(sp) === pcOf(bass));
            return { root, type, tones, inversion };
        }
    }
    return null;
}

function keyCard(m, system) {
    const find = (mode) => KEYS.find((k) => k.mode === mode && k.fifths === m.fifths);
    const major = find("major");
    const minor = find("minor");
    const rows = [];
    if (m.mode && find(m.mode)) rows.push([t("Key"), keyName(find(m.mode), system)]);
    else if (major && minor) rows.push([t("Key"), t("{a} or {b}").replace("{a}", keyName(major, system)).replace("{b}", keyName(minor, system))]);
    const acc = m.fifths > 0 ? 1 : -1;
    const letters = signatureLetters({ fifths: m.fifths });
    if (letters.length) rows.push([t("Accidentals"), letters.map((letter) => pitchClassName({ letter, acc }, system)).join(", ")]);
    return {
        title: t("key signature"), raise: true, rows,
        sentences: [t("The accidentals of the key signature apply in all octaves.")],
    };
}
