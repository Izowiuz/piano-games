// The statistics handler of Songs: the common item statistics
// (shared/itemstats.js) per part (song, measures, hands). An item:
// "<hash>:<first>-<last>:<hands>". The value: ms per quarter (the duration
// over the quarters from the first to the last moment of the plan), so wait
// and tempo passes compare.

import { register } from "../../shared/stats.js";
import { itemStats } from "../../shared/itemstats.js";
import { t } from "../../shared/i18n.js";

const HANDS = { rh: () => t("right"), lh: () => t("left"), both: () => t("both", "hands") };

register("songs", {
    render(el, attempts, log) {
        const names = new Map(log.songs.map((s) => [s.hash, s.name]));
        itemStats(el, attempts, log, {
            settings: { mode: t("Mode"), bpm: t("Tempo"), fingering: t("Fingering") },
            rowOf(a) {
                const m = /^(\w+):(\d+)-(\d+):(\w+)$/.exec(a.item ?? "");
                if (!m) return null;
                const label = `${names.get(m[1]) ?? m[1].slice(0, 6)} ${m[2]}–${m[3]}, ${HANDS[m[4]]?.() ?? m[4]}`;
                return { key: a.item, label, order: label };
            },
            value(a) {
                const plan = a.plan;
                if (!Array.isArray(plan) || plan.length < 2) return null;
                const span = plan[plan.length - 1][1] - plan[0][1];
                return span > 0 ? a.duration / span : null;
            },
            texts: {
                trendNote: t("Each grey dot is one pass. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
                count: t("Passes"),
                clean: t("Passes without a mistake"),
                best: t("Best time per beat"),
                average: t("Average time per beat"),
                gridTitle: t("Progress of each part"),
                gridNote: t("Each row is a part of a song and the hands. Each square is one pass. The newest pass is on the right. A darker green shows a faster answer. A red square shows a pass with a wrong key."),
                curveTitle: t("Time per beat"),
                curveNote: t("Each dot is one pass of the selected part. The line shows the mean of the last 5 passes. A dashed line shows a lesson. The time is in seconds for each quarter note."),
            },
        });
    },
});
