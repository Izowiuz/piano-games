// The statistics handler of the note trainer: the common item statistics
// (shared/itemstats.js) per note, and a keyboard colored by the recent
// attempts of each key. An item: "<clef>:<pitch>", e.g. "treble:C#4". An
// attempt ends at the hit, so its duration is the time to the right key.

import { register } from "../../shared/stats.js";
import { itemStats, median } from "../../shared/itemstats.js";
import { statBlock } from "../../shared/statviz.js";
import { t } from "../../shared/i18n.js";
import { spelledName } from "../../shared/spelling.js";
import { effective } from "../../shared/settings.js";
import { Keyboard } from "../../shared/keyboard.js";

const RECENT = 5;
const STEPS = [0, 2, 4, 5, 7, 9, 11];
const ACC = { bb: -2, b: -1, "": 0, "#": 1, x: 2 };

export function parsePitch(text) {
    const m = /^([A-G])(bb|b|#|x|)(-?\d+)$/.exec(text ?? "");
    if (!m) return null;
    const sp = { letter: "CDEFGAB".indexOf(m[1]), acc: ACC[m[2]], octave: Number(m[3]) };
    return { sp, midi: 12 * (sp.octave + 1) + STEPS[sp.letter] + sp.acc };
}

register("note-trainer", {
    render(el, attempts, log) {
        const names = effective("note-trainer").names ?? "en";
        const res = itemStats(el, attempts, log, {
            settings: { pool: t("Notes"), key: t("Key"), minorForm: t("Minor scale"), clef: t("Clef"), ranges: t("Range") },
            rowOf(a) {
                const [clef, pitch] = (a.item ?? "").split(":");
                const p = parsePitch(pitch);
                if (!p) return null;
                // Treble first, high notes on top.
                return { key: a.item, label: spelledName(p.sp, names), order: `${clef === "treble" ? 0 : 1}${String(200 - p.midi).padStart(3, "0")}`, midi: p.midi };
            },
            value: (a) => a.duration,
            texts: {
                trendNote: t("Each grey dot is one note. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
                count: t("Notes"),
                clean: t("Notes without a mistake"),
                gridTitle: t("Progress of each note"),
                gridNote: t("Each row is a note. Each square is one attempt. The newest attempt is on the right. A darker green shows a faster answer. A red square shows an attempt with a wrong key."),
                curveTitle: t("Time to the correct key"),
                curveNote: t("Each dot is one attempt of the selected note. The line shows the mean of the last 5 attempts. A dashed line shows a lesson. The time is in seconds."),
            },
        });
        if (!res) return;

        // The keyboard of 88 keys: each key colored by its last attempts (both clefs).
        const keys = new Map();
        for (const r of res.rows) {
            if (!keys.has(r.midi)) keys.set(r.midi, []);
            keys.get(r.midi).push(...r.list);
        }
        const block = statBlock(el, t("Last attempts of each key"), t("The color of a key shows its last 5 attempts."));
        const kb = new Keyboard(block.body);
        // The whole piano: A0 to C8 (88 keys).
        kb.setRange(21, 108, true);
        for (const [midi, list] of keys) {
            const recent = [...list].sort((a, b) => a.start - b.start).slice(-RECENT);
            kb.setFill(midi, res.scale.color(median(recent), recent.every((p) => p.ok)));
        }
    },
});
