// The settings page: global values, or the overrides of one game.

import { t, localize } from "../../shared/i18n.js";
import * as settings from "../../shared/settings.js";
import { Staff } from "../../shared/staff.js";
import { MidiIn, preferredInput } from "../../shared/midi.js";
import { segmented, confirmButton } from "../../shared/ui.js";
import { dayKey } from "../../shared/history.js";
import * as log from "../../shared/log.js";

const $ = (id) => document.getElementById(id);

// Slider value as shown next to the slider.
const FORMAT = {
    cursorOpacity: (v) => Math.round(v * 100) + " %",
    cursorWidth: (v) => Number(v).toFixed(1),
    staffSize: (v) => v + " %",
    staffLineWidth: (v) => Number(v).toFixed(1),
};

// "global" or a game id; from ?game= on the link of a game panel.
let scope = new URLSearchParams(location.search).get("game");
if (!settings.GAMES.some((g) => g.id === scope)) scope = "global";

const gameOf = () => (scope === "global" ? null : scope);
const value = (key) => settings.effective(gameOf())[key];

// ---- scope ----

const scopeSelect = $("scope");
scopeSelect.replaceChildren(
    new Option(t("all games"), "global"),
    ...settings.GAMES.map((g) => new Option(t(g.title), g.id)),
);
scopeSelect.value = scope;
scopeSelect.addEventListener("change", () => {
    scope = scopeSelect.value;
    const url = new URL(location.href);
    if (scope === "global") url.searchParams.delete("game");
    else url.searchParams.set("game", scope);
    history.replaceState(null, "", url);
    render();
});

// ---- language: one for all games, so always global ----

segmented($("language"), () => settings.effective(null).language, (v) => settings.set("global", "language", v));

// ---- the last lesson: one date for all games ----

const lesson = $("last-lesson");
const showLesson = () => { lesson.value = settings.effective(null).lastLesson ?? ""; };
// Each lesson date set also goes into the practice log as a mark.
const setLesson = (date) => {
    settings.set("global", "lastLesson", date);
    if (date) log.mark("lesson", date);
};
lesson.addEventListener("change", () => setLesson(lesson.value || null));
$("lesson-today").addEventListener("click", () => setLesson(dayKey()));
settings.onChange(showLesson);
showLesson();

// ---- fields ----

// One entry per [data-key] field: show() puts the value in the control.
const fields = [];

for (const field of document.querySelectorAll(".field[data-key]")) {
    const key = field.dataset.key;
    const entry = { field, key, show: () => {} };
    field.querySelector(".use-global").addEventListener("click", () => settings.clear(scope, key));

    const seg = field.querySelector(".seg");
    const color = field.querySelector('input[type="color"]');
    const range = field.querySelector('input[type="range"]');
    if (seg) {
        entry.show = segmented(seg, () => value(key), (v) => settings.set(scope, key, v));
    } else if (color) {
        entry.show = () => { color.value = value(key); };
        color.addEventListener("input", () => settings.set(scope, key, color.value));
    } else if (range) {
        const out = field.querySelector("b");
        entry.show = () => {
            range.value = value(key);
            out.textContent = FORMAT[key](value(key));
        };
        range.addEventListener("input", () => settings.set(scope, key, Number(range.value)));
    }
    fields.push(entry);
}

// ---- MIDI input: only lists the inputs, plays nothing ----

let inputs = [];
const midiSelect = $("midi-input");

function showMidi() {
    midiSelect.replaceChildren(...inputs.map((i) => new Option(i.name, i.name)));
    const want = inputs.find((i) => i.name === value("midiInput")) ?? preferredInput(inputs);
    if (want) midiSelect.value = want.name;
}

midiSelect.addEventListener("change", () => settings.set(scope, "midiInput", midiSelect.value));
fields.find((f) => f.key === "midiInput").show = showMidi;

new MidiIn(() => {}, (list) => {
    inputs = list;
    showMidi();
    $("error-no-input").hidden = list.length > 0;
}).open().catch(() => { $("error-unsupported").hidden = false; });

// ---- reset ----

confirmButton($("reset"), t("Click again to reset the appearance."), () => settings.clear(scope, settings.APPEARANCE_KEYS));

// ---- preview: two hits, the current note with the cursor, a wrong key ----

const staff = new Staff($("staff"));
const PREVIEW = [64, 67, 65, 69, 72, 71];   // E4 G4 F4 A4 C5 B4
const CURRENT = 2;
const WRONG = 62;                            // D4
const x = (i) => 7 + i * 4.5;

function drawPreview() {
    staff.layout(["treble"], x(PREVIEW.length - 1) + 4);
    staff.cursor(x(CURRENT));
    PREVIEW.forEach((midi, i) => {
        const cls = i < CURRENT ? "hit" : i === CURRENT ? "current" : "target";
        staff.noteAt("treble", midi, cls, x(i));
    });
    staff.noteAt("treble", WRONG, "wrong", x(CURRENT) + 1.8);
}

// ---- render ----

function render() {
    settings.applyAppearance(settings.effective());
    settings.applyAppearance(settings.effective(gameOf()), $("preview"));
    for (const { field, key, show } of fields) {
        const own = scope !== "global" && settings.isOverridden(scope, key);
        field.classList.toggle("overridden", own);
        field.querySelector(".use-global").hidden = !own;
        show();
    }
}

settings.onChange(render);
drawPreview();
render();
localize();
