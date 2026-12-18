// Draws a song (musicxml.js) one system at a time: a line of measures on two
// staves. Each staff is its own Staff (shared/staff.js), so both staves can use
// any clef. A clef change starts a new system.

import { Staff, S, CLEFS } from "../../shared/staff.js";
import { spelledStep } from "../../shared/spelling.js";

const NS = "http://www.w3.org/2000/svg";
const LINE_WIDTH = 72;      // staff spaces per system
const EXTRA = 5;            // staff spaces below the staff, for fingering
const EXTRA_TOP = 6.5;      // staff spaces above the staff, for fingering and voltas
const TIME_SIG = 3.2;       // room for a time signature
const HEAD_GAP = 1.6;       // from the header to the first note
const MEASURE_LEFT = 1.6;   // from a bar line to the first note
const MEASURE_RIGHT = 0.8;  // from the last note's room to the bar line
const ACC_ROOM = 1.4;       // more room before a column with an accidental
const STEM = 3.5;           // stem length
const REPEAT_ROOM = 1.4;    // more room next to a repeat sign
const VOLTA_Y = 9.4;        // staff spaces above the top line: a volta bracket
const VOLTA_HOOK = 1.4;

const REST = { w: "\uE4E3", h: "\uE4E4", q: "\uE4E5", e: "\uE4E6" };
const FLAG = { up: "\uE240", down: "\uE241" };
const DOT = "\uE1E7";
const FINGER0 = 0xED10;
const REPEAT_LEFT = "\uE040";
const REPEAT_RIGHT = "\uE041";

function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
}

function glyphAt(ch, x, y, parent, extra = {}) {
    const t = el("text", { x, y, class: "glyph", ...extra }, parent);
    t.textContent = ch;
    return t;
}

const same = (a, b) => Math.abs(a - b) < 1e-6;

// The room a column needs before the next one, by the time gap (quarters).
const colWidth = (gap) => 2.2 + 2.0 * Math.sqrt(Math.max(gap, 0.25));

export class ScoreView {
    // svgs: two <svg> elements, the upper and the lower staff.
    constructor(svgs) {
        this.staves = svgs.map((svg) => new Staff(svg));
        this.song = null;
        this.systems = [];
        this.current = -1;
    }

    setSong(song) {
        this.song = song;
        this.current = -1;
        for (const m of song.measures) m.cols = [];
        for (const n of song.notes) {
            const cols = song.measures[n.measure].cols;
            let c = cols.find((c) => same(c.t, n.start));
            if (!c) cols.push(c = { t: n.start, acc: false });
            if (n.accidental !== null) c.acc = true;
        }
        for (const m of song.measures) {
            m.cols.sort((a, b) => a.t - b.t);
            m.cols.forEach((c, i) => {
                const next = i + 1 < m.cols.length ? m.cols[i + 1].t : m.start + m.length;
                c.w = colWidth(next - c.t);
            });
            m.left = MEASURE_LEFT + (m.repeatStart ? REPEAT_ROOM : 0);
            m.width = m.left + MEASURE_RIGHT + (m.repeatEnd ? REPEAT_ROOM : 0)
                + m.cols.reduce((s, c) => s + c.w + (c.acc ? ACC_ROOM : 0), 0);
        }
        this.systems = this.breakLines();
    }

    // Systems: [{from, to}] measure indexes, to included.
    breakLines() {
        const ms = this.song.measures;
        const out = [];
        let from = 0;
        while (from < ms.length) {
            const head = this.headerWidth(from);
            let used = ms[from].width;
            let to = from;
            while (to + 1 < ms.length
                && ms[to + 1].clefs.join() === ms[from].clefs.join()
                && ms[to + 1].fifths === ms[from].fifths
                && head + used + ms[to + 1].width <= LINE_WIDTH - 1) {
                to++;
                used += ms[to].width;
            }
            out.push({ from, to });
            from = to + 1;
        }
        return out;
    }

    headerWidth(index) {
        const m = this.song.measures[index];
        const prev = this.song.measures[index - 1];
        const time = !prev || prev.beats !== m.beats || prev.beatType !== m.beatType;
        return Staff.keySignatureEnd({ fifths: m.fifths }) + (time ? TIME_SIG : 0) + HEAD_GAP;
    }

    systemOf(measureIndex) {
        return Math.max(0, this.systems.findIndex((s) => measureIndex >= s.from && measureIndex <= s.to));
    }

