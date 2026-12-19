import { t, localize } from "../../shared/i18n.js";
import { nameOf, whiteKeys } from "../../shared/notes.js";
import { Staff, CLEF_LIMITS } from "../../shared/staff.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { wrongClick } from "../../shared/sound.js";
import { segmented, namesField, midiField, screenKeyboard, settingsDrawer, statsPanel, sharedField, pageWidthField } from "../../shared/ui.js";
import { makeLine } from "./melody.js";
import { makeMeasure, SHORTEST } from "./rhythm.js";
import { record } from "../../shared/history.js";
import * as log from "../../shared/log.js";
import { KEYS as KEY_LIST, DEFAULT_KEY, keyById, keyName, scaleNotes, spell, accidentalFor, keyAcc, scaleAcc } from "../../shared/keys.js";
import { spelledStep, spelledName } from "../../shared/spelling.js";

const GAME_ID = "sight-reading";
const STORE_KEY = "sight-reading-v1";
const LINE_PAUSE_MS = 600;     // after the last note of a line
const TIME_CAP_MS = 10000;     // longest time one note adds to the reading time

// Staff geometry in staff spaces.
const TIME_SIG_GAP = 0.6;      // from the key signature to the time signature
const FIRST_NOTE_GAP = 4.3;    // from the time signature to the first note
const WRONG_DX = 1.6;          // the wrong note, right of the current one
const BAR_PAD_MIN = 2.2;       // from the last note of a measure to the bar line
const AFTER_BAR = 2.2;         // from a bar line to the next note

// Room after a note of d eighths: longer notes take more, but not in proportion.
const space = (d) => 3 + 1.5 * Math.log2(d);

const DEFAULTS = {
    clef: "treble",
    ranges: { treble: [60, 79], bass: [41, 60] },  // C4..G5, F2..C4
    interval: 2,               // largest move in diatonic steps: 2 = third
    beats: 4,                  // time signature: beats/4
    measures: 2,
    shortest: "quarter",       // a key of SHORTEST in rhythm.js
    key: DEFAULT_KEY,          // a key id from keys.js, or "random": a new key every line
    minorForm: "natural",      // a value of MINOR_FORMS in keys.js, for minor keys
};

// The keys each clef's range slider can pick from.
const KEYS = {
    treble: whiteKeys(...CLEF_LIMITS.treble),
    bass: whiteKeys(...CLEF_LIMITS.bass),
};

function load() {
    try {
        return JSON.parse(localStorage.getItem(STORE_KEY)) ?? {};
    } catch {
        return {};
    }
}

const saved = load();
const settings = { ...DEFAULTS, ...saved.settings, ranges: { ...DEFAULTS.ranges, ...saved.settings?.ranges } };
if (settings.clef === "both") settings.clef = "random";   // the old name of "random"
const stats = { hits: 0, misses: 0, timeSum: 0, ...saved.stats };
const staff = new Staff(document.getElementById("staff"));
const $ = (id) => document.getElementById(id);

// The line on the staff. notes: [{midi, value, dot, d, pos, measure, x}].
// pos: index of the note to play next.
let line = { clef: "treble", notes: [], pos: 0 };
let lastTime = 0;   // performance.now() of the line start or the last hit
let busy = false;   // true during the pause after a line
let names = "en";   // note names in use, from the shared settings

function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, stats }));
}

// The clefs the lines can use. "random" picks one per line, "alternate" switches every line.
function activeClefs() {
    return settings.clef === "random" || settings.clef === "alternate" ? ["treble", "bass"] : [settings.clef];
}

function nextClef() {
    if (settings.clef === "alternate") return line.notes.length && line.clef === "treble" ? "bass" : "treble";
    const clefs = activeClefs();
    return clefs[Math.floor(Math.random() * clefs.length)];
}

// ---- game ----


