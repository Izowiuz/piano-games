// Settings shared by all games: global values and per-game overrides.
//
// Storage: { global: {key: value}, games: {gameId: {key: value}} }.
// Only changed keys are stored. A game uses DEFAULTS, then global, then its own
// overrides. A color with no stored value comes from the active theme.

const STORE_KEY = "piano-games-settings-v1";
// The CSS variables per scope, ready for shared/boot.js: {global|gameId: {--name: value}}.
const CSS_KEY = "piano-games-css-v1";
const CHANGE_EVENT = "piano-games-settings";

export const GAMES = [
    { id: "note-trainer", title: "Note trainer" },
    { id: "sight-reading", title: "Sight reading" },
    { id: "scales", title: "Scales" },
    { id: "chords", title: "Chords" },
    { id: "intervals", title: "Intervals" },
    { id: "ear-training", title: "Ear training" },
    { id: "songs", title: "Songs" },
];

export const THEMES = {
    light: {
        bg: "#eceff3", card: "#ffffff", ink: "#1a1c20", muted: "#6b7079", line: "#dde2e8",
        accent: "#2f5d62", note: "#1f1d1a", current: "#2f5d62", hit: "#1f8a3b", wrong: "#c62828",
        cursorColor: "#2f5d62", rightHand: "#2f5d62", leftHand: "#b5651d",
    },
    dark: {
        bg: "#1a1c1e", card: "#24272a", ink: "#e8e4dc", muted: "#9a948b", line: "#3a3e42",
        accent: "#6fb3b8", note: "#e8e4dc", current: "#a8e4e7", hit: "#4cc46a", wrong: "#ef5350",
        cursorColor: "#6fb3b8", rightHand: "#6fb3b8", leftHand: "#e0a060",
    },
};

// The colors a user can change. The others (ink, muted, line) follow the theme.
export const COLOR_KEYS = ["accent", "bg", "card", "note", "current", "hit", "wrong", "cursorColor", "rightHand", "leftHand"];

export const DEFAULTS = {
    language: "en",            // a key of STRINGS in strings.js, or "en"
    lastLesson: null,          // "YYYY-MM-DD", always global: the counters start "Since lesson" there
    names: "en",
    midiInput: null,
    wrongSound: "off",       // "on" or "off"
    onScreenKeyboard: "on",  // "on" or "off"
    keyLabels: "c",          // "off", "c" (C keys only) or "all"
    keyboardSize: "auto",    // "auto" (the notes of the task), "49", "61", "76" or "88" keys
    keyboardSound: "on",     // "on": the on-screen keyboard plays; "midi": the MIDI device too; "off"
    theme: "light",
    cursorOpacity: 0.35,
    cursorWidth: 3,          // staff units: 10 = one staff space
    staffSize: 100,          // percent of the stage width
    staffLineWidth: 1.3,     // staff units
    pageWidth: "normal",     // "normal" (at most 1200 px) or "wide" (the window): games with a long staff
};

// Keys that "Reset appearance" removes.
export const APPEARANCE_KEYS = ["theme", ...COLOR_KEYS, "cursorOpacity", "cursorWidth", "staffSize", "staffLineWidth"];

function read() {
    try {
        const d = JSON.parse(localStorage.getItem(STORE_KEY)) ?? {};
        return { global: d.global ?? {}, games: d.games ?? {} };
    } catch {
        return { global: {}, games: {} };
    }
}

function write(data) {
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
    const css = { global: cssVars(effective()) };
    for (const g of GAMES) css[g.id] = cssVars(effective(g.id));
    localStorage.setItem(CSS_KEY, JSON.stringify(css));
    window.dispatchEvent(new Event(CHANGE_EVENT));
}

// scope: "global" or a game id.
function bucket(data, scope) {
    if (scope === "global") return data.global;
    return (data.games[scope] ??= {});
}