    // Draws the staves of system i and places its columns. No notes.
    showSystem(i) {
        if (i === this.current) return;
        this.current = i;
        const { from, to } = this.systems[i];
        const ms = this.song.measures;
        const first = ms[from];
        const prev = ms[from - 1];
        const showTime = !prev || prev.beats !== first.beats || prev.beatType !== first.beatType;
        const final = to === ms.length - 1;
        let x0 = 0;
        this.staves.forEach((staff, s) => {
            const keyEnd = staff.layout([first.clefs[s]], LINE_WIDTH, { final, key: { fifths: first.fifths } });
            if (showTime) staff.timeSignature(first.beats, first.beatType, keyEnd + 0.6);
            x0 = keyEnd + (showTime ? TIME_SIG : 0) + HEAD_GAP - MEASURE_LEFT;
            const vb = staff.svg.getAttribute("viewBox").split(" ").map(Number);
            staff.svg.setAttribute("viewBox", `0 ${-EXTRA_TOP * S} ${vb[2]} ${vb[3] + (EXTRA_TOP + EXTRA) * S}`);
        });
        // Justify: stretch the measures to the end of the line.
        let natural = 0;
        for (let k = from; k <= to; k++) natural += ms[k].width;
        const scale = (LINE_WIDTH - 1 - x0) / natural;
        this.cols = [];   // [{t, x}] in time order
        this.bounds = [];   // [{index, x0, x1}] per measure
        let x = x0;
        for (let k = from; k <= to; k++) {
            const m = ms[k];
            let cx = x + m.left * scale;
            for (const c of m.cols) {
                if (c.acc) cx += ACC_ROOM * scale;
                this.cols.push({ t: c.t, x: cx });
                cx += c.w * scale;
            }
            const start = k === from ? x0 + MEASURE_LEFT - HEAD_GAP + 0.4 : x;
            x += m.width * scale;
            this.bounds.push({ index: k, x0: start, x1: k === to ? LINE_WIDTH - 1 : x });
            if (k < to) for (const staff of this.staves) staff.barline(x);
        }
        this.repeats(ms);
        this.voltas(ms);
        this.x0 = x0;
        this.x1 = LINE_WIDTH - 1;
        this.tStart = first.start;
        this.tEnd = ms[to].start + ms[to].length;
    }

    // Repeat signs on both staves: dots on the side of the repeated measures.
    repeats(ms) {
        for (const b of this.bounds) {
            const m = ms[b.index];
            this.staves.forEach((staff, s) => {
                const clef = m.clefs[s];
                const y = staff.y(clef, CLEFS[clef].bottomStep);
                if (m.repeatStart) glyphAt(REPEAT_LEFT, b.x0 * S, y, staff.staticLayer, { "text-anchor": "start" });
                if (m.repeatEnd) glyphAt(REPEAT_RIGHT, b.x1 * S, y, staff.staticLayer, { "text-anchor": "end" });
            });
        }
    }

    // Volta brackets above the upper staff, with their numbers.
    voltas(ms) {
        const staff = this.staves[0];
        const y = staff.top[ms[this.bounds[0].index].clefs[0]] - VOLTA_Y * S;
        for (const b of this.bounds) {
            const m = ms[b.index];
            if (!m.ending) continue;
            const prev = ms[b.index - 1];
            const first = m.endingStart || !prev?.ending || b === this.bounds[0];
            const x0 = b.x0 * S + (first ? 0.3 * S : 0);
            const x1 = b.x1 * S - (m.endingStop ? 0.3 * S : 0);
            el("line", { x1: x0, x2: x1, y1: y, y2: y, class: "volta" }, staff.staticLayer);
            if (m.endingStart) {
                el("line", { x1: x0, x2: x0, y1: y, y2: y + VOLTA_HOOK * S, class: "volta" }, staff.staticLayer);
                const t = el("text", { x: x0 + 0.4 * S, y: y - 0.4 * S, class: "volta-number" }, staff.staticLayer);
                t.textContent = m.ending.join(", ") + ".";
            }
            if (m.endingStop) el("line", { x1: x1, x2: x1, y1: y, y2: y + VOLTA_HOOK * S, class: "volta" }, staff.staticLayer);
        }
    }

    xAt(t) {
        const c = this.cols.find((c) => same(c.t, t));
        return c ? c.x : null;
    }

    // Draws the notes of the shown system.
    // clsOf(note): the color class. cursor: a time, or null.
    // fingering: draw finger numbers.
    draw(clsOf, cursor, fingering) {
        const sys = this.systems[this.current];
        const notes = this.song.notes.filter((n) => n.measure >= sys.from && n.measure <= sys.to);
        this.staves.forEach((staff, s) => {
            staff.clear();
            const clef = this.song.measures[sys.from].clefs[s];
            const mine = notes.filter((n) => n.staff === s + 1);
            if (cursor !== null) {
                const x = this.xAt(cursor);
                const at = mine.filter((n) => !n.rest && same(n.start, cursor));
                if (x !== null) staff.cursor(x, at.map((n) => ({ clef, midi: n.midi, sp: n.sp })));
            }
            this.drawStaff(staff, clef, mine, clsOf, fingering);
        });
    }

