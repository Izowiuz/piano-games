// The statistics handler of ear training: the common item statistics
// (shared/itemstats.js) per interval and direction, and a confusion matrix
// of the asked interval against each answer. An attempt ends at the right
// answer, so its duration is the time to it.

import { register } from "../../shared/stats.js";
import { t } from "../../shared/i18n.js";
import { itemStats } from "../../shared/itemstats.js";
import { intervalRow, CODES } from "../../shared/intervalrows.js";
import { confusionMatrix, statBlock } from "../../shared/statviz.js";

register("ear-training", {
    render(el, attempts, log) {
        if (!itemStats(el, attempts, log, { settings: { largest: t("Largest interval"), direction: t("Direction"), clef: t("Clef") }, rowOf: intervalRow, value: (a) => a.duration, texts: {
                trendNote: t("Each grey dot is one interval. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
                count: t("Intervals"),
                clean: t("Intervals without a mistake"),
                gridTitle: t("Progress of each interval"),
                gridNote: t("Each row is an interval. Each square is one attempt. The newest attempt is on the right. A darker green shows a faster answer. A red square shows an attempt with a wrong answer."),
                curveTitle: t("Time to the correct answer"),
                curveNote: t("Each dot is one attempt of the selected interval. The line shows the mean of the last 5 attempts. A dashed line shows a lesson. The time is in seconds."),
            } })) return;
        const counts = new Map();
        const seen = new Set();
        for (const a of attempts) {
            const r = intervalRow(a);
            if (!r) continue;
            for (const k of a.keys) {
                if (!k.answer || !CODES[k.midi]) continue;
                const key = `${r.code}|${CODES[k.midi]}`;
                counts.set(key, (counts.get(key) ?? 0) + 1);
                seen.add(r.code).add(CODES[k.midi]);
            }
        }
        const labels = CODES.filter((c) => seen.has(c));
        if (labels.length) confusionMatrix(statBlock(el, t("Answers for each interval"), t("Each row is the interval that sounds. Each column is an answer. A number shows how many times you chose that answer.")).body, labels, counts);
    },
});
