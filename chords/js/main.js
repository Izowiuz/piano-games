import { t, localize } from "../../shared/i18n.js";
import { Staff } from "../../shared/staff.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { wrongClick } from "../../shared/sound.js";
import { segmented, namesField, midiField, confirmButton, screenKeyboard } from "../../shared/ui.js";
import { record } from "../../shared/history.js";
import { KEYS as KEY_LIST, DEFAULT_KEY, keyById, keyName, spell, accidentalFor } from "../../shared/keys.js";
import { midiOf, pcOf, pitchClassName, spelledName } from "../../shared/spelling.js";
import { LEVELS, DEGREES, keyChords, allChords, chordSymbol, romanNumeral } from "../../shared/chords.js";

const GAME_ID = "chords";
const STORE_KEY = "chords-v1";
const HIT_PAUSE_MS = 1400;     // the chord tones stay on screen this long after a hit
const TIME_CAP_MS = 20000;     // longest time one chord adds to the average
const KEYS_LO = 48, KEYS_HI = 84;   // C3..C6, the on-screen keyboard

// The lowest note of a chord on each staff: the first bass tone from here up.
const LOWEST = { treble: 60, bass: 48 };   // C4, C3

// Staff geometry in staff spaces.
const CHORD_GAP = 4;           // from the key signature to the chord
const END_GAP = 6;             // from the chord to the final bar line

const DEFAULTS = {
    types: "basic",            // a key of LEVELS in chords.js
    source: "key",             // "key" or "all"
    key: DEFAULT_KEY,
    minorForm: "harmonic",
    inversions: "off",
    show: "both",              // "symbol", "staff" or "both"
    hint: "always",            // "always", "mistake" or "off"
    panelOpen: true,
};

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

// The chord in play: {chord, inversion, clef, voicing: [{sp, midi, degree}],
// key, missed}. missed: a mistake was made on this chord.
let task = null;
let shownAt = 0;    // performance.now() when the chord appeared
let busy = false;   // true during the pause after a hit
let names = "en";   // note names in use, from the shared settings
const held = new Set();      // MIDI keys down
const latched = new Set();   // on-screen keys clicked on

function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, stats }));
}

// ---- building a task ----

function staffKey() {
    return settings.source === "key" ? keyById(settings.key) : keyById("C");
}

