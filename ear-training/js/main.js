import { t, localize } from "../../shared/i18n.js";
import { Staff } from "../../shared/staff.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { wrongClick, playNotes, audioRunning } from "../../shared/sound.js";
import { segmented, namesField, midiField, confirmButton, screenKeyboard } from "../../shared/ui.js";
import { record } from "../../shared/history.js";
import { keyById, spell } from "../../shared/keys.js";
import { spelledName } from "../../shared/spelling.js";
import { INTERVALS, LARGEST, RANGE, intervalTasks } from "../../shared/intervals.js";

const GAME_ID = "ear-training";
const STORE_KEY = "ear-training-v1";
const HIT_PAUSE_MS = 1800;     // both notes stay on screen this long after a hit
const TIME_CAP_MS = 20000;     // longest time one task adds to the average
const C_MAJOR = keyById("C");

// The interval sound, in seconds.
const NOTE_LENGTH = 0.9;       // the first note sounds this long before the second
const LAST_LENGTH = 1.4;

// Staff geometry in staff spaces.
const NOTE_GAP = 3;            // from the clef to the first note
const NOTE_STEP = 5;           // between the two notes
const END_GAP = 4;             // from the second note to the final bar line

const DEFAULTS = {
    largest: "third",          // a key of LARGEST in intervals.js
    direction: "up",           // "up", "down" or "both"
    clef: "treble",            // "treble", "bass" or "both"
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
// wrong: Set of interval names chosen in error}.
let task = null;
let shownAt = null; // performance.now() when the interval first sounded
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

function same(a, b) {
    return a.interval === b.interval && a.up === b.up && a.from.midi === b.from.midi;
}

// Pick an interval first, then a start note: each interval comes equally often.
function newTask() {
    const list = intervalTasks(settings.largest, settings.direction, clefs());
    const kinds = [...new Set(list.map((x) => x.interval))];
    let next;
    do {
        const kind = pick(kinds);
        next = pick(list.filter((x) => x.interval === kind));
    } while (task && list.length > 1 && same(next, task));
    task = { ...next, wrong: new Set() };
    busy = false;
    shownAt = null;
    keyboard.relabel();
    showAnswers();
    draw();
    // The browser keeps the audio off until a click: then Listen plays it.
    if (audioRunning()) listen();
}

// ---- drawing ----

function draw() {
    $("name").textContent = busy ? `${t(task.interval.name)} ${t(task.up ? "up" : "down")}` : "";
    const x = staff.layout([task.clef], Staff.keySignatureEnd(C_MAJOR) + NOTE_GAP + NOTE_STEP + END_GAP, { final: true });
    if (busy) {
        const note = (n, nx) => staff.noteAt(task.clef, n.midi, "hit", nx, { sp: n.sp, accidental: n.sp.acc || null });
        note(task.from, x + NOTE_GAP);
        note(task.to, x + NOTE_GAP + NOTE_STEP);
    }
    $("tones").textContent = busy ? [task.from, task.to].map((n) => spelledName(n.sp, names)).join("–") : "";
    showKeys();
}

// One button per interval the setting "Largest interval" allows.
function showAnswers() {
    const list = INTERVALS.filter((i) => i.semis <= LARGEST[settings.largest]);
    $("answers").replaceChildren(...list.map((interval) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn";
        b.textContent = t(interval.name);
        if (task?.wrong.has(interval.name)) b.classList.add("wrong");
        if (busy && interval === task.interval) b.classList.add("hit");
        b.addEventListener("click", () => answer(interval));
        return b;
    }));
}

// After a hit: both keys, with badges 1 and 2.
function showKeys() {
    const marks = new Map();
    const badges = new Map();
    if (task && busy) {
        marks.set(task.from.midi, "hit");
        marks.set(task.to.midi, "hit");
        badges.set(task.from.midi, "1");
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
    shownAt ??= performance.now();
}

// ---- answering ----

function answer(interval) {
    if (busy || !task || task.wrong.has(interval.name)) return;
    // An answer before the interval sounded: play it, do not count it.
    if (shownAt === null) {
        listen();
        return;
    }
    if (interval === task.interval) {
        const took = Math.min(Math.max(0, performance.now() - shownAt), TIME_CAP_MS);
        stats.hits++;
        stats.timeSum += took;
        record(GAME_ID, { hits: 1, time: took });
        busy = true;
        keyboard.relabel();
        draw();
        setTimeout(newTask, HIT_PAUSE_MS);
    } else {
        task.wrong.add(interval.name);
        stats.misses++;
        record(GAME_ID, { misses: 1 });
        if (effective(GAME_ID).wrongSound === "on") wrongClick();
    }
    showAnswers();
    showStats();
    save();
}

// ---- MIDI and shared settings ----

useAppearance(GAME_ID);

// Labels: the task notes as spelled after a hit, other keys as in C major.
function label(midi) {
    if (busy && task?.from.midi === midi) return task.from.sp;
    if (busy && task?.to.midi === midi) return task.to.sp;
    return spell(midi, C_MAJOR);
}

// The keys only let you look for the notes: they give no answer.
const keyboard = screenKeyboard($("keyboard"), GAME_ID, () => {}, {
    labelFn: (m, names) => spelledName(label(m), names),
});

function showRange() {
    const cs = clefs();
    keyboard.setRange(Math.min(...cs.map((c) => RANGE[c][0])), Math.max(...cs.map((c) => RANGE[c][1])));
}

midiField($("midi-field"), GAME_ID, (midi, on) => keyboard.pressed(midi, on), {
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

gameSeg("largest", () => settings.largest, (v) => { settings.largest = v; newTask(); });
gameSeg("direction", () => settings.direction, (v) => { settings.direction = v; newTask(); });
gameSeg("clef", () => settings.clef, (v) => { settings.clef = v; showRange(); newTask(); });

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