// Eighths share a beam within one beat: [[index, ...], ...], two or more each.
function beamGroups(notes) {
    const groups = [];
    let cur = [];
    const flush = () => { if (cur.length > 1) groups.push(cur); cur = []; };
    notes.forEach((n, i) => {
        const prev = notes[cur[cur.length - 1]];
        const joins = n.value === "e" && prev && prev.measure === n.measure
            && Math.floor(prev.pos / 2) === Math.floor(n.pos / 2);
        if (!joins) flush();
        if (n.value === "e") cur.push(i);
    });
    flush();
    return groups;
}

// wrong: the key just pressed, if it is not the current note.
function draw(wrong = null) {
    staff.clear();
    const { clef, notes, pos } = line;
    const cls = (i) => (i < pos ? "hit" : i === pos ? "current" : "target");
    if (pos < notes.length) staff.cursor(notes[pos].x, [{ clef, midi: notes[pos].midi, sp: notes[pos].sp }]);

    const beamed = new Set();
    for (const group of line.beams) {
        staff.beamGroup(clef, group.map((i) => ({ ...notes[i], cls: cls(i) })),
            group.every((i) => i < pos) ? "hit" : "target");
        group.forEach((i) => beamed.add(i));
    }
    notes.forEach((n, i) => {
        if (!beamed.has(i)) staff.noteAt(clef, n.midi, cls(i), n.x, { value: n.value, dot: n.dot, sp: n.sp, accidental: n.accidental });
    });

    if (wrong !== null) {
        const value = notes[pos].value === "e" ? "q" : notes[pos].value;
        const sp = spell(wrong, line.key, settings.minorForm);
        staff.noteAt(clef, wrong, "wrong", notes[pos].x + WRONG_DX, { value, stem: "none", sp, accidental: accidentalFor(sp, line.key) });
    }
}

// Rhythm, pitches and x positions of a new line. Returns the bar line xs.
function lineKey() {
    if (settings.key !== "random") return keyById(settings.key);
    return KEY_LIST[Math.floor(Math.random() * KEY_LIST.length)];
}

// The melody moves up at note i: toward the next different note, else from the
// previous one. The melodic minor raises its 6th and 7th only going up.
function goesUp(pitches, i) {
    for (let j = i + 1; j < pitches.length; j++) if (pitches[j] !== pitches[i]) return pitches[j] > pitches[i];
    for (let j = i - 1; j >= 0; j--) if (pitches[j] !== pitches[i]) return pitches[i] > pitches[j];
    return true;
}

// Spelled notes of the natural scale, with the 6th and 7th raised as the minor
// form says. Returns [{midi, sp}].
function applyMinorForm(pitches, key) {
    return pitches.map((midi, i) => {
        const sp = spell(midi, key);
        const acc = scaleAcc(key, sp.letter, settings.minorForm, goesUp(pitches, i));
        const raise = acc - keyAcc(key, sp.letter);
        return { midi: midi + raise, sp: { ...sp, acc: sp.acc + raise } };
    });
}

// Accidentals by the measure rule: one holds for its staff position up to the
// bar line, and a return to the key signature's pitch needs a natural.
function measureAccidentals(notes, key) {
    let measure = -1;
    let held = new Map();   // staff step -> accidental in force
    for (const n of notes) {
        if (n.measure !== measure) { measure = n.measure; held = new Map(); }
        const step = spelledStep(n.sp);
        const inForce = held.has(step) ? held.get(step) : keyAcc(key, n.sp.letter);
        n.accidental = n.sp.acc === inForce ? null : n.sp.acc;
        held.set(step, n.sp.acc);
    }
}