function pool() {
    const types = LEVELS[settings.types];
    if (settings.source === "all") return allChords(types);
    const key = keyById(settings.key);
    return keyChords(key, types, key.mode === "minor" ? settings.minorForm : "natural");
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// Close position from the bass tone up, on a random staff: [{sp, midi, degree}].
function voice(chord, inversion) {
    const order = chord.tones.map((tone, degree) => ({ tone, degree }));
    const rotated = [...order.slice(inversion), ...order.slice(0, inversion)];
    const clef = Math.random() < 0.5 ? "treble" : "bass";
    const bassPc = pcOf(rotated[0].tone);
    let bassMidi = LOWEST[clef];
    while (bassMidi % 12 !== bassPc) bassMidi++;
    const voicing = [];
    let prev = null;
    for (const { tone, degree } of rotated) {
        let octave = -1;
        let sp, midi;
        do {
            octave++;
            sp = { letter: tone.letter, acc: tone.acc, octave };
            midi = midiOf(sp);
        } while (prev === null ? midi < bassMidi : midi <= prev);
        voicing.push({ sp, midi, degree });
        prev = midi;
    }
    return { clef, voicing };
}

function newTask() {
    const list = pool();
    let chord = pick(list);
    // No chord twice in a row, if there is a choice.
    if (task && list.length > 1) {
        while (chordSymbol(chord) === chordSymbol(task.chord)) chord = pick(list);
    }
    const inversion = settings.inversions === "on" ? Math.floor(Math.random() * chord.tones.length) : 0;
    const key = staffKey();
    task = { chord, inversion, key, missed: false, ...voice(chord, inversion) };
    clearLatched();
    busy = false;
    $("tones").textContent = "";
    shownAt = performance.now();
    draw();
}

// ---- drawing ----

function draw() {
    const { chord, inversion, key, clef, voicing } = task;
    const showSymbol = settings.show !== "staff";
    const showStaff = settings.show !== "symbol";
    $("symbol").textContent = showSymbol ? chordSymbol(chord, inversion) : "";
    $("numeral").textContent = showSymbol && settings.source === "key" && chord.degree !== null ? `(${romanNumeral(chord)})` : "";
    $("staff").hidden = !showStaff;
    if (showStaff) {
        const x = staff.layout(["treble", "bass"], Staff.keySignatureEnd(key) + CHORD_GAP + END_GAP, { final: true, key });
        const cls = busy ? "hit" : "current";
        staff.chordAt(clef, voicing.map((v) => ({ ...v, cls, accidental: accidentalFor(v.sp, key) })), x + CHORD_GAP);
    }
    showKeys();
}

// Keys down: green when a chord tone, red when not. The hint: the voicing
// with its chord degrees (1 3 5 7).
function showKeys() {
    const marks = new Map();
    const badges = new Map();
    if (!task) return;
    const on = settings.hint === "always" || (settings.hint === "mistake" && task.missed);
    if (on && !busy) {
        for (const v of task.voicing) {
            marks.set(v.midi, "accent");
            badges.set(v.midi, DEGREES[v.degree]);
        }
    }
    for (const m of active()) marks.set(m, task.chord.pcs.has(m % 12) ? "hit" : "wrong");
    keyboard.setMarks(marks);
    keyboard.setBadges(badges);
}

function showStats() {
    $("hits").textContent = stats.hits;
    $("misses").textContent = stats.misses;
    $("avg").textContent = stats.hits ? (stats.timeSum / stats.hits / 1000).toFixed(2) + " s" : "–";
}

// ---- playing ----

function active() {
    return new Set([...held, ...latched]);
}

function miss() {
    stats.misses++;
    record(GAME_ID, { misses: 1 });
    if (effective(GAME_ID).wrongSound === "on") wrongClick();
    if (!task.missed) {
        task.missed = true;
        showKeys();
    }
}

// A key went down. The chord is played when the keys down give exactly its
// tones, with the right bass when inversions are on.
function onPress(midi, time) {
    if (busy || !task) return;
    const inChord = task.chord.pcs.has(midi % 12);
    keyboard.verdict(midi, inChord ? "hit" : "wrong");
    if (!inChord) {
        miss();
    } else {
        const keys = [...active()];
        const pcs = new Set(keys.map((m) => m % 12));
        const full = pcs.size === task.chord.pcs.size && [...pcs].every((p) => task.chord.pcs.has(p));
        if (full) {
            const bassOk = settings.inversions === "off" || Math.min(...keys) % 12 === task.voicing[0].midi % 12;
            if (bassOk) hit(time);
            else miss();
        }
    }
    showStats();
    save();
}

function hit(time) {
    const took = Math.min(Math.max(0, time - shownAt), TIME_CAP_MS);
    stats.hits++;
    stats.timeSum += took;
    record(GAME_ID, { hits: 1, time: took });
    busy = true;
    $("tones").textContent = task.voicing.map((v) => pitchClassName(v.sp, names)).join("–");
    draw();
    setTimeout(newTask, HIT_PAUSE_MS);
}

function clearLatched() {
    const keys = [...latched];
    latched.clear();
    for (const m of keys) keyboard.pressed(m, false);
}

// ---- MIDI and shared settings ----

useAppearance(GAME_ID);

// On-screen keys latch: a click holds a key down, a second click lets it go,
// so a mouse can play a chord. Labels follow the spelling of the chord's key.
const keyboard = screenKeyboard($("keyboard"), GAME_ID, (midi, on, time) => {
    if (on) {
        if (latched.has(midi)) {
            latched.delete(midi);
        } else {
            latched.add(midi);
            onPress(midi, time);
        }
        showKeys();
    }
    // The keyboard lets go of a key on release: show the latch again.
    queueMicrotask(() => keyboard.pressed(midi, latched.has(midi)));
}, {
    labelFn: (m, names) => spelledName(spell(m, task?.key ?? staffKey(), settings.minorForm), names),
});
keyboard.setRange(KEYS_LO, KEYS_HI);

midiField($("midi-field"), GAME_ID, (midi, on, time) => {
    keyboard.pressed(midi, on);
    if (on) {
        held.add(midi);
        onPress(midi, time);
    } else {
        held.delete(midi);
    }
    showKeys();
}, {
    unsupported: $("error-unsupported"),
    noInput: $("error-no-input"),
    onSelect: () => held.clear(),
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
    const fromKey = settings.source === "key";
    $("key-field").hidden = !fromKey;
    $("minor-field").hidden = !fromKey || keyById(settings.key).mode !== "minor";
}

gameSeg("types", () => settings.types, (v) => { settings.types = v; newTask(); });
gameSeg("source", () => settings.source, (v) => { settings.source = v; showFields(); keyboard.relabel(); newTask(); });
gameSeg("minor", () => settings.minorForm, (v) => { settings.minorForm = v; newTask(); });
gameSeg("inversions", () => settings.inversions, (v) => { settings.inversions = v; newTask(); });
gameSeg("show", () => settings.show, (v) => { settings.show = v; draw(); });
gameSeg("hint", () => settings.hint, (v) => { settings.hint = v; showKeys(); });

// The key list, named in the note names in use.
function showKeyList() {
    const sel = $("key");
    sel.replaceChildren(...KEY_LIST.map((k) => new Option(keyName(k, names), k.id)));
    sel.value = keyById(settings.key).id;
}

$("key").addEventListener("change", (e) => {
    settings.key = e.target.value;
    showFields();
    keyboard.relabel();
    newTask();
    save();
});

confirmButton($("reset"), t("Click again to delete the statistics."), () => {
    stats.hits = stats.misses = stats.timeSum = 0;
    showStats();
    save();
});

showPanel();
showFields();
namesField($("names-field"), GAME_ID, (v) => {
    names = v;
    showKeyList();
    if (busy && task) $("tones").textContent = task.voicing.map((v) => pitchClassName(v.sp, names)).join("–");
});
showStats();
newTask();
localize();
