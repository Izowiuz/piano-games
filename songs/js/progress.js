// The progress of the song in play, from the practice log (shared/log.js).
//
// trouble: per measure, the part of the recent passes with these hands that
// went wrong in it. A pass counts for a measure when it played the measure
// to the end of its part (status done).
// cleanTempo: the highest tempo at which the part, with these hands, went
// right CLEAN_RUN passes in a row (tempo mode).
// cleanRun: the passes in a row that went right, at the latest tempo and
// mode of the part, up to now.

import * as log from "../../shared/log.js";

export const RECENT = 3;      // the passes per measure that count for its trouble
export const CLEAN_RUN = 3;   // the right passes in a row that make a tempo clean

export class SongProgress {
    // onChange(): the log has a new pass, or its history is loaded.
    constructor(onChange) {
        this.list = [];
        log.history("songs").then((l) => {
            this.list = l;
            onChange();
        });
        // history() adds a new pass to its list in a microtask.
        log.onAttempt((x) => {
            if (x.game === "songs") setTimeout(onChange, 0);
        });
    }

    // The done passes of the song with hash, oldest first.
    passes(hash) {
        return this.list
            .filter((x) => x.status === "done" && x.item?.startsWith(hash + ":"))
            .sort((a, b) => a.start - b.start);
    }

    // measure index -> 0..1, from the passes with these hands.
    trouble(song, hash, hands) {
        const index = new Map();
        song.measures.forEach((m, i) => { if (!index.has(String(m.number))) index.set(String(m.number), i); });
        const seen = song.measures.map(() => []);   // per measure: went wrong, newest last
        for (const p of this.passes(hash)) {
            if (!p.item.endsWith(":" + hands) || !p.plan) continue;
            let plan;
            try {
                plan = JSON.parse(p.plan);
            } catch {
                continue;
            }
            const at = (moment) => index.get(String(plan[moment]?.[0]));
            const wrong = new Set(p.misses.map(at));
            for (const mi of new Set(plan.map((m) => index.get(String(m[0]))))) {
                if (mi !== undefined) seen[mi].push(wrong.has(mi));
            }
        }
        return seen.map((list) => {
            const recent = list.slice(-RECENT);
            return recent.length ? recent.filter(Boolean).length / recent.length : 0;
        });
    }

    // The passes of exactly this item (song, part, hands), oldest first.
    ofItem(item) {
        return this.passes(item.split(":")[0]).filter((x) => x.item === item);
    }

    // The highest clean tempo of item, or null.
    cleanTempo(item) {
        let best = null;
        const run = new Map();   // bpm -> right passes in a row
        for (const p of this.ofItem(item)) {
            if (p.settings?.mode !== "tempo") continue;
            const bpm = p.settings.bpm;
            const n = p.ok ? (run.get(bpm) ?? 0) + 1 : 0;
            run.set(bpm, n);
            if (n >= CLEAN_RUN && (best === null || bpm > best)) best = bpm;
        }
        return best;
    }

    // The right passes in a row of item with this mode (and tempo), up to now.
    cleanRun(item, mode, bpm) {
        let n = 0;
        for (const p of this.ofItem(item).reverse()) {
            if (p.settings?.mode !== mode || (mode === "tempo" && p.settings.bpm !== bpm)) continue;
            if (!p.ok) break;
            n++;
        }
        return n;
    }
}
