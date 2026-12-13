// Picks notes, weighted toward weak ones, and keeps the statistics.

const NEW_NOTE_WEIGHT = 3;
const WEAK_POOL_SIZE = 8;

// How weak a practised note is: 1 for a sure note, more for misses and slow answers.
// s: {n, miss, t}. The statistics page uses it too.
export function noteWeight(s) {
    return 1 + 2 * s.miss + s.t / 1500;
}

export class Trainer {
    // saved: { notes: {key: {n, miss, t}}, hits, misses, timeSum } or undefined.
    constructor(saved) {
        this.notes = saved?.notes ?? {};
        this.hits = saved?.hits ?? 0;
        this.misses = saved?.misses ?? 0;
        this.timeSum = saved?.timeSum ?? 0;
        this.pool = [];
        this.current = null;
        this.lastKey = null;
        this.shownAt = 0;
        this.wrongThisNote = 0;
    }

    static key(entry) {
        return `${entry.clef}:${entry.midi}`;
    }

    toJSON() {
        return { notes: this.notes, hits: this.hits, misses: this.misses, timeSum: this.timeSum };
    }

    reset() {
        this.notes = {};
        this.hits = this.misses = this.timeSum = 0;
    }

    // The weakest practised entries, or all entries while fewer than two are practised.
    weakest(entries) {
        const practised = entries.filter((e) => this.notes[Trainer.key(e)]?.n > 0);
        if (practised.length < 2) return entries;
        return practised
            .sort((a, b) => noteWeight(this.notes[Trainer.key(b)]) - noteWeight(this.notes[Trainer.key(a)]))
            .slice(0, WEAK_POOL_SIZE);
    }

    // entries: [{clef, midi}]
    setPool(entries) {
        this.pool = entries;
        this.current = null;
        this.lastKey = null;
    }

    weight(entry) {
        const s = this.notes[Trainer.key(entry)];
        if (!s || s.n === 0) return NEW_NOTE_WEIGHT;
        return noteWeight(s);
    }

    next() {
        let candidates = this.pool;
        if (candidates.length > 1) candidates = candidates.filter((e) => Trainer.key(e) !== this.lastKey);
        const weights = candidates.map((e) => this.weight(e));
        let r = Math.random() * weights.reduce((a, b) => a + b, 0);
        let pick = candidates[candidates.length - 1];
        for (let i = 0; i < candidates.length; i++) {
            r -= weights[i];
            if (r <= 0) { pick = candidates[i]; break; }
        }
        this.current = pick;
        this.lastKey = Trainer.key(pick);
        this.shownAt = performance.now();
        this.wrongThisNote = 0;
        return pick;
    }

    // Returns "hit" or "miss".
    press(midi) {
        if (midi !== this.current.midi) {
            this.misses++;
            this.wrongThisNote++;
            return "miss";
        }
        const time = performance.now() - this.shownAt;
        this.hits++;
        this.timeSum += time;
        const key = Trainer.key(this.current);
        const s = this.notes[key] ?? { n: 0, miss: 0, t: 0 };
        s.t = s.n === 0 ? time : 0.7 * s.t + 0.3 * time;
        s.miss = 0.6 * s.miss + (this.wrongThisNote > 0 ? 1 : 0);
        s.n++;
        this.notes[key] = s;
        return "hit";
    }

    averageTime() {
        return this.hits ? this.timeSum / this.hits : null;
    }
}
