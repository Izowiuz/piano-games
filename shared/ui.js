// Panel controls shared by the games and the settings page.

import { RELAYOUT_EVENT } from "./i18n.js";
import { MidiIn, preferredInput } from "./midi.js";
import { Keyboard } from "./keyboard.js";
import { noteOn, noteOff } from "./sound.js";
import * as settings from "./settings.js";
import * as log from "./log.js";

// Segmented control: buttons with data-value, one pressed.
// get() gives the value, set(v) takes a new one (as a string). Returns show().
export function segmented(root, get, set) {
    const show = () => {
        for (const b of root.querySelectorAll("button")) {
            b.setAttribute("aria-pressed", String(b.dataset.value === String(get())));
        }
    };
    root.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-value]");
        if (!b || b.dataset.value === String(get())) return;
        set(b.dataset.value);
        show();
    });
    fitSegmented(root);
    show();
    return show;
}

// A segmented control too narrow for its buttons in one row shows them in a
// column. It checks again when its width changes and on RELAYOUT_EVENT (new
// texts, e.g. another language).

function fitSegmented(root) {
    const fit = () => {
        if (!root.clientWidth) return;
        root.classList.remove("seg-stack");
        if (root.scrollWidth > root.clientWidth + 1) root.classList.add("seg-stack");
    };
    let width = -1;
    new ResizeObserver(() => {
        if (root.clientWidth === width) return;
        width = root.clientWidth;
        requestAnimationFrame(fit);
    }).observe(root);
    window.addEventListener(RELAYOUT_EVENT, fit);
}

// Arms a button for a destructive action: it shows armedText, and a click
// within ms runs action. Otherwise it goes back to its text. While armed,
// button.dataset.armed is set, so the button's own click handler can skip.
export function arm(button, armedText, action, ms = 4000) {
    const idleText = button.textContent;
    const disarm = () => {
        clearTimeout(timer);
        button.removeEventListener("click", fire, true);
        button.textContent = idleText;
        button.classList.remove("armed");
        delete button.dataset.armed;
    };
    const fire = (e) => {
        e.stopImmediatePropagation();
        disarm();
        action();
    };
    button.textContent = armedText;
    button.classList.add("armed");
    button.dataset.armed = "1";
    button.addEventListener("click", fire, true);
    const timer = setTimeout(disarm, ms);
}

// A button for a destructive action: the first click arms it (see arm()),
// a second click within ms runs action.
export function confirmButton(button, armedText, action, ms = 4000) {
    button.addEventListener("click", () => {
        if (!button.dataset.armed) arm(button, armedText, action, ms);
    });
}

// A field that shows a dot and a "Use global" button while the game has its
// own value for key. field: the .field element with a .use-global button.
// Returns refresh().
export function overridable(field, gameId, key) {
    const button = field.querySelector(".use-global");
    const refresh = () => {
        const own = gameId !== "global" && settings.isOverridden(gameId, key);
        field.classList.toggle("overridden", own);
        if (button) button.hidden = !own;
    };
    button?.addEventListener("click", () => settings.clear(gameId, key));
    refresh();
    return refresh;
}

// The "Note names" field of a game. onChange(names) runs with the value now
// in use, also after a change of the global value.
export function namesField(field, gameId, onChange) {
    const value = () => settings.effective(gameId).names;
    const show = segmented(field.querySelector(".seg"), value, (v) => settings.set(gameId, "names", v));
    const refresh = overridable(field, gameId, "names");
    const update = () => { show(); refresh(); onChange?.(value()); };
    settings.onChange(update);
    update();
}

// A field of a shared setting (key) in a game's panel: a segmented control
// of the game's value, with "Use global" while the game has its own value.
export function sharedField(field, gameId, key) {
    const show = segmented(field.querySelector(".seg"), () => settings.effective(gameId)[key], (v) => settings.set(gameId, key, v));
    const refresh = overridable(field, gameId, key);
    const update = () => { show(); refresh(); };
    settings.onChange(update);
    update();
}

// The "Page width" field of a game with a long staff: "wide" lets the page
// (top bar and layout) take the whole window, so a long staff keeps its
// size.
export function pageWidthField(field, gameId) {
    const value = () => settings.effective(gameId).pageWidth;
    const show = segmented(field.querySelector(".seg"), value, (v) => settings.set(gameId, "pageWidth", v));
    const apply = () => {
        const wide = value() === "wide";
        for (const el of document.querySelectorAll(".topbar, .layout")) el.classList.toggle("wide", wide);
        show();
    };
    settings.onChange(apply);
    apply();
}

