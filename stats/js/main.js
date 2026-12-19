// The statistics page: the games' own statistics (shared/stats.js) and the
// data file (download and upload).

import { t, localize } from "../../shared/i18n.js";
import { useAppearance } from "../../shared/settings.js";
import { dayKey } from "../../shared/history.js";
import { arm } from "../../shared/ui.js";
import { loadHandlers, renderAll } from "../../shared/stats.js";

const $ = (id) => document.getElementById(id);

// localStorage keys of all games. The data file holds every key with one of these prefixes.
const PREFIXES = ["piano-games-", "note-trainer-", "sight-reading-", "scales-", "chords-", "intervals-", "ear-training-", "songs-"];
const FILE_FORMAT = "piano-games-data";
const FILE_VERSION = 1;

useAppearance(null);

// ---- data file ----

const ours = (key) => PREFIXES.some((p) => key.startsWith(p));

$("download").addEventListener("click", () => {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (ours(k)) data[k] = localStorage.getItem(k);
    }
    const file = { format: FILE_FORMAT, version: FILE_VERSION, exported: new Date().toISOString(), data };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `piano-games-${dayKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
});

// Returns the data of a valid file, else null.
function parseFile(text) {
    try {
        const f = JSON.parse(text);
        if (f?.format !== FILE_FORMAT || f.version !== FILE_VERSION) return null;
        if (!f.data || typeof f.data !== "object") return null;
        for (const [k, v] of Object.entries(f.data)) {
            if (!ours(k) || typeof v !== "string") return null;
        }
        return f.data;
    } catch {
        return null;
    }
}

function replaceAll(data) {
    const old = [];
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (ours(k)) old.push(k);
    }
    for (const k of old) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
    location.reload();
}

$("upload").addEventListener("click", () => {
    // While armed, arm() takes the click.
    if (!$("upload").dataset.armed) $("file").click();
});

$("file").addEventListener("change", async () => {
    const f = $("file").files[0];
    $("file").value = "";
    if (!f) return;
    const data = parseFile(await f.text());
    $("error-file").hidden = data !== null;
    if (data) arm($("upload"), t("Click again to replace all data."), () => replaceAll(data));
});
localize();

// ---- the games' own statistics handlers ----

loadHandlers(new URL("../../", import.meta.url)).then(() => renderAll((game) => {
    const section = document.querySelector(`section[data-game="${game}"]`);
    if (!section) return null;
    const el = document.createElement("div");
    el.className = "game-stats";
    section.appendChild(el);
    return el;
}, $("overview"))).then(() => {
    // A link from a game (stats/#<game>) goes to its section once it is drawn.
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView({ behavior: "instant" });
    markGame();
});

// ---- the bar of games: a link to each game's section ----

// The bar sticks under the top of the window. The link of the section in
// view is marked. The links take the names from the section titles.
function gameNav() {
    const nav = $("game-nav");
    const links = new Map();
    for (const section of document.querySelectorAll("section[data-game]")) {
        const game = section.dataset.game;
        section.id = game;
        const a = document.createElement("a");
        a.href = `#${game}`;
        a.dataset.game = game;
        a.textContent = section.querySelector(".card-title").textContent;
        nav.appendChild(a);
        links.set(section, a);
    }
    // The section in view: the last one whose top is above the bar's bottom.
    const mark = () => {
        const line = nav.getBoundingClientRect().bottom + 32;
        let current = null;
        for (const section of links.keys()) if (section.getBoundingClientRect().top <= line) current = section;
        for (const [section, a] of links) a.classList.toggle("active", section === current);
    };
    addEventListener("scroll", mark, { passive: true });
    addEventListener("resize", mark);
    mark();
    return mark;
}
const markGame = gameNav();
