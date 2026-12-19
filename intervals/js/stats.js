// The statistics handler of the intervals game: the common item statistics
// (shared/itemstats.js) per interval and direction. An attempt ends at the
// hit, so its duration is the time to the right key.

import { register } from "../../shared/stats.js";
import { t } from "../../shared/i18n.js";
import { itemStats } from "../../shared/itemstats.js";
import { intervalRow } from "../../shared/intervalrows.js";

register("intervals", {
    render(el, attempts, log) {
        itemStats(el, attempts, log, { settings: { mode: t("Mode"), largest: t("Largest interval"), direction: t("Direction"), clef: t("Clef"), hint: t("Keyboard hint") }, rowOf: intervalRow, value: (a) => a.duration, texts: {
                trendNote: t("Each grey dot is one interval. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
                count: t("Intervals"),
                clean: t("Intervals without a mistake"),
                gridTitle: t("Progress of each interval"),
                gridNote: t("Each row is an interval. Each square is one attempt. The newest attempt is on the right. A darker green shows a faster answer. A red square shows an attempt with a wrong key."),
                curveTitle: t("Time to the correct key"),
                curveNote: t("Each dot is one attempt of the selected interval. The line shows the mean of the last 5 attempts. A dashed line shows a lesson. The time is in seconds."),
            } });
    },
});
