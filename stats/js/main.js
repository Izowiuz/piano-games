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
}, $("overview")));
