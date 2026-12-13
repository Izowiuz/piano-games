import { t, localize } from "../../shared/i18n.js";
import { Staff } from "../../shared/staff.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { wrongClick, playNotes, audioRunning } from "../../shared/sound.js";
import { segmented, namesField, midiField, confirmButton, screenKeyboard } from "../../shared/ui.js";
import { record } from "../../shared/history.js";
import { keyById, spell } from "../../shared/keys.js";
import { spelledName } from "../../shared/spelling.js";
import { RANGE, intervalTasks } from "../../shared/intervals.js";

const GAME_ID = "intervals";
const STORE_KEY = "intervals-v1";
const HIT_PAUSE_MS = 1600;     // both notes stay on screen this long after a hit
const TIME_CAP_MS = 20000;     // longest time one task adds to the average
const C_MAJOR = keyById("C");

// The interval sound in ear mode, in seconds.
const NOTE_LENGTH = 0.9;       // the first note sounds this long before the second
const LAST_LENGTH = 1.4;

// Staff geometry in staff spaces.
const NOTE_GAP = 3;            // from the clef to the first note
const NOTE_STEP = 5;           // between the two notes
const END_GAP = 4;             // from the second note to the final bar line

const DEFAULTS = {
    mode: "name",              // "name" or "ear"
    largest: "fifth",          // a key of LARGEST in intervals.js
    direction: "up",           // "up", "down" or "both"
    clef: "treble",            // "treble", "bass" or "both"
    hint: "mistake",           // "always", "mistake" or "off"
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

// The task in play: {interval, up, clef, from: {sp, midi}, to: {sp, midi},
// missed}. missed: a mistake was made on this task.
let task = null;
let shownAt = 0;    // performance.now() when the task appeared
let busy = false;   // true during the pause after a hit
let names = "en";   // note names in use, from the shared settings

function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, stats }));
}

// ---- building a task ----

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function clefs() {
    return settings.clef === "both" ? ["treble", "bass"] : [settings.clef];
}

function pool() {
    return intervalTasks(settings.largest, settings.direction, clefs());
}

function same(a, b) {
    return a.interval === b.interval && a.up === b.up && a.from.midi === b.from.midi;
}

function newTask() {
    const list = pool();
    let next = pick(list);
    // No task twice in a row, if there is a choice.
    if (task && list.length > 1) {
        while (same(next, task)) next = pick(list);
    }
    task = { ...next, missed: false };
    busy = false;
    shownAt = performance.now();
    keyboard.relabel();
    draw();
    if (settings.mode === "ear" && audioRunning()) listen();
}

// ---- drawing ----

function intervalName() {
    return `${t(task.interval.name)} ${t(task.up ? "up" : "down")}`;
}

function draw() {
    const ear = settings.mode === "ear";
    $("name").textContent = !ear || busy ? intervalName() : "";
    $("listen-row").hidden = !ear;
    $("hint-name").hidden = ear;
    $("hint-ear").hidden = !ear;
    const x = staff.layout([task.clef], Staff.keySignatureEnd(C_MAJOR) + NOTE_GAP + NOTE_STEP + END_GAP, { final: true });
    const at = x + NOTE_GAP;
    const note = (n, cls, nx) => staff.noteAt(task.clef, n.midi, cls, nx, { sp: n.sp, accidental: n.sp.acc || null });
    note(task.from, busy ? "hit" : "current", at);
    if (busy) note(task.to, "hit", at + NOTE_STEP);
    $("tones").textContent = busy ? [task.from, task.to].map((n) => spelledName(n.sp, names)).join("–") : "";
    showKeys();
}

// The start key: always marked, with badge 1. The target key: marked with
// badge 2 when the hint is on.
function showKeys() {
    const marks = new Map();
    const badges = new Map();
    if (!task) return;
    marks.set(task.from.midi, busy ? "hit" : "accent");
    badges.set(task.from.midi, "1");
    const on = settings.hint === "always" || (settings.hint === "mistake" && task.missed);
    if (busy) {
        marks.set(task.to.midi, "hit");
        badges.set(task.to.midi, "2");
    } else if (on) {
        marks.set(task.to.midi, "accent");
        badges.set(task.to.midi, "2");
    }
    keyboard.setMarks(marks);
    keyboard.setBadges(badges);
}

function showStats() {
    $("hits").textContent = stats.hits;
    $("misses").textContent = stats.misses;
    $("avg").textContent = stats.hits ? (stats.timeSum / stats.hits / 1000).toFixed(2) + " s" : "–";
}

// The two notes of the task, one after the other.
function listen() {
    if (!task) return;
    playNotes([
        { midi: task.from.midi, delay: 0, length: NOTE_LENGTH },
        { midi: task.to.midi, delay: NOTE_LENGTH, length: LAST_LENGTH },
    ]);
}

// ---- playing ----

function miss() {
    stats.misses++;
    record(GAME_ID, { misses: 1 });
    if (effective(GAME_ID).wrongSound === "on") wrongClick();
    if (!task.missed) {
        task.missed = true;
        showKeys();
    }
}

// A key went down. The start key again is no mistake.
function onPress(midi, time) {
    if (busy || !task || midi === task.from.midi) return;
    if (midi === task.to.midi) {
        keyboard.verdict(midi, "hit");
        hit(time);
    } else {
        keyboard.verdict(midi, "wrong");
        miss();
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
    keyboard.relabel();
    draw();
    setTimeout(newTask, HIT_PAUSE_MS);
}

// ---- MIDI and shared settings ----

useAppearance(GAME_ID);

// Labels: the task notes as spelled, other keys as in C major.
function label(midi) {
    if (task?.from.midi === midi) return task.from.sp;
    if (task?.to.midi === midi && busy) return task.to.sp;
    return spell(midi, C_MAJOR);
}

const keyboard = screenKeyboard($("keyboard"), GAME_ID, (midi, on, time) => {
    if (on) onPress(midi, time);
}, {
    labelFn: (m, names) => spelledName(label(m), names),
});

function showRange() {
    const cs = clefs();
    keyboard.setRange(Math.min(...cs.map((c) => RANGE[c][0])), Math.max(...cs.map((c) => RANGE[c][1])));
}

midiField($("midi-field"), GAME_ID, (midi, on, time) => {
    keyboard.pressed(midi, on);
    if (on) onPress(midi, time);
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

gameSeg("mode", () => settings.mode, (v) => { settings.mode = v; newTask(); });
gameSeg("largest", () => settings.largest, (v) => { settings.largest = v; newTask(); });
gameSeg("direction", () => settings.direction, (v) => { settings.direction = v; newTask(); });
gameSeg("clef", () => settings.clef, (v) => { settings.clef = v; showRange(); newTask(); });
gameSeg("hint", () => settings.hint, (v) => { settings.hint = v; showKeys(); });

// The click also unlocks the audio, so the first task can sound.
$("listen").addEventListener("click", listen);

confirmButton($("reset"), t("Click again to delete the statistics."), () => {
    stats.hits = stats.misses = stats.timeSum = 0;
    showStats();
    save();
});

showPanel();
showRange();
namesField($("names-field"), GAME_ID, (v) => {
    names = v;
    if (task) draw();
});
showStats();
newTask();
localize();
