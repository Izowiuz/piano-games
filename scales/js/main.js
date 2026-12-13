import { t, localize } from "../../shared/i18n.js";
import { Staff, CLEFS } from "../../shared/staff.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { wrongClick } from "../../shared/sound.js";
import { segmented, namesField, midiField, confirmButton, screenKeyboard } from "../../shared/ui.js";
import { record } from "../../shared/history.js";
import { KEYS as KEY_LIST, DEFAULT_KEY, keyById, keyName, spell, accidentalFor, keyAcc } from "../../shared/keys.js";
import { spelledStep, spelledName } from "../../shared/spelling.js";
import { scaleUp, tonicIn } from "./scale.js";
import { fingersFor } from "./fingering.js";

const GAME_ID = "scales";
const STORE_KEY = "scales-v1";
const ROUND_PAUSE_MS = 700;    // after the last note of a scale
const TIME_CAP_MS = 10000;     // longest time one note adds to the playing time

// Staff geometry in staff spaces.
const FIRST_NOTE_GAP = 2.8;    // from the key signature to the first note
const STEP = 2.6;              // between notes
const END_GAP = 2;             // from the last note to the final bar line
const WRONG_DX = 1.3;          // the wrong note, right of the current one

const DEFAULTS = {
    key: DEFAULT_KEY,          // a key id from keys.js, or "random": a new key every round
    minorForm: "harmonic",     // a value of MINOR_FORMS in keys.js, for minor keys
    hands: "rh",               // "rh", "lh" or "both"
    motion: "parallel",        // "parallel" or "contrary", for both hands
    octaves: 1,
    fingering: "on",
    panelOpen: true,
};

const CLEF_OF = { rh: "treble", lh: "bass" };

function load() {
    try {
        return JSON.parse(localStorage.getItem(STORE_KEY)) ?? {};
    } catch {
        return {};
    }
}

const saved = load();
const settings = { ...DEFAULTS, ...saved.settings };
const stats = { hits: 0, misses: 0, timeSum: 0, ...saved.stats };
const staff = new Staff(document.getElementById("staff"));
const $ = (id) => document.getElementById(id);

// The scale in play. steps: [{x, rh?, lh?}]; a hand's note is
// {sp, midi, finger (null: none), accidental}. pos: the step to play next.
// done: the hands of the current step already played.
let round = { key: keyById(DEFAULT_KEY), steps: [], pos: 0, done: new Set() };
let lastTime = 0;   // performance.now() of the round start or the last hit
let busy = false;   // true during the pause after a round
let names = "en";   // note names in use, from the shared settings

function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, stats }));
}

function handsInPlay() {
    return settings.hands === "both" ? ["rh", "lh"] : [settings.hands];
}

// ---- building a round ----

function roundKey() {
    if (settings.key !== "random") return keyById(settings.key);
    return KEY_LIST[Math.floor(Math.random() * KEY_LIST.length)];
}

// Ledger lines a note needs on its staff.
function ledgers(clef, sp) {
    const step = spelledStep(sp);
    const bottom = CLEFS[clef].bottomStep;
    if (step < bottom) return Math.floor((bottom - step) / 2);
    if (step > bottom + 8) return Math.floor((step - bottom - 8) / 2);
    return 0;
}

// The path of one hand: [{sp, midi, finger}] in playing order. low: the
// lowest tonic. downFirst: the left hand in contrary motion starts at the top.
function handPath(key, hand, low, downFirst) {
    const n = settings.octaves;
    const form = key.mode === "minor" ? settings.minorForm : "natural";
    const withFingers = (notes) => {
        const f = fingersFor(key, hand, n, notes);
        return notes.map((note, i) => ({ ...note, finger: f ? f[i] : null }));
    };
    const up = withFingers(scaleUp(key, low, n, form, true));
    const down = withFingers(scaleUp(key, low, n, form, false)).reverse();
    return downFirst ? [...down, ...up.slice(1)] : [...up, ...down.slice(1)];
}