// The melody moves on the steps of the natural scale; a minor form then
// raises some of them. Only a range with no scale note uses other keys.
function buildLine(clef) {
    const key = lineKey();
    const timeSigX = Staff.keySignatureEnd(key) + TIME_SIG_GAP;
    const rhythm = [];
    for (let m = 0; m < settings.measures; m++) {
        for (const n of makeMeasure(settings.beats, settings.shortest)) rhythm.push({ ...n, measure: m });
    }
    // A range too narrow for any scale note keeps its white keys.
    const inKey = scaleNotes(key, ...settings.ranges[clef]);
    const keys = inKey.length ? inKey : whiteKeys(...settings.ranges[clef]);
    const pitches = applyMinorForm(makeLine(keys, rhythm.length, settings.interval), key);
    const bars = [];
    let x = timeSigX + FIRST_NOTE_GAP;
    const notes = rhythm.map((n, i) => {
        const note = { ...n, ...pitches[i], x };
        x += space(n.d);
        const next = rhythm[i + 1];
        if (!next || next.measure !== n.measure) {
            const bar = note.x + Math.max(BAR_PAD_MIN, space(n.d) - 1.5);
            bars.push(bar);
            x = bar + AFTER_BAR;
        }
        return note;
    });
    measureAccidentals(notes, key);
    line = { clef, key, timeSigX, notes, pos: 0, beams: beamGroups(notes) };
    return bars;
}

// The on-screen keyboard spans the ranges of the clefs in use, labelled in the line's key.
function keyboardRange() {
    const clefs = activeClefs();
    keyboard.setRange(Math.min(...clefs.map((c) => settings.ranges[c][0])), Math.max(...clefs.map((c) => settings.ranges[c][1])));
    keyboard.relabel();
}

// The width (staff spaces) of the widest line the settings can make: the
// widest key signature and every measure full of the shortest value (more
// notes always take more room, as space() grows slower than the value).
// A view this wide keeps the staff the same size from line to line.
function widestLine() {
    const len = settings.beats * 2;
    const d = Math.min(SHORTEST[settings.shortest] ?? 2, len);
    const measure = (Math.floor(len / d) - 1) * space(d) + Math.max(BAR_PAD_MIN, space(d) - 1.5) + AFTER_BAR;
    return Staff.widestKeySignatureEnd(KEY_LIST) + TIME_SIG_GAP + FIRST_NOTE_GAP + settings.measures * measure - AFTER_BAR + 1;
}

function newLine() {
    const bars = buildLine(nextClef());
    keyboardRange();
    const end = bars[bars.length - 1];
    staff.layout([line.clef], end + 1, { final: true, key: line.key, viewWidth: widestLine() });
    staff.timeSignature(settings.beats, 4, line.timeSigX);
    for (const bar of bars.slice(0, -1)) staff.barline(bar);
    busy = false;
    draw();
    lastTime = performance.now();
    // The line: clef, key, then each note as pitch/quarters.
    const notes = line.notes.map((n) => `${n.sp ? log.pitchText(n.sp) : n.midi}/${n.d}`).join(" ");
    log.begin(GAME_ID, `${line.clef}|${line.key.id}|${notes}`, settings);
}

function onNote(midi, on, time) {
    if (!on || busy || line.pos >= line.notes.length) return;
    const hit = midi === line.notes[line.pos].midi;
    keyboard.verdict(midi, hit ? "hit" : "wrong");
    log.judge(midi, hit ? "hit" : "miss", line.pos);
    if (!hit) {
        stats.misses++;
        record(GAME_ID, { misses: 1 });
        if (effective(GAME_ID).wrongSound === "on") wrongClick();
        draw(midi);
    } else {
        const took = Math.min(Math.max(0, time - lastTime), TIME_CAP_MS);
        stats.hits++;
        stats.timeSum += took;
        record(GAME_ID, { hits: 1, time: took });
        lastTime = time;
        line.pos++;
        draw();
        if (line.pos === line.notes.length) {
            log.end();
            busy = true;
            setTimeout(newLine, LINE_PAUSE_MS);
        }
    }
    save();
}

// ---- MIDI and shared settings ----

useAppearance(GAME_ID);

