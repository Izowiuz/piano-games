import { t, localize } from "../../shared/i18n.js";
import { nameOf, whiteKeys } from "../../shared/notes.js";
import { Staff, CLEF_LIMITS } from "../../shared/staff.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { wrongClick } from "../../shared/sound.js";
import { segmented, namesField, midiField, confirmButton, screenKeyboard } from "../../shared/ui.js";
import { spelledName } from "../../shared/spelling.js";
import { record } from "../../shared/history.js";
import { KEYS as KEY_LIST, DEFAULT_KEY, keyById, keyName, scaleNotes, spell, accidentalFor } from "../../shared/keys.js";
import { Trainer } from "./trainer.js";

const GAME_ID = "note-trainer";
const STORE_KEY = "note-trainer-v1";
const HIT_PAUSE_MS = 450;

const DEFAULTS = {
    clef: "treble",
    pool: "all",               // "all" or "weak"
    key: DEFAULT_KEY,          // a key id from keys.js
    minorForm: "natural",      // a value of MINOR_FORMS, for minor keys
    ranges: { treble: [60, 79], bass: [41, 60] },  // C4..G5, F2..C4
    panelOpen: true,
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
// The statistics page opens the trainer with ?pool=weak.
const urlPool = new URLSearchParams(location.search).get("pool");
if (urlPool === "weak" || urlPool === "all") {
    settings.pool = urlPool;
    history.replaceState(null, "", location.pathname);
}
const trainer = new Trainer(saved.trainer);
const staff = new Staff(document.getElementById("staff"));
const $ = (id) => document.getElementById(id);

let busy = false;  // true during the pause after a hit
let names = "en";  // note names in use, from the shared settings

function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, trainer }));
}

function activeClefs() {
    return settings.clef === "both" ? ["treble", "bass"] : [settings.clef];
}

// ---- game ----

function showStats() {
    $("hits").textContent = trainer.hits;
    $("misses").textContent = trainer.misses;
    const avg = trainer.averageTime();
    $("avg").textContent = avg === null ? "–" : (avg / 1000).toFixed(2) + " s";
}

function nextNote() {
    trainer.next();
    staff.clearNotes();
    drawNote(trainer.current.clef, trainer.current.midi, "target");
}

// A note spelled for the key, with an accidental when the key signature lacks it.
function drawNote(clef, midi, cls, dx = 0) {
    const key = keyById(settings.key);
    const sp = spell(midi, key, settings.minorForm);
    staff.note(clef, midi, cls, dx, { sp, accidental: accidentalFor(sp, key) });
}

// The on-screen keyboard spans the ranges of the clefs in use.
function keyboardRange() {
    const clefs = activeClefs();
    keyboard.setRange(Math.min(...clefs.map((c) => settings.ranges[c][0])), Math.max(...clefs.map((c) => settings.ranges[c][1])));
    keyboard.relabel();
}

function rebuild() {
    const clefs = activeClefs();
    keyboardRange();
    staff.layout(clefs, undefined, { key: keyById(settings.key) });
    const pool = [];
    for (const clef of clefs) {
        const [lo, hi] = settings.ranges[clef];
        // A range too narrow for any scale note keeps its white keys.
        const notes = scaleNotes(keyById(settings.key), lo, hi, settings.minorForm);
        for (const midi of notes.length ? notes : whiteKeys(lo, hi)) pool.push({ clef, midi });
    }
    trainer.setPool(settings.pool === "weak" ? trainer.weakest(pool) : pool);
    busy = false;
    nextNote();
}

function onNote(midi, on) {
    if (!on || busy || !trainer.current) return;
    const timeBefore = trainer.timeSum;
    const result = trainer.press(midi);
    keyboard.verdict(midi, result === "hit" ? "hit" : "wrong");
    record(GAME_ID, result === "hit" ? { hits: 1, time: trainer.timeSum - timeBefore } : { misses: 1 });
    const { clef, midi: target } = trainer.current;
    staff.clearNotes();
    if (result === "hit") {
        drawNote(clef, target, "hit");
        busy = true;
        setTimeout(() => { busy = false; nextNote(); }, HIT_PAUSE_MS);
    } else {
        drawNote(clef, target, "target");
        drawNote(clef, midi, "wrong", 3.5);
        if (effective(GAME_ID).wrongSound === "on") wrongClick();
    }
    showStats();
    save();
}

// ---- MIDI and shared settings ----

useAppearance(GAME_ID);

// Clicks on the on-screen keyboard play like MIDI keys; MIDI keys show on it.
// Its labels follow the spelling of the key in use.
const keyboard = screenKeyboard($("keyboard"), GAME_ID, onNote, {
    labelFn: (m, names) => spelledName(spell(m, keyById(settings.key), settings.minorForm), names),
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

segmented($("pool"), () => settings.pool, (v) => {
    settings.pool = v;
    rebuild();
    save();
});

segmented($("clef"), () => settings.clef, (v) => {
    settings.clef = v;
    showRanges();
    rebuild();
    save();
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
        // On release: new note pool.
        input.addEventListener("change", () => {
            rebuild();
            save();
        });
    });
}

confirmButton($("reset"), t("Click again to delete the statistics."), () => {
    trainer.reset();
    showStats();
    save();
});

showPanel();
// The key list, named in the note names in use.
function showKeys() {
    const sel = $("key");
    sel.replaceChildren(...KEY_LIST.map((k) => new Option(keyName(k, names), k.id)));
    sel.value = keyById(settings.key).id;
    $("minor-field").hidden = keyById(settings.key).mode !== "minor";
}

segmented($("minor"), () => settings.minorForm, (v) => {
    settings.minorForm = v;
    rebuild();
    save();
});

$("key").addEventListener("change", (e) => {
    settings.key = e.target.value;
    showKeys();
    rebuild();
    save();
});

namesField($("names-field"), GAME_ID, (v) => { names = v; showRanges(); showKeys(); });
showStats();
rebuild();
localize();