// The paths of the hands in play, placed for the fewest ledger lines.
// Parallel: the left hand an octave below the right. Contrary: both hands
// start on one tonic, the right hand goes up and the left hand down.
function buildPaths(key) {
    const hands = handsInPlay();
    const contrary = hands.length === 2 && settings.motion === "contrary";
    let best = null;
    for (const octave of [4, 3, 5, 2]) {
        const paths = {};
        for (const hand of hands) {
            let low = octave;
            if (hand === "lh" && hands.length === 2) low = contrary ? octave - settings.octaves : octave - 1;
            paths[hand] = handPath(key, hand, tonicIn(key, low), contrary && hand === "lh");
        }
        const score = Math.max(...hands.flatMap((h) => paths[h].map((note) => ledgers(CLEF_OF[h], note.sp))));
        if (!best || score < best.score) best = { score, paths };
    }
    return best.paths;
}

// Accidentals by the measure rule over the whole line (it has no bar lines):
// one holds for its staff position, a return to the key signature needs a natural.
function accidentals(path, key) {
    const held = new Map();
    for (const note of path) {
        const step = spelledStep(note.sp);
        const inForce = held.has(step) ? held.get(step) : keyAcc(key, note.sp.letter);
        note.accidental = note.sp.acc === inForce ? null : note.sp.acc;
        held.set(step, note.sp.acc);
    }
}

function newRound() {
    const key = roundKey();
    const paths = buildPaths(key);
    const hands = handsInPlay();
    for (const hand of hands) accidentals(paths[hand], key);
    const x0 = Staff.keySignatureEnd(key) + FIRST_NOTE_GAP;
    const steps = paths[hands[0]].map((_, i) => {
        const step = { x: x0 + i * STEP };
        for (const hand of hands) step[hand] = paths[hand][i];
        return step;
    });
    round = { key, steps, pos: 0, done: new Set() };
    staff.layout(hands.map((h) => CLEF_OF[h]), x0 + (steps.length - 1) * STEP + END_GAP + 1, { final: true, key });
    const all = steps.flatMap((s) => hands.map((h) => s[h].midi));
    keyboard.setRange(Math.min(...all), Math.max(...all));
    keyboard.relabel();
    busy = false;
    draw();
    lastTime = performance.now();
}

// ---- drawing ----

// wrong: the key just pressed, if no hand plays it at this step.
function draw(wrong = null) {
    staff.clear();
    const hands = handsInPlay();
    const { steps, pos, done } = round;
    const fingering = settings.fingering === "on";
    if (pos < steps.length) {
        staff.cursor(steps[pos].x, hands.map((h) => ({ clef: CLEF_OF[h], midi: steps[pos][h].midi, sp: steps[pos][h].sp })));
    }
    steps.forEach((step, i) => {
        for (const hand of hands) {
            const note = step[hand];
            const cls = i < pos || (i === pos && done.has(hand)) ? "hit" : i === pos ? "current" : "target";
            const clef = CLEF_OF[hand];
            staff.noteAt(clef, note.midi, cls, step.x, { value: "q", stem: "none", sp: note.sp, accidental: note.accidental });
            if (fingering && note.finger !== null) {
                staff.fingering(clef, step.x, spelledStep(note.sp), note.finger, hand === "rh" ? "above" : "below", cls);
            }
        }
    });
    if (wrong !== null && pos < steps.length) {
        const sp = spell(wrong, round.key, settings.minorForm);
        const clef = hands.length === 2 ? (wrong >= 60 ? "treble" : "bass") : CLEF_OF[hands[0]];
        staff.noteAt(clef, wrong, "wrong", steps[pos].x + WRONG_DX, { value: "q", stem: "none", sp, accidental: accidentalFor(sp, round.key) });
    }
    showKeys();
}

// The keys of the current step still to play, with their finger numbers.
function showKeys() {
    const marks = new Map();
    const badges = new Map();
    const step = round.steps[round.pos];
    if (step && !busy) {
        for (const hand of handsInPlay()) {
            if (round.done.has(hand)) continue;
            const note = step[hand];
            marks.set(note.midi, "accent");
            if (settings.fingering === "on" && note.finger !== null) badges.set(note.midi, String(note.finger));
        }
    }
    keyboard.setMarks(marks);
    keyboard.setBadges(badges);
}