// The values a game uses, colors resolved. gameId null: the global values.
export function effective(gameId = null) {
    const data = read();
    const v = { ...DEFAULTS, ...data.global, ...(gameId ? data.games[gameId] : {}) };
    const theme = THEMES[v.theme] ?? THEMES.light;
    for (const [k, c] of Object.entries(theme)) v[k] ??= c;
    return v;
}

export function isOverridden(gameId, key) {
    return Object.hasOwn(read().games[gameId] ?? {}, key);
}

export function set(scope, key, value) {
    const data = read();
    bucket(data, scope)[key] = value;
    write(data);
}

export function clear(scope, keys) {
    const data = read();
    const b = bucket(data, scope);
    for (const k of [].concat(keys)) delete b[k];
    write(data);
}

// cb runs after a change on this page or in another tab.
export function onChange(cb) {
    window.addEventListener(CHANGE_EVENT, cb);
    window.addEventListener("storage", (e) => { if (e.key === STORE_KEY) cb(); });
}

// The CSS variables of common.css for the values v.
function cssVars(v) {
    const css = {};
    for (const k of ["bg", "card", "ink", "muted", "line", "accent", "note", "current", "hit", "wrong"]) {
        css["--" + k] = v[k];
    }
    // Tints for soft backgrounds, mixed here so they follow the scope's own colors.
    css["--accent-soft"] = `color-mix(in srgb, ${v.accent} 15%, ${v.card})`;
    css["--wrong-soft"] = `color-mix(in srgb, ${v.wrong} 12%, ${v.card})`;
    css["--cursor-color"] = v.cursorColor;
    css["--right-hand"] = v.rightHand;
    css["--left-hand"] = v.leftHand;
    css["--cursor-opacity"] = String(v.cursorOpacity);
    css["--cursor-width"] = String(v.cursorWidth);
    css["--staff-scale"] = String(v.staffSize / 100);
    css["--staff-line"] = String(v.staffLineWidth);
    css["color-scheme"] = v.theme === "dark" ? "dark" : "light";
    // Light lines on a dark card look heavier than dark lines on white and
    // pull the eye from the notes: in the dark theme the staff lines are
    // dimmer than the notes.
    css["--staff-ink"] = v.theme === "dark" ? `color-mix(in srgb, ${v.note} 55%, ${v.card})` : "currentColor";
    // The light theme is glass: see-through cards with a blur over a soft,
    // bright background. The dark theme keeps solid cards.
    const glass = v.theme !== "dark";
    css["--glass-card"] = glass ? `color-mix(in srgb, ${v.card} 62%, transparent)` : v.card;
    css["--glass-blur"] = glass ? "blur(18px) saturate(1.4)" : "none";
    css["--glass-edge"] = glass ? "rgba(255, 255, 255, 0.85)" : v.line;
    css["--glass-glow"] = glass ? "inset 0 1px 0 rgba(255, 255, 255, 0.95)" : "0 0 #0000";
    css["--bg-image"] = glass
        ? `radial-gradient(1100px 700px at 8% -10%, #ffffff 0%, transparent 62%), ` +
          `radial-gradient(900px 600px at 105% 5%, color-mix(in srgb, ${v.accent} 18%, transparent), transparent 60%), ` +
          `radial-gradient(800px 600px at 50% 115%, color-mix(in srgb, ${v.accent} 11%, transparent), transparent 60%), ` +
          `linear-gradient(180deg, color-mix(in srgb, ${v.bg} 35%, #ffffff), ${v.bg})`
        : "none";
    return css;
}

// Sets the CSS variables of common.css on el (the page root by default).
export function applyAppearance(v, el = document.documentElement) {
    for (const [k, value] of Object.entries(cssVars(v))) el.style.setProperty(k, value);
}

// For a game page: apply the game's appearance now and after every change.
export function useAppearance(gameId) {
    const apply = () => applyAppearance(effective(gameId));
    apply();
    onChange(apply);
}
