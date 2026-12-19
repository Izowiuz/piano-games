// The statistics handler of the scales game: the common item statistics
// (shared/itemstats.js) per scale. The value: ms per right key (the
// duration over the hits), so one and two octaves compare.

import { register } from "../../shared/stats.js";
import { itemStats } from "../../shared/itemstats.js";
import { KEYS, keyName } from "../../shared/keys.js";
import { effective } from "../../shared/settings.js";
import { t } from "../../shared/i18n.js";

const hits = (a) => a.keys.filter((k) => k.judge === "hit").length;

register("scales", {
    render(el, attempts, log) {
        const names = effective("scales").names ?? "en";
        itemStats(el, attempts, log, {
            settings: { hands: t("Hands"), motion: t("Motion"), octaves: t("Octaves"), fingering: t("Fingering") },
            rowOf(a) {
                const [id, form] = (a.item ?? "").split("-");
                const key = KEYS.find((k) => k.id === id);
                if (!key) return null;
                const label = keyName(key, names) + (form ? ` (${t(form)})` : "");
                return { key: a.item, label, order: `${key.mode === "major" ? 0 : 1}${label}` };
            },
            value: (a) => a.duration / Math.max(1, hits(a)),
            texts: {
                trendNote: t("Each grey dot is one scale. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
                count: t("Scales"),
                clean: t("Scales without a mistake"),
                best: t("Best time per note"),
                average: t("Average time per note"),
                gridTitle: t("Progress of each scale"),
                gridNote: t("Each row is a scale. Each square is one attempt. The newest attempt is on the right. A darker green shows a faster answer. A red square shows an attempt with a wrong key."),
                curveTitle: t("Time per note"),
                curveNote: t("Each dot is one attempt of the selected scale. The line shows the mean of the last 5 attempts. A dashed line shows a lesson. The time is in seconds for each note."),
            },
        });
    },
});
