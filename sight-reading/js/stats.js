// The statistics handler of sight reading: the common item statistics
// (shared/itemstats.js) per clef and key. An item: "<clef>|<key id>|<notes>".
// The value: ms per note of the line.

import { register } from "../../shared/stats.js";
import { itemStats } from "../../shared/itemstats.js";
import { KEYS, keyName } from "../../shared/keys.js";
import { effective } from "../../shared/settings.js";
import { t } from "../../shared/i18n.js";

register("sight-reading", {
    render(el, attempts, log) {
        const names = effective("sight-reading").names ?? "en";
        itemStats(el, attempts, log, {
            settings: { key: t("Key"), minorForm: t("Minor scale"), clef: t("Clef"), interval: t("Largest interval"), beats: t("Time signature"), measures: t("Measures per line"), shortest: t("Shortest note"), ranges: t("Range") },
            rowOf(a) {
                const [clef, id, notes] = (a.item ?? "").split("|");
                const key = KEYS.find((k) => k.id === id);
                if (!key || !notes) return null;
                const label = `${keyName(key, names)}, ${t(clef)}`;
                return { key: `${clef}|${id}`, label, order: `${clef === "treble" ? 0 : 1}${label}` };
            },
            value: (a) => a.duration / Math.max(1, a.item.split("|")[2].split(" ").length),
            texts: {
                trendNote: t("Each grey dot is one line. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
                count: t("Lines"),
                clean: t("Lines without a mistake"),
                best: t("Best time per note"),
                average: t("Average time per note"),
                gridTitle: t("Progress of each key"),
                gridNote: t("Each row is a key and a clef. Each square is one line. The newest line is on the right. A darker green shows a faster answer. A red square shows a line with a wrong key."),
                curveTitle: t("Time per note"),
                curveNote: t("Each dot is one line in the selected key and clef. The line shows the mean of the last 5 lines. A dashed line shows a lesson. The time is in seconds for each note."),
            },
        });
    },
});
