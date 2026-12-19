// The statistics handler of the chords game: the common item statistics
// (shared/itemstats.js) per chord symbol (both clefs). An attempt ends when
// the chord is right, so its duration is the time to it.

import { register } from "../../shared/stats.js";
import { t } from "../../shared/i18n.js";
import { itemStats } from "../../shared/itemstats.js";

register("chords", {
    render(el, attempts, log) {
        itemStats(el, attempts, log, {
            settings: { types: t("Chord types"), source: t("Chords from"), key: t("Key"), minorForm: t("Minor scale"), inversions: t("Inversions"), show: t("Show"), hint: t("Keyboard hint") },
            rowOf(a) {
                const symbol = (a.item ?? "").split(":").slice(1).join(":");
                return symbol ? { key: symbol, label: symbol, order: symbol } : null;
            },
            value: (a) => a.duration,
            texts: {
                trendNote: t("Each grey dot is one chord. The solid line shows the mean time. The dashed line shows the share of clean attempts. The slider sets the number of attempts in the mean."),
                count: t("Chords"),
                clean: t("Chords without a mistake"),
                gridTitle: t("Progress of each chord"),
                gridNote: t("Each row is a chord. Each square is one attempt. The newest attempt is on the right. A darker green shows a faster answer. A red square shows an attempt with a wrong key."),
                curveTitle: t("Time to the correct chord"),
                curveNote: t("Each dot is one attempt of the selected chord. The line shows the mean of the last 5 attempts. A dashed line shows a lesson. The time is in seconds."),
            },
        });
    },
});