// The "MIDI input" field of a game: opens MIDI and keeps the selected input
// in step with the settings. Calls onNote(midi, on, time) like MidiIn.
// opts: {unsupported, noInput} error elements, onSelect() after the input
// changes. Returns the MidiIn.
export function midiField(field, gameId, onNote, opts) {
    const select = field.querySelector("select");
    const refresh = overridable(field, gameId, "midiInput");
    let list = [];

    // The wanted input: the stored name, else a known keyboard.
    const pick = () => {
        const name = settings.effective(gameId).midiInput;
        const want = list.find((i) => i.name === name) ?? preferredInput(list);
        if (!want) return;
        select.value = want.id;
        log.setDevice(want.name);
        if (midi.selectedId === want.id) return;
        midi.select(want.id);
        opts.onSelect?.();
    };

    // The log gets each key before the game, so the game can judge it.
    const midi = new MidiIn((note, on, time, velocity) => {
        log.key(note, on, time, velocity, false);
        if (settings.effective(gameId).keyboardSound === "midi") {
            if (on) noteOn(note);
            else noteOff(note);
        }
        onNote(note, on, time);
    }, (inputs) => {
        list = inputs;
        select.replaceChildren(...list.map((i) => new Option(i.name, i.id)));
        pick();
        opts.noInput.hidden = list.length > 0;
    });

    midi.onControl = (cc, value, time) => log.control(cc, value, time);
    midi.onTransport = opts.onTransport;

    select.addEventListener("change", () => {
        settings.set(gameId, "midiInput", select.selectedOptions[0]?.textContent ?? null);
    });
    settings.onChange(() => { refresh(); pick(); });

    midi.open().catch(() => { opts.unsupported.hidden = false; });
    return midi;
}

// The on-screen keyboard of a game in container, kept in step with the
// settings "On-screen keyboard", "Key labels" and "Keyboard sound". Clicks
// call onNote(midi, on, time) like MidiIn. opts.labelFn: see Keyboard.
// Returns the Keyboard.
export function screenKeyboard(container, gameId, onNote, opts = {}) {
    const kb = new Keyboard(container, {
        labelFn: opts.labelFn,
        onNote: (midi, on, time) => {
            if (settings.effective(gameId).keyboardSound !== "off") {
                if (on) noteOn(midi);
                else noteOff(midi);
            }
            log.key(midi, on, time, 0, true);
            onNote(midi, on, time);
        },
    });
    // "Keyboard size": the game asks for the range of its task; a fixed size
    // shows that piano instead, widened if the task goes beyond it.
    const setRange = kb.setRange.bind(kb);
    let want = null;   // the range the game asked for: [lo, hi, exact]
    const applySize = () => {
        if (!want) return;
        const size = KEYBOARD_SIZES[settings.effective(gameId).keyboardSize];
        if (!size) return setRange(...want);
        const [lo, hi] = [Math.min(size[0], want[0]), Math.max(size[1], want[1])];
        setRange(lo, hi, lo === size[0] && hi === size[1]);
    };
    kb.setRange = (lo, hi, exact = false) => {
        want = [lo, hi, exact];
        applySize();
    };
    const apply = () => {
        const v = settings.effective(gameId);
        container.hidden = v.onScreenKeyboard !== "on";
        kb.setLabels(v.keyLabels, v.names);
        applySize();
    };
    settings.onChange(apply);
    apply();
    return kb;
}

// The fixed sizes of "Keyboard size": the lowest and the highest key.
const KEYBOARD_SIZES = {
    49: [36, 84],    // C2..C6
    61: [36, 96],    // C2..C7
    76: [28, 103],   // E1..G7
    88: [21, 108],   // A0..C8
};

// The settings panel as a drawer over the game: the button opens and closes
// it, Esc and a click outside close it. It starts closed and takes no room
// from the game.
export function settingsDrawer(panel, button) {
    const show = (open) => {
        panel.classList.toggle("open", open);
        panel.inert = !open;
        button.setAttribute("aria-pressed", String(open));
    };
    show(false);
    button.addEventListener("click", () => show(!panel.classList.contains("open")));
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && panel.classList.contains("open")) {
            e.stopImmediatePropagation();
            show(false);
        }
    }, true);
    document.addEventListener("pointerdown", (e) => {
        if (!panel.classList.contains("open")) return;
        if (panel.contains(e.target) || button.contains(e.target)) return;
        show(false);
    }, true);
}

// The statistics of this game (the game of <html data-game>) in a wide
// drawer over the game, opened by the button like the settings drawer. The
// statistics code, its styles and D3 load at the first opening; each
// opening reads the log again, so the panel shows the attempts just played.
export function statsPanel(button) {
    const game = document.documentElement.dataset.game;
    const root = new URL("../", import.meta.url);
    const panel = document.createElement("aside");
    panel.className = "settings card stats-panel";
    const body = document.createElement("div");
    body.className = "game-stats";
    panel.appendChild(body);
    (document.querySelector(".layout") ?? document.body).appendChild(panel);
    settingsDrawer(panel, button);

    let ready = null;
    const load = () => ready ??= Promise.all([
        new Promise((resolve, reject) => {
            if (globalThis.d3) return resolve();
            const s = document.createElement("script");
            s.src = new URL("vendor/d3/d3.min.js", root).href;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        }),
        new Promise((resolve) => {
            const l = document.createElement("link");
            l.rel = "stylesheet";
            l.href = new URL("shared/stats.css", root).href;
            l.onload = l.onerror = resolve;
            document.head.appendChild(l);
        }),
        import(new URL(`${game}/js/stats.js`, root).href),
    ]).then(() => import("./stats.js"));

    button.addEventListener("click", async () => {
        if (!panel.classList.contains("open")) return;
        const stats = await load();
        await log.settled();
        const data = stats.decode(await log.readAll());
        body.replaceChildren();
        stats.handlerOf(game)?.render(body, data.attempts.filter((a) => a.game === game), data);
    });
}