function showStats() {
    $("hits").textContent = stats.hits;
    $("misses").textContent = stats.misses;
    $("npm").textContent = stats.timeSum > 0 ? Math.round(60000 * stats.hits / stats.timeSum) : "–";
}

// ---- playing ----

function onNote(midi, on, time) {
    if (!on || busy || round.pos >= round.steps.length) return;
    const step = round.steps[round.pos];
    const hands = handsInPlay();
    // One key can be the note of both hands (the start of contrary motion).
    const matched = hands.filter((h) => !round.done.has(h) && step[h].midi === midi);
    if (!matched.length) {
        // A key already played at this step again is no mistake.
        if (hands.some((h) => step[h].midi === midi)) return;
        keyboard.verdict(midi, "wrong");
        stats.misses++;
        record(GAME_ID, { misses: 1 });
        if (effective(GAME_ID).wrongSound === "on") wrongClick();
        draw(midi);
    } else {
        keyboard.verdict(midi, "hit");
        const took = Math.min(Math.max(0, time - lastTime), TIME_CAP_MS);
        stats.hits++;
        stats.timeSum += took;
        record(GAME_ID, { hits: 1, time: took });
        lastTime = time;
        for (const h of matched) round.done.add(h);
        if (round.done.size === hands.length) {
            round.pos++;
            round.done = new Set();
        }
        if (round.pos === round.steps.length) {
            busy = true;
            setTimeout(newRound, ROUND_PAUSE_MS);
        }
        draw();
    }
    showStats();
    save();
}

// ---- MIDI and shared settings ----

useAppearance(GAME_ID);

// Clicks on the on-screen keyboard play like MIDI keys; MIDI keys show on it.
// Its labels follow the spelling of the key in use.
const keyboard = screenKeyboard($("keyboard"), GAME_ID, onNote, {
    labelFn: (m, names) => spelledName(spell(m, round.key, settings.minorForm), names),
});

midiField($("midi-field"), GAME_ID, (midi, on, time) => {
    keyboard.pressed(midi, on);
    onNote(midi, on, time);
}, {
    unsupported: $("error-unsupported"),
    noInput: $("error-no-input"),
});

// ---- settings panel ----

function showPanel() {
    $("settings").hidden = !settings.panelOpen;
    document.querySelector(".layout").classList.toggle("no-settings", !settings.panelOpen);
    $("toggle-settings").setAttribute("aria-pressed", String(settings.panelOpen));
}

$("toggle-settings").addEventListener("click", () => {
    settings.panelOpen = !settings.panelOpen;
    showPanel();
    save();
});

// A segmented control bound to one game setting.
function gameSeg(id, get, set) {
    segmented($(id), get, (v) => { set(v); save(); });
}

function showFields() {
    $("motion-field").hidden = settings.hands !== "both";
    $("minor-field").hidden = settings.key !== "random" && keyById(settings.key).mode !== "minor";
}

gameSeg("hands", () => settings.hands, (v) => {
    settings.hands = v;
    showFields();
    newRound();
});

gameSeg("motion", () => settings.motion, (v) => {
    settings.motion = v;
    newRound();
});

gameSeg("octaves", () => settings.octaves, (v) => {
    settings.octaves = Number(v);
    newRound();
});

gameSeg("fingering", () => settings.fingering, (v) => {
    settings.fingering = v;
    draw();
});

gameSeg("minor", () => settings.minorForm, (v) => {
    settings.minorForm = v;
    newRound();
});

// The key list, named in the note names in use; "random" first.
function showKeyList() {
    const sel = $("key");
    sel.replaceChildren(new Option(t("random"), "random"), ...KEY_LIST.map((k) => new Option(keyName(k, names), k.id)));
    sel.value = settings.key === "random" ? "random" : keyById(settings.key).id;
}

$("key").addEventListener("change", (e) => {
    settings.key = e.target.value;
    showFields();
    newRound();
    save();
});

confirmButton($("reset"), t("Click again to delete the statistics."), () => {
    stats.hits = stats.misses = stats.timeSum = 0;
    showStats();
    save();
});

showPanel();
showFields();
namesField($("names-field"), GAME_ID, (v) => { names = v; showKeyList(); });
showStats();
newRound();
localize();