// Clicks on the on-screen keyboard play like MIDI keys; MIDI keys show on it.
// Its labels follow the spelling of the key in use.
const keyboard = screenKeyboard($("keyboard"), GAME_ID, onNote, {
    labelFn: (m, names) => spelledName(spell(m, line.key ?? keyById(settings.key), settings.minorForm), names),
});

midiField($("midi-field"), GAME_ID, (midi, on, time) => {
    keyboard.pressed(midi, on);
    onNote(midi, on, time);
}, {
    unsupported: $("error-unsupported"),
    noInput: $("error-no-input"),
});

// ---- settings panel ----

// A segmented control bound to one game setting.
function gameSeg(id, get, set) {
    segmented($(id), get, (v) => { set(v); save(); });
}

gameSeg("clef", () => settings.clef, (v) => {
    settings.clef = v;
    showRanges();
    newLine();
});

gameSeg("interval", () => settings.interval, (v) => {
    settings.interval = Number(v);
    newLine();
});

gameSeg("beats", () => settings.beats, (v) => {
    settings.beats = Number(v);
    newLine();
});

gameSeg("measures", () => settings.measures, (v) => {
    settings.measures = Number(v);
    newLine();
});

gameSeg("shortest", () => settings.shortest, (v) => {
    settings.shortest = v;
    newLine();
});

// Range sliders work on indices into KEYS[clef].
function showRanges() {
    for (const clef of ["treble", "bass"]) {
        const row = $("range-" + clef);
        row.hidden = !activeClefs().includes(clef);
        const keys = KEYS[clef];
        const idx = settings.ranges[clef].map((m) => Math.max(0, keys.indexOf(m)));
        const inputs = row.querySelectorAll("input");
        inputs.forEach((input, end) => {
            input.min = 0;
            input.max = keys.length - 1;
            input.value = idx[end];
        });
        const dual = row.querySelector(".dual");
        dual.style.setProperty("--lo", (100 * idx[0] / (keys.length - 1)) + "%");
        dual.style.setProperty("--hi", (100 * idx[1] / (keys.length - 1)) + "%");
        row.querySelectorAll("b").forEach((b, end) => {
            b.textContent = nameOf(settings.ranges[clef][end], names);
        });
    }
}

for (const row of document.querySelectorAll(".range")) {
    const clef = row.dataset.clef;
    const inputs = [...row.querySelectorAll("input")];
    inputs.forEach((input, end) => {
        // While dragging: update the labels and the track only.
        input.addEventListener("input", () => {
            let i = Number(input.value);
            const other = Number(inputs[1 - end].value);
            // Thumbs cannot cross.
            if (end === 0 && i > other) i = other;
            if (end === 1 && i < other) i = other;
            input.value = i;
            settings.ranges[clef][end] = KEYS[clef][i];
            showRanges();
        });
        // On release: a new line in the new range.
        input.addEventListener("change", () => {
            newLine();
            save();
        });
    });
}


settingsDrawer($("settings"), $("toggle-settings"));
statsPanel($("toggle-stats"));
sharedField($("keyboard-size-field"), GAME_ID, "keyboardSize");
pageWidthField($("page-width-field"), GAME_ID);
// The key list, named in the note names in use; "random" first.
function showKeys() {
    const sel = $("key");
    sel.replaceChildren(new Option(t("random"), "random"), ...KEY_LIST.map((k) => new Option(keyName(k, names), k.id)));
    sel.value = settings.key === "random" ? "random" : keyById(settings.key).id;
    $("minor-field").hidden = settings.key !== "random" && keyById(settings.key).mode !== "minor";
}

gameSeg("minor", () => settings.minorForm, (v) => {
    settings.minorForm = v;
    newLine();
});

$("key").addEventListener("change", (e) => {
    settings.key = e.target.value;
    showKeys();
    newLine();
    save();
});

namesField($("names-field"), GAME_ID, (v) => { names = v; showRanges(); showKeys(); });
newLine();
localize();