    drawStaff(staff, clef, notes, clsOf, fingering) {
        // Voices per measure: two or more voices put stems up (first) and down.
        const voicesIn = new Map();
        for (const n of notes) {
            if (!voicesIn.has(n.measure)) voicesIn.set(n.measure, []);
            const vs = voicesIn.get(n.measure);
            if (!n.rest && !vs.includes(n.voice)) vs.push(n.voice);
        }
        for (const vs of voicesIn.values()) vs.sort();
        const forced = (n) => {
            const vs = voicesIn.get(n.measure) ?? [];
            if (vs.length < 2) return null;
            return vs.indexOf(n.voice) === 0 ? "up" : "down";
        };

        // Chord groups: notes of one voice at one time.
        const groups = [];
        // Equal rests of two voices at one time: one rest, centred.
        const restDone = [];
        for (const n of notes) {
            if (n.rest) {
                const twin = notes.find((o) => o !== n && o.rest && o.voice !== n.voice && same(o.start, n.start) && same(o.dur, n.dur));
                if (twin && restDone.includes(twin)) continue;
                restDone.push(n);
                this.rest(staff, clef, n, twin ? null : forced(n), clsOf(n));
                continue;
            }
            let g = groups.find((g) => g.voice === n.voice && same(g.start, n.start));
            if (!g) groups.push(g = { voice: n.voice, start: n.start, notes: [], measure: n.measure });
            g.notes.push(n);
        }
        for (const g of groups) {
            g.notes.sort((a, b) => spelledStep(a.sp) - spelledStep(b.sp));
            g.x = this.xAt(g.start);
            const lead = g.notes[0];
            g.value = lead.value;
            g.dots = lead.dots;
            g.beam = g.notes.find((n) => n.beam)?.beam ?? null;
            g.cls = clsOf(lead);
            const low = spelledStep(g.notes[0].sp);
            const high = spelledStep(g.notes[g.notes.length - 1].sp);
            const middle = CLEFS[clef].bottomStep + 4;
            g.forced = forced(lead) !== null;
            g.dir = forced(lead) ?? lead.stem
                ?? (Math.abs(high - middle) > Math.abs(low - middle) ? (high >= middle ? "down" : "up") : (low >= middle ? "down" : "up"));
        }

        // Beamed runs per voice.
        const beamed = new Set();
        const byVoice = new Map();
        for (const g of [...groups].sort((a, b) => a.start - b.start)) {
            if (!byVoice.has(g.voice)) byVoice.set(g.voice, []);
            byVoice.get(g.voice).push(g);
        }
        for (const list of byVoice.values()) {
            let run = [];
            for (const g of list) {
                if (g.value === "e" && (g.beam === "begin" || (run.length && g.beam === "continue"))) run.push(g);
                else if (g.value === "e" && g.beam === "end" && run.length) {
                    run.push(g);
                    this.beam(staff, clef, run);
                    run.forEach((r) => beamed.add(r));
                    run = [];
                } else run = [];
            }
        }
        for (const g of groups) {
            if (!beamed.has(g)) this.chord(staff, clef, g);
            if (fingering) this.fingers(staff, clef, g);
        }
        this.ties(staff, clef, notes, groups);
    }

    head(staff, clef, n, x, cls, value, dots) {
        staff.noteAt(clef, n.midi, cls, x, { value, dot: dots > 0, stem: "none", sp: n.sp, accidental: n.accidental });
    }

    // A chord group without a beam: heads, one stem, a flag.
    chord(staff, clef, g) {
        for (const n of g.notes) this.head(staff, clef, n, g.x, g.cls, g.value, g.dots);
        if (g.value === "w") return;
        const lowY = staff.y(clef, spelledStep(g.notes[0].sp));
        const highY = staff.y(clef, spelledStep(g.notes[g.notes.length - 1].sp));
        const up = g.dir === "up";
        const sx = staff.stemX(g.x * S, g.dir);
        const from = up ? lowY : highY;
        const end = up
            ? Math.min(highY - STEM * S, staff.y(clef, CLEFS[clef].bottomStep + 4))
            : Math.max(lowY + STEM * S, staff.y(clef, CLEFS[clef].bottomStep + 4));
        const wrap = el("g", { class: g.cls }, staff.noteLayer);
        el("line", { x1: sx, x2: sx, y1: from, y2: end, class: "stem" }, wrap);
        if (g.value === "e") glyphAt(FLAG[g.dir], sx - 0.06 * S, end, wrap);
        g.stemEnd = end;
    }

    // A beamed run: the head farthest from the beam carries the stem, the
    // other heads of a chord sit on it.
    beam(staff, clef, run) {
        const dir = run[0].dir;
        const carry = run.map((g) => (dir === "up" ? g.notes[0] : g.notes[g.notes.length - 1]));
        staff.beamGroup(clef, run.map((g, i) => ({
            midi: carry[i].midi, sp: carry[i].sp, accidental: carry[i].accidental, x: g.x, cls: g.cls, dot: g.dots > 0,
        })), run[0].cls, dir);
        run.forEach((g, i) => {
            for (const n of g.notes) if (n !== carry[i]) this.head(staff, clef, n, g.x, g.cls, "q", 0);
            g.stemEnd = null;
        });
    }

    rest(staff, clef, n, dir, cls) {
        const x = this.xAt(n.start);
        if (x === null) return;
        const bottom = CLEFS[clef].bottomStep;
        const shift = dir === "up" ? 2 : dir === "down" ? -2 : 0;
        const step = (n.value === "w" ? bottom + 6 : bottom + 4) + shift;
        const wrap = el("g", { class: cls }, staff.noteLayer);
        glyphAt(REST[n.value] ?? REST.e, x * S, staff.y(clef, step), wrap, { "text-anchor": "middle" });
        if (n.dots) glyphAt(DOT, x * S + 1.1 * S, staff.y(clef, bottom + 5 + shift), wrap);
    }

    // Finger numbers: above an up-stem group, below a down-stem group.
    // The top note's number is the top one in both stacks.
    fingers(staff, clef, g) {
        const list = g.notes.filter((n) => n.fingers.length);
        if (!list.length) return;
        const up = g.dir === "up" || g.value === "w";
        const highY = staff.y(clef, spelledStep(g.notes[g.notes.length - 1].sp));
        const lowY = staff.y(clef, spelledStep(g.notes[0].sp));
        const reach = g.value === "w" ? 1.6 * S : (STEM + 1.6) * S;
        const top = staff.top[clef];
        const wrap = el("g", { class: g.cls }, staff.noteLayer);
        const digits = list.map((n) => n.fingers[0]);
        if (up) {
            let y = Math.min(highY - reach, top - 1.3 * S);
            for (const d of digits) {
                glyphAt(String.fromCodePoint(FINGER0 + d), g.x * S, y, wrap, { "text-anchor": "middle", class: "glyph fingering" });
                y -= 1.5 * S;
            }
        } else {
            let y = Math.max(lowY + reach + 0.8 * S, top + 4 * S + 2.3 * S);
            for (const d of [...digits].reverse()) {
                glyphAt(String.fromCodePoint(FINGER0 + d), g.x * S, y, wrap, { "text-anchor": "middle", class: "glyph fingering" });
                y += 1.5 * S;
            }
        }
    }

    // Ties: an arc from a note to the next note of its pitch. With two voices
    // on the staff it bends to the voice's side (up voice above), else away
    // from the stem. An arc that crosses the system edge runs to the edge.
    ties(staff, clef, notes, groups) {
        const groupOf = (n) => groups.find((g) => g.notes.includes(n));
        const all = this.song.notes;
        const below = (g) => (g.forced ? g.dir === "down" : g.dir === "up");
        const draw = (x1, x2, step, g) => {
            const down = below(g);
            const y = staff.y(clef, step) + (down ? 0.9 * S : -0.9 * S);
            const bulge = (down ? 1 : -1) * Math.min(1.6, 0.5 + (x2 - x1) * 0.08) * S;
            el("path", {
                d: `M ${x1 * S} ${y} Q ${((x1 + x2) / 2) * S} ${y + 2 * bulge} ${x2 * S} ${y}`,
                class: "tie " + g.cls,
            }, staff.noteLayer);
        };
        for (const n of notes) {
            if (n.rest) continue;
            const g = groupOf(n);
            const step = spelledStep(n.sp);
            if (n.tieStart) {
                const to = all.find((m) => m.tieStop && m.midi === n.midi && m.staff === n.staff && same(m.start, n.start + n.dur));
                const x2 = to && this.xAt(to.start) !== null && to.start < this.tEnd ? this.xAt(to.start) - 0.9 : this.x1;
                draw(g.x + 0.9, x2, step, g);
            }
            if (n.tieStop && same(n.start, this.tStart)) draw(this.x0 + 0.6, g.x - 0.9, step, g);
        }
    }
}
