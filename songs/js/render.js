// Draws a song (musicxml.js) in one of two views:
//
// line:  one long line of measures on two staves that scrolls to the left
//        under the cursor, as the continuous view of a score editor. The
//        clef, the key and the time signature stay at the left edge.
// pages: the song broken into systems (both staves) one under the other,
//        that scroll up, as the page view of a score editor.
//
// The layout of the whole song is numbers only: the x of every measure and
// note column, in staff spaces, and in pages the system of every measure.
// Only the measures (line) or systems (pages) near the screen are SVG, so a
// long song costs no more than a short one.
//
// The cursor glides to the next note, or follows the song time (cursorAt);
// the view keeps it in its place. Mouse: the wheel scrolls; a click on a
// measure calls on.seek(measure index); a drag over measures calls
// on.select(first, last). A mouse over a score element calls
// on.hover(target, clientX, clientY), with target as theory.js takes it or
// null. The drawing records a box for each element that has a target.

import { Staff, S, CLEFS } from "../../shared/staff.js";
import { spelledStep } from "../../shared/spelling.js";
import { Minimap } from "./minimap.js";

const NS = "http://www.w3.org/2000/svg";
const STAFF_TOP = 5 * S;    // the top line in a Staff's own coordinates
const STAFF_HEIGHT = 2 * STAFF_TOP + 4 * S;
const EXTRA = 5;            // staff spaces below the staff, for fingering
const EXTRA_TOP = 6.5;      // staff spaces above the staff, for fingering and voltas
const KEY_X = 4.6;          // the first accidental of a key signature after the clef
const TIME_SIG = 3.2;       // room for a time signature
const CLEF_ROOM = 3.4;      // room for a clef change
const HEAD_GAP = 1.2;       // from the header to the first measure
const MEASURE_LEFT = 1.6;   // from a bar line to the first note
const MEASURE_RIGHT = 0.8;  // from the last note's room to the bar line
const ACC_ROOM = 1.4;       // more room before a column with an accidental
const STEM = 3.5;           // stem length
const REPEAT_ROOM = 1.4;    // more room next to a repeat sign
const VOLTA_Y = 9.4;        // staff spaces above the top line: a volta bracket
const VOLTA_HOOK = 1.4;
const FADE = 1.5;           // staff spaces: the notes fade in and out at the edges (line)

// line
const SPREAD = 1.1;         // the measures get this much more than their least room
const CURSOR_AT = 0.3;      // the cursor's place, a part of the width right of the header

// pages: a system is the upper staff, a gap, the lower staff. Its height
// comes from what it holds: notes on ledger lines, finger numbers, voltas.
const PAGE_PX = 9;
const ROOM_MIN = 4.5;       // staff spaces above and below a staff at least
const ROOM_STEM = 4;        // a stem and room, beyond the farthest note
const ROOM_FINGER = 2.5;    // the first finger number, beyond the stem
const FINGER_STEP = 1.5;    // each more finger number in a stack
const GAP_MIN = 8;          // between the two staves at least
const SYS_PAD = 0.5;        // above and below a system
const LAST_STRETCH = 1.4;   // the last system stretches no more than this
const SYSTEM_AT = 0.2;      // the cursor's system top, a part of the height

const EASE_MS = 90;         // time constant of the glides
const JUMP = 1.5;           // screens: a longer glide is a jump
const KEEP = 0.75;          // screens: parts this far off the screen keep their SVG
const DRAG_PX = 5;          // a pointer move this long is a drag, not a click
const EDGE = 0.06;          // part of the screen: a drag here scrolls
const EDGE_SPEED = 40;      // staff spaces per second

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

const timeWidth = (m) => 1.9 * Math.max(String(m.beats).length, String(m.beatType).length);
const keyWidth = (fifths) => Staff.keySignatureEnd({ fifths }) - KEY_X;
const timeChanged = (a, b) => !a || a.beats !== b.beats || a.beatType !== b.beatType;

// A Staff that draws one staff into any group, with any clef at the same lines.
function makeStaff(svg) {
    const staff = new Staff(svg);
    staff.clefs = ["treble"];
    staff.top = Object.fromEntries(Object.keys(CLEFS).map((c) => [c, STAFF_TOP]));
    return staff;
}

// Staff draws into its layers: point them at g while fn runs.
function into(staff, g, fn) {
    staff.staticLayer = staff.markLayer = staff.noteLayer = g;
    fn();
}

const staffScale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--staff-scale")) || 1;
// The staff space in px at 100 %, the same as in the other games (common.css --staff-px).
const staffSpacePx = () => 10 * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--staff-px")) || 1.5);

export class ScoreView {
    // lineSvgs: two <svg> elements, the upper and the lower staff of the line
    // view. pageSvg: the <svg> of the pages view. on: {seek, select}.
    // minimap: a <canvas> for the picture of the whole song, or null.
    constructor(lineSvgs, pageSvg, on, minimap = null) {
        this.on = on;
        this.song = null;
        this.mode = "line";
        this.width = 0;          // staff spaces on the screen
        this.height = 0;         // pages: staff spaces on the screen
        this.cam = 0;            // line: the x at the left edge; pages: the y at the top
        this.cursorX = 0;
        this.cursorTarget = 0;
        this.cursorSys = 0;      // pages: the system of the cursor
        this.timed = false;      // the cursor follows the song time: pages scroll in steps of time
        this.follow = true;      // the camera keeps the cursor in its place
        this.manualCam = 0;      // the camera target while the user scrolls
        this.state = null;
        this.rendered = new Map();   // line: measure -> [g, g]; pages: system -> g
        this.drag = null;
        this.frame = 0;
        this.last = 0;
        this.headerKey = "";
        this.boxes = new Map();      // the unit keys of rendered -> hover boxes
        this.boxList = [];           // where box() records, while a unit draws
        this.boxDy = 0;              // pages: the y of the staff being drawn
        this.boxS = null;            // line: the staff being drawn
        this.hovered = null;

        this.line = lineSvgs.map((svg, s) => {
            svg.replaceChildren();
            const staff = makeStaff(svg);
            svg.replaceChildren();
            const scroll = el("g", {}, svg);
            const part = {
                svg, staff, scroll,
                sel: el("g", {}, scroll),
                content: el("g", {}, scroll),
                cursor: el("line", { class: "cursor", x1: 0, x2: 0, y1: 0, y2: 0, visibility: "hidden" }, scroll),
                header: el("g", {}, svg),
                headerBoxes: [],
                fadeId: `score-fade-${s}`,
            };
            this.pointer(svg);
            return part;
        });

        pageSvg.replaceChildren();
        const pageStaff = makeStaff(pageSvg);
        pageSvg.replaceChildren();
        // The systems scroll under the edges: clip them to the screen.
        const clip = el("rect", { x: 0, y: 0, width: 0, height: 0 }, el("clipPath", { id: "page-clip" }, el("defs", {}, pageSvg)));
        const scroll = el("g", {}, el("g", { "clip-path": "url(#page-clip)" }, pageSvg));
        this.page = {
            svg: pageSvg, staff: pageStaff, scroll,
            sel: el("g", {}, scroll),
            content: el("g", {}, scroll),
            cursor: el("line", { class: "cursor", x1: 0, x2: 0, y1: 0, y2: 0, visibility: "hidden" }, scroll),
            fade: el("g", {}, pageSvg),
            clip,
        };
        this.pointer(pageSvg);

        this.minimap = minimap ? new Minimap(minimap, this) : null;
        lineSvgs[0].scoreView = this;   // for tests in the browser console
        // A new width changes the height: resize in the next frame, not in the observer.
        const ro = new ResizeObserver(() => requestAnimationFrame(() => this.resize()));
        ro.observe(lineSvgs[0]);
        ro.observe(pageSvg);
    }

    // The <svg> the user sees.
    get screen() {
        return this.mode === "pages" ? this.page.svg : this.line[0].svg;
    }

    setMode(mode) {
        this.mode = mode === "pages" ? "pages" : "line";
        // An <svg> has no hidden property: set the attribute.
        for (const p of this.line) p.svg.toggleAttribute("hidden", this.mode !== "line");
        this.page.svg.toggleAttribute("hidden", this.mode !== "pages");
        this.px = 0;
        this.pxH = 0;
        this.follow = true;
        if (this.song) this.resize(true);
    }

    // ---- layout ----

    setSong(song) {
        this.song = song;
        this.state = null;
        const ms = song.measures;
        for (const m of ms) {
            m.cols = [];
            m.notes = [[], []];
        }
        for (const n of song.notes) {
            const m = ms[n.measure];
            m.notes[n.staff - 1]?.push(n);
            let c = m.cols.find((c) => same(c.t, n.start));
            if (!c) m.cols.push(c = { t: n.start, acc: false });
            if (n.accidental !== null) c.acc = true;
        }
        // Ties: the next note of the pitch on the staff, both ways.
        const starts = new Map();
        for (const n of song.notes) if (n.tieStop) starts.set(`${n.staff}|${n.midi}|${Math.round(n.start * 1e6)}`, n);
        for (const n of song.notes) {
            n.tieTo = n.tieStart ? starts.get(`${n.staff}|${n.midi}|${Math.round((n.start + n.dur) * 1e6)}`) ?? null : null;
            if (n.tieTo) n.tieTo.tieFrom = n;
        }
        // The reach of the notes of a measure past each staff, in staff spaces,
        // and the most finger numbers in one chord.
        for (const m of ms) {
            m.reach = m.notes.map((notes, s) => {
                const clef = m.clefs[s];
                const bottom = CLEFS[clef].bottomStep;
                const r = { above: 0, below: 0, fingers: 0 };
                const stacks = new Map();
                for (const n of notes) {
                    if (n.rest) continue;
                    const step = spelledStep(n.sp);
                    r.above = Math.max(r.above, (step - bottom - 8) / 2);
                    r.below = Math.max(r.below, (bottom - step) / 2);
                    if (n.fingers.length) {
                        const key = `${n.voice}|${n.start}`;
                        stacks.set(key, (stacks.get(key) ?? 0) + 1);
                    }
                }
                r.fingers = Math.max(0, ...stacks.values());
                return r;
            });
        }
        ms.forEach((m, k) => {
            m.cols.sort((a, b) => a.t - b.t);
            m.cols.forEach((c, i) => {
                const next = i + 1 < m.cols.length ? m.cols[i + 1].t : m.start + m.length;
                c.w = colWidth(next - c.t);
            });
            const prev = ms[k - 1];
            m.changes = {
                clefs: prev ? m.clefs.map((c, s) => c !== prev.clefs[s]) : [false, false],
                key: !!prev && m.fifths !== prev.fifths && m.fifths !== 0,
                time: !!prev && timeChanged(prev, m),
            };
            m.pre = (m.changes.clefs.some(Boolean) ? CLEF_ROOM : 0)
                + (m.changes.key ? keyWidth(m.fifths) + 0.6 : 0)
                + (m.changes.time ? TIME_SIG : 0);
            m.left = MEASURE_LEFT + (m.repeatStart ? REPEAT_ROOM : 0);
            m.right = MEASURE_RIGHT + (m.repeatEnd ? REPEAT_ROOM : 0);
            m.natural = m.left + m.right + m.cols.reduce((s, c) => s + c.w + (c.acc ? ACC_ROOM : 0), 0);
        });
        this.headerWidth = Math.max(...ms.map((m) => keyWidth(m.fifths))) + KEY_X + TIME_SIG + 0.4;
        this.cam = 0;
        this.follow = true;
        this.resize(true);
    }

    // Places the columns of measure m from x: inline is the room for a clef,
    // key or time change in the measure (0 at a system start).
    placeMeasure(m, x, inline, scale) {
        m.x0 = x;
        m.inline = inline > 0;
        let cx = x + inline + m.left * scale;
        for (const c of m.cols) {
            if (c.acc) cx += ACC_ROOM * scale;
            c.x = cx;
            cx += c.w * scale;
        }
        m.x1 = cx + m.right * scale;
    }

    layout() {
        const ms = this.song.measures;
        if (this.mode === "line") {
            let x = this.headerWidth + HEAD_GAP - MEASURE_LEFT;
            ms.forEach((m) => {
                m.sys = 0;
                this.placeMeasure(m, x, m.pre, SPREAD);
                x = m.x1;
            });
            this.total = x;
            this.systems = [{ from: 0, to: ms.length - 1 }];
            return;
        }
        // pages: fill each system to the right edge.
        const right = this.width - 1;
        this.systems = [];
        let from = 0;
        while (from < ms.length) {
            const head = this.systemHeader(from);
            const x0 = head + HEAD_GAP - MEASURE_LEFT;
            let to = from;
            let used = ms[from].natural;
            while (to + 1 < ms.length && x0 + used + ms[to + 1].pre + ms[to + 1].natural <= right) {
                to++;
                used += ms[to].pre + ms[to].natural;
            }
            const fixed = (() => { let p = 0; for (let k = from + 1; k <= to; k++) p += ms[k].pre; return p; })();
            let scale = (right - x0 - fixed) / (used - fixed);
            if (to === ms.length - 1) scale = Math.min(scale, LAST_STRETCH);
            let x = x0;
            for (let k = from; k <= to; k++) {
                ms[k].sys = this.systems.length;
                this.placeMeasure(ms[k], x, k === from ? 0 : ms[k].pre, scale);
                x = ms[k].x1;
            }
            this.systems.push({ from, to, head, x1: x });
            from = to + 1;
        }
        // Heights: y is the system top, upper and lower the top lines of its staves.
        const room = (r, side) => Math.max(ROOM_MIN,
            r[side] + ROOM_STEM + (r.fingers ? ROOM_FINGER + FINGER_STEP * (r.fingers - 1) : 0));
        let y = 0;
        for (const sys of this.systems) {
            const reach = [0, 1].map((st) => {
                const r = { above: 0, below: 0, fingers: 0 };
                for (let k = sys.from; k <= sys.to; k++) {
                    const mr = ms[k].reach[st];
                    r.above = Math.max(r.above, mr.above);
                    r.below = Math.max(r.below, mr.below);
                    r.fingers = Math.max(r.fingers, mr.fingers);
                }
                return r;
            });
            let top = room(reach[0], "above");
            for (let k = sys.from; k <= sys.to; k++) if (ms[k].ending) top = Math.max(top, VOLTA_Y + 1.5);
            sys.y = y;
            sys.upper = y + SYS_PAD + top;
            sys.lower = sys.upper + 4 + Math.max(GAP_MIN, room(reach[0], "below") + room(reach[1], "above") - 2);
            sys.h = sys.lower + 4 + room(reach[1], "below") + SYS_PAD - y;
            y += sys.h;
        }
        this.total = y;
    }

    // pages: the header width of the system that starts at measure k.
    systemHeader(k) {
        const m = this.song.measures[k];
        const time = k === 0 || m.changes.time;
        return KEY_X + keyWidth(m.fifths) + (time ? TIME_SIG : 0) + 0.4;
    }

    colX(measure, t) {
        const c = this.song.measures[measure].cols.find((c) => same(c.t, t));
        return c ? c.x : null;
    }

    // The x of time t (quarters, song time) in measure mi, between the columns.
    xAtTime(mi, t) {
        const ms = this.song.measures;
        const m = ms[mi];
        const pts = m.cols.map((c) => [c.t, c.x]);
        if (!pts.length || pts[0][0] > m.start + 1e-6) pts.unshift([m.start, m.x0 + MEASURE_LEFT * SPREAD]);
        const next = ms[mi + 1];
        pts.push([m.start + m.length, next && next.sys === m.sys ? next.cols[0]?.x ?? m.x1 : m.x1]);
        for (let i = 1; i < pts.length; i++) {
            if (t <= pts[i][0]) {
                const [t0, x0] = pts[i - 1];
                const [t1, x1] = pts[i];
                return t1 > t0 ? x0 + (x1 - x0) * Math.max(0, (t - t0) / (t1 - t0)) : x1;
            }
        }
        return pts[pts.length - 1][1];
    }

    // line: the measure at x, or null.
    measureAt(x) {
        return this.measureIn(0, this.song.measures.length - 1, x);
    }

    // The measure of from..to at x, or null left of from.
    measureIn(from, to, x) {
        const ms = this.song.measures;
        if (!ms.length || x < ms[from].x0) return null;
        let lo = from;
        let hi = to;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (ms[mid].x0 <= x) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    }

    // pages: the system at y (staff spaces from the page top), clamped.
    systemAt(y) {
        const sy = this.systems;
        let lo = 0;
        let hi = sy.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (sy[mid].y <= y) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    }

    // pages: the systems fade out at the top and bottom edges.
    pageFades() {
        const g = this.page.fade;
        g.replaceChildren();
        const grad = el("linearGradient", { id: "page-fade", x1: 0, y1: 0, x2: 0, y2: 1 }, el("defs", {}, g));
        el("stop", { offset: 0, class: "score-fade-stop" }, grad);
        el("stop", { offset: 1, class: "score-fade-stop", "stop-opacity": 0 }, grad);
        const w = this.width * S;
        const h = FADE * S;
        el("rect", { x: 0, y: 0, width: w, height: h, fill: "url(#page-fade)" }, g);
        el("rect", {
            x: 0, y: this.height * S - h, width: w, height: h, fill: "url(#page-fade)",
            transform: `rotate(180 ${w / 2} ${this.height * S - h / 2})`,
        }, g);
    }

    // ---- the screen ----

    resize(force = false) {
        const svg = this.screen;
        const px = svg.clientWidth;
        const pxH = svg.clientHeight;
        if (!px || !this.song) return;
        if (!force && px === this.px && (this.mode === "line" || pxH === this.pxH)) return;
        this.px = px;
        this.pxH = pxH;
        const unit = (this.mode === "pages" ? PAGE_PX : staffSpacePx()) * staffScale();
        this.width = px / unit;
        if (this.mode === "line") {
            const vb = `0 ${-EXTRA_TOP * S} ${this.width * S} ${STAFF_HEIGHT + (EXTRA_TOP + EXTRA) * S}`;
            for (const p of this.line) p.svg.setAttribute("viewBox", vb);
        } else {
            this.height = pxH / unit;
            svg.setAttribute("viewBox", `0 0 ${this.width * S} ${this.height * S}`);
            this.page.clip.setAttribute("width", this.width * S);
            this.page.clip.setAttribute("height", this.height * S);
            this.pageFades();
        }
        this.layout();
        if (this.state?.cursor) this.cursorFromState(true);
        if (this.follow) this.cam = this.camFor();
        this.headerKey = "";
        this.drawCursor();
        this.drawSelection();
        this.clear();
        this.place();
    }

    get span() {
        return this.mode === "line" ? this.width : this.height;
    }

    // The camera that puts the cursor in its place.
    camFor() {
        if (this.mode === "line") {
            const at = this.headerWidth + CURSOR_AT * (this.width - this.headerWidth);
            return this.clampCam(this.cursorX - at);
        }
        const sys = this.systems[this.cursorSys];
        let y = sys.y;
        if (this.timed) {
            const x0 = this.song.measures[sys.from].x0;
            y += sys.h * Math.min(1, Math.max(0, (this.cursorX - x0) / (sys.x1 - x0)));
        }
        return this.clampCam(y - SYSTEM_AT * this.height);
    }

    clampCam(cam) {
        const end = this.mode === "line" ? this.total - this.width + 2 : this.total - this.height + 2;
        return Math.max(0, Math.min(cam, Math.max(0, end)));
    }

    // Removes the SVG of every part; place() draws the ones near the screen again.
    clear() {
        for (const gs of this.rendered.values()) [].concat(gs).forEach((g) => g.remove());
        this.rendered.clear();
        this.boxes.clear();
    }

    // Moves the layers to the camera, draws the parts near the screen and
    // removes the others, and keeps the line header up to date.
    place() {
        if (!this.song || !this.width) return;
        const pages = this.mode === "pages";
        const shift = pages ? `translate(0 ${-this.cam * S})` : `translate(${-this.cam * S} 0)`;
        for (const p of pages ? [this.page] : this.line) {
            p.scroll.setAttribute("transform", shift);
            p.cursor.setAttribute("x1", this.cursorX * S);
            p.cursor.setAttribute("x2", this.cursorX * S);
        }
        if (pages) {
            const sys = this.systems[this.cursorSys];
            this.page.cursor.setAttribute("y1", (sys.upper - 1.5) * S);
            this.page.cursor.setAttribute("y2", (sys.lower + 4 + 1.5) * S);
        }
        if (!this.state) return;
        let lo;
        let hi;
        if (pages) {
            lo = this.systemAt(this.cam - KEEP * this.height);
            hi = this.systemAt(this.cam + (1 + KEEP) * this.height);
        } else {
            lo = this.measureAt(this.cam - KEEP * this.width) ?? 0;
            hi = this.measureAt(this.cam + (1 + KEEP) * this.width) ?? 0;
        }
        for (const [k, gs] of this.rendered) {
            if (k < lo || k > hi) {
                [].concat(gs).forEach((g) => g.remove());
                this.rendered.delete(k);
                this.boxes.delete(k);
            }
        }
        for (let k = lo; k <= hi; k++) {
            if (this.rendered.has(k)) continue;
            this.boxList = [];
            this.boxes.set(k, this.boxList);
            this.rendered.set(k, pages ? this.drawSystem(k) : this.drawLineMeasure(k));
        }
        if (!pages) this.drawLineHeader();
        this.minimap?.draw();
    }

    // state: {clsOf(note), fingering, hands, cursor: {measure, t, notes} or null,
    // selection: {first, last} or null, glide: the cursor goes to the
    // moment (false: cursorAt moves it)}.
    update(state) {
        const prev = this.state?.cursor;
        this.state = state;
        const c = state.cursor;
        if (c && state.glide) {
            this.timed = false;
            this.cursorFromState(false);
        }
        if (c && (!prev || prev.measure !== c.measure || prev.t !== c.t)) this.follow = true;
        this.drawCursor();
        this.drawSelection();
        this.clear();
        this.place();
        this.animate();
    }

    // The cursor to the moment of the state: a glide, or a jump when far or
    // to another system.
    cursorFromState(jump) {
        const c = this.state.cursor;
        const x = this.colX(c.measure, c.t);
        if (x === null) return;
        const sys = this.song.measures[c.measure].sys;
        this.cursorTarget = x;
        if (jump || sys !== this.cursorSys || (this.mode === "line" && Math.abs(x - this.cursorX) > JUMP * this.width)) {
            this.cursorX = x;
            this.cursorSys = sys;
            if (jump || Math.abs(this.camFor() - this.cam) > JUMP * this.span) this.cam = this.camFor();
        }
    }

    // The cursor at x in measure mi now, e.g. from the song time.
    cursorAt(x, mi) {
        this.timed = true;
        this.cursorTarget = x;
        this.cursorX = x;
        this.cursorSys = this.song.measures[mi].sys;
        this.follow = true;
        if (Math.abs(this.camFor() - this.cam) > JUMP * this.span) this.cam = this.camFor();
        this.animate();
    }

    animate() {
        if (!this.frame) {
            this.last = performance.now();
            this.frame = requestAnimationFrame(() => this.step(performance.now()));
        }
    }

    step(now) {
        this.frame = 0;
        const dt = Math.min(Math.max(0, now - this.last), 100);
        this.last = now;
        const k = 1 - Math.exp(-dt / EASE_MS);
        let moving = false;

        if (Math.abs(this.cursorTarget - this.cursorX) > 0.01) {
            this.cursorX += (this.cursorTarget - this.cursorX) * k;
            moving = true;
        } else {
            this.cursorX = this.cursorTarget;
        }
        if (this.drag?.edge) {
            this.follow = false;
            this.manualCam = this.clampCam(this.manualCam + this.drag.edge * EDGE_SPEED * dt / 1000);
            this.dragMove(this.drag.lastX, this.drag.lastY);
            moving = true;
        }
        const target = this.follow ? this.camFor() : this.manualCam;
        if (Math.abs(target - this.cam) > 0.01) {
            this.cam += (target - this.cam) * k;
            moving = true;
        } else {
            this.cam = target;
        }
        this.place();
        if (moving) this.animate();
    }

    // ---- drawing ----

    // Records a hover box (SVG units of the staff being drawn) for target.
    box(x0, y0, x1, y1, target) {
        this.boxList.push({
            x0: Math.min(x0, x1), x1: Math.max(x0, x1),
            y0: Math.min(y0, y1) + this.boxDy, y1: Math.max(y0, y1) + this.boxDy,
            s: this.boxS, target,
        });
    }

    // A hover box from x0 to x1 (staff spaces), from a staff spaces above the
    // top line to b below the bottom line.
    staffBox(x0, x1, a, b, target) {
        this.box(x0 * S, STAFF_TOP - a * S, x1 * S, STAFF_TOP + (4 + b) * S, target);
    }

    drawCursor() {
        const c = this.state?.cursor;
        this.page.cursor.setAttribute("visibility", c && this.mode === "pages" ? "visible" : "hidden");
        this.line.forEach((p, s) => {
            p.cursor.setAttribute("visibility", c && this.mode === "line" ? "visible" : "hidden");
            if (!c) return;
            const pad = 1.5 * S;
            let y0 = STAFF_TOP - pad;
            let y1 = STAFF_TOP + 4 * S + pad;
            const clef = this.song.measures[c.measure].clefs[s];
            for (const n of c.notes) {
                if (n.staff !== s + 1) continue;
                const y = p.staff.y(clef, spelledStep(n.sp));
                y0 = Math.min(y0, y - pad);
                y1 = Math.max(y1, y + pad);
            }
            p.cursor.setAttribute("y1", y0);
            p.cursor.setAttribute("y2", y1);
        });
    }

    drawSelection() {
        const sel = this.drag?.moved ? this.drag.range() : this.state?.selection;
        for (const p of [...this.line, this.page]) p.sel.replaceChildren();
        if (!sel || !this.song) return;
        const ms = this.song.measures;
        if (this.mode === "line") {
            const x0 = ms[sel.first].x0;
            const x1 = ms[sel.last].x1;
            for (const p of this.line) {
                el("rect", {
                    x: x0 * S, y: -EXTRA_TOP * S, width: (x1 - x0) * S, height: STAFF_HEIGHT + (EXTRA_TOP + EXTRA) * S,
                    rx: 0.6 * S, class: "loop-range",
                }, p.sel);
            }
            return;
        }
        for (let s = ms[sel.first].sys; s <= ms[sel.last].sys; s++) {
            const sys = this.systems[s];
            const a = Math.max(sel.first, sys.from);
            const b = Math.min(sel.last, sys.to);
            el("rect", {
                x: ms[a].x0 * S, y: (sys.y + SYS_PAD) * S, width: (ms[b].x1 - ms[a].x0) * S, height: (sys.h - 2 * SYS_PAD) * S,
                rx: 0.6 * S, class: "loop-range",
            }, this.page.sel);
        }
    }

    // The clef, the key signature and, with time, the time signature of
    // measure m on staff s, from x = 1 (staff spaces). Returns the x right of it.
    header(staff, g, m, s, time, width) {
        const clef = m.clefs[s];
        for (let l = 0; l < 5; l++) {
            const y = STAFF_TOP + l * S;
            el("line", { x1: S, x2: width * S, y1: y, y2: y, class: "staff-line" }, g);
        }
        staff.barline(1);
        glyphAt(CLEFS[clef].glyph, 1.6 * S, staff.y(clef, CLEFS[clef].clefStep), g);
        this.staffBox(1.2, KEY_X - 0.3, 1.5, 1.5, { kind: "clef", clef });
        const end = staff.keySignature({ fifths: m.fifths }, KEY_X, [clef]);
        if (m.fifths) this.staffBox(KEY_X - 0.3, end, 1, 1, { kind: "key", measure: m });
        if (time) {
            staff.timeSignature(m.beats, m.beatType, end + 0.6);
            this.staffBox(end + 0.4, end + 0.6 + timeWidth(m), 0.3, 0.3, { kind: "time", measure: m });
        }
    }

    // line: the header of the measure at the left edge, over the notes.
    drawLineHeader() {
        const k = this.measureAt(this.cam + this.headerWidth) ?? 0;
        const m = this.song.measures[k];
        const key = `${m.clefs.join()}|${m.fifths}|${m.beats}/${m.beatType}|${this.width}`;
        if (key === this.headerKey) return;
        this.headerKey = key;
        const h = this.headerWidth;
        this.line.forEach((p, s) => {
            const g = p.header;
            g.replaceChildren();
            p.headerBoxes = [];
            this.boxList = p.headerBoxes;
            this.boxS = s;
            this.boxDy = 0;
            const top = -EXTRA_TOP * S;
            const height = STAFF_HEIGHT + (EXTRA_TOP + EXTRA) * S;
            const grad = el("linearGradient", { id: p.fadeId }, el("defs", {}, g));
            el("stop", { offset: 0, class: "score-fade-stop" }, grad);
            el("stop", { offset: 1, class: "score-fade-stop", "stop-opacity": 0 }, grad);
            el("rect", { x: 0, y: top, width: h * S, height, class: "score-header" }, g);
            el("rect", { x: h * S - 0.5, y: top, width: FADE * S, height, fill: `url(#${p.fadeId})` }, g);
            // The right edge: the same fade, mirrored.
            el("rect", {
                x: (this.width - FADE) * S, y: top, width: FADE * S + 0.5, height, fill: `url(#${p.fadeId})`,
                transform: `rotate(180 ${(this.width - FADE / 2) * S} ${top + height / 2})`,
            }, g);
            into(p.staff, g, () => this.header(p.staff, g, m, s, true, h));
        });
    }

    // line: the SVG of measure k on both staves.
    drawLineMeasure(k) {
        return this.line.map((p, s) => {
            const g = el("g", {}, p.content);
            this.boxS = s;
            this.boxDy = 0;
            into(p.staff, g, () => this.drawMeasure(p.staff, g, k, s, true));
            return g;
        });
    }

    // pages: the SVG of system i: both staves with their header and measures.
    drawSystem(i) {
        const sys = this.systems[i];
        const ms = this.song.measures;
        const g = el("g", {}, this.page.content);
        const staff = this.page.staff;
        for (let s = 0; s < 2; s++) {
            const top = s === 0 ? sys.upper : sys.lower;
            const sg = el("g", { transform: `translate(0 ${top * S - STAFF_TOP})` }, g);
            this.boxS = null;
            this.boxDy = top * S - STAFF_TOP;
            into(staff, sg, () => {
                this.header(staff, sg, ms[sys.from], s, sys.from === 0 || ms[sys.from].changes.time, sys.x1);
                for (let k = sys.from; k <= sys.to; k++) this.drawMeasure(staff, sg, k, s, false);
            });
        }
        // The brace line: one bar line over both staves at the system start.
        el("line", {
            x1: S, x2: S, y1: sys.upper * S, y2: (sys.lower + 4) * S, class: "bar-line",
        }, g);
        return g;
    }

    // Measure k on staff s: lines (with lines), changes, signs, bar lines, notes.
    drawMeasure(staff, g, k, s, lines) {
        const ms = this.song.measures;
        const m = ms[k];
        const next = ms[k + 1];
        const clef = m.clefs[s];
        const { clsOf, fingering } = this.state;
        if (lines) {
            for (let l = 0; l < 5; l++) {
                const y = STAFF_TOP + l * S;
                el("line", { x1: m.x0 * S, x2: m.x1 * S, y1: y, y2: y, class: "staff-line" }, g);
            }
        }
        if (m.inline) {
            let x = m.x0 + 0.4;
            if (m.changes.clefs[s]) {
                glyphAt(CLEFS[clef].glyph, x * S, staff.y(clef, CLEFS[clef].clefStep), g);
                this.staffBox(x - 0.3, x + CLEF_ROOM - 0.6, 1.5, 1.5, { kind: "clef", clef });
            }
            if (m.changes.clefs.some(Boolean)) x += CLEF_ROOM;
            if (m.changes.key) {
                const end = staff.keySignature({ fifths: m.fifths }, x, [clef]);
                this.staffBox(x - 0.3, end, 1, 1, { kind: "key", measure: m });
                x = end + 0.6;
            }
            if (m.changes.time) {
                staff.timeSignature(m.beats, m.beatType, x);
                this.staffBox(x - 0.2, x + timeWidth(m), 0.3, 0.3, { kind: "time", measure: m });
            }
        }
        const y = staff.y(clef, CLEFS[clef].bottomStep);
        if (m.repeatStart) {
            glyphAt(REPEAT_LEFT, m.x0 * S, y, g, { "text-anchor": "start" });
            this.staffBox(m.x0 - 0.2, m.x0 + 1.3, 0.3, 0.3, { kind: "repeat", side: "start", measure: m });
        }
        if (!next) staff.finalBarline(m.x1);
        else if (m.repeatEnd) {
            glyphAt(REPEAT_RIGHT, m.x1 * S, y, g, { "text-anchor": "end" });
            this.staffBox(m.x1 - 1.3, m.x1 + 0.2, 0.3, 0.3, { kind: "repeat", side: "end", measure: m });
        }
        else if (!(next.repeatStart && next.sys === m.sys)) staff.barline(m.x1);
        if (s === 0) this.volta(k, g);
        this.drawStaff(staff, clef, m.notes[s], clsOf, fingering);
    }

    // The part of a volta bracket over measure k, with its number at the start.
    volta(k, g) {
        const ms = this.song.measures;
        const m = ms[k];
        if (!m.ending) return;
        const y = STAFF_TOP - VOLTA_Y * S;
        const prev = ms[k - 1];
        const first = m.endingStart || !prev?.ending || prev.sys !== m.sys;
        const x0 = m.x0 * S + (first ? 0.3 * S : 0);
        const x1 = m.x1 * S - (m.endingStop ? 0.3 * S : 0);
        el("line", { x1: x0, x2: x1, y1: y, y2: y, class: "volta" }, g);
        this.box(x0, y - 1.8 * S, x1, y + VOLTA_HOOK * S, { kind: "ending", measure: m });
        if (m.endingStart) {
            el("line", { x1: x0, x2: x0, y1: y, y2: y + VOLTA_HOOK * S, class: "volta" }, g);
            const t = el("text", { x: x0 + 0.4 * S, y: y - 0.4 * S, class: "volta-number" }, g);
            t.textContent = m.ending.join(", ") + ".";
        }
        if (m.endingStop) el("line", { x1: x1, x2: x1, y1: y, y2: y + VOLTA_HOOK * S, class: "volta" }, g);
    }

    drawStaff(staff, clef, notes, clsOf, fingering) {
        // Voices: two or more voices in the measure put stems up (first) and down.
        const vs = [...new Set(notes.filter((n) => !n.rest).map((n) => n.voice))].sort();
        const forced = (n) => (vs.length < 2 ? null : vs.indexOf(n.voice) === 0 ? "up" : "down");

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
            g.x = this.colX(g.measure, g.start);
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
        this.headBox(staff, clef, n, x);
    }

    headBox(staff, clef, n, x) {
        const y = staff.y(clef, spelledStep(n.sp));
        this.box((x - 0.8) * S, y - 0.55 * S, (x + 0.8) * S, y + 0.55 * S, { kind: "note", note: n });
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
            this.headBox(staff, clef, carry[i], g.x);
        });
    }

    rest(staff, clef, n, dir, cls) {
        const x = this.colX(n.measure, n.start);
        if (x === null) return;
        const bottom = CLEFS[clef].bottomStep;
        const shift = dir === "up" ? 2 : dir === "down" ? -2 : 0;
        const step = (n.value === "w" ? bottom + 6 : bottom + 4) + shift;
        const wrap = el("g", { class: cls }, staff.noteLayer);
        glyphAt(REST[n.value] ?? REST.e, x * S, staff.y(clef, step), wrap, { "text-anchor": "middle" });
        const ry = staff.y(clef, step);
        this.box((x - 0.8) * S, ry - 1.6 * S, (x + 0.8) * S, ry + 1.6 * S, { kind: "rest", note: n });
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
        const top = STAFF_TOP;
        const wrap = el("g", { class: g.cls }, staff.noteLayer);
        const digits = list.map((n) => n.fingers[0]);
        if (up) {
            let y = Math.min(highY - reach, top - 1.3 * S);
            digits.forEach((d, i) => {
                glyphAt(String.fromCodePoint(FINGER0 + d), g.x * S, y, wrap, { "text-anchor": "middle", class: "glyph fingering" });
                this.fingerBox(g.x, y, list[i]);
                y -= 1.5 * S;
            });
        } else {
            let y = Math.max(lowY + reach + 0.8 * S, top + 4 * S + 2.3 * S);
            for (let i = digits.length - 1; i >= 0; i--) {
                glyphAt(String.fromCodePoint(FINGER0 + digits[i]), g.x * S, y, wrap, { "text-anchor": "middle", class: "glyph fingering" });
                this.fingerBox(g.x, y, list[i]);
                y += 1.5 * S;
            }
        }
    }

    // A finger number at x (staff spaces) on the baseline y: the card of its note.
    fingerBox(x, y, n) {
        this.box((x - 0.6) * S, y - 1.3 * S, (x + 0.6) * S, y + 0.2 * S, { kind: "note", note: n });
    }

    // Ties: an arc from a note to the next note of its pitch, drawn with the
    // first note. With two voices on the staff it bends to the voice's side
    // (up voice above), else away from the stem. A tie to the next system
    // runs to the end of the line, and starts again after the next header.
    ties(staff, clef, notes, groups) {
        const ms = this.song.measures;
        const below = (g) => (g.forced ? g.dir === "down" : g.dir === "up");
        const arc = (x1, x2, n, g) => {
            const down = below(g);
            const y = staff.y(clef, spelledStep(n.sp)) + (down ? 0.9 * S : -0.9 * S);
            const bulge = (down ? 1 : -1) * Math.min(1.6, 0.5 + (x2 - x1) * 0.08) * S;
            // The curve reaches half way to its control point: y + bulge.
            const side = Math.sign(bulge);
            this.box(x1 * S, y - 0.2 * S * side, x2 * S, y + bulge + 0.3 * S * side, { kind: "tie", note: n });
            el("path", {
                d: `M ${x1 * S} ${y} Q ${((x1 + x2) / 2) * S} ${y + 2 * bulge} ${x2 * S} ${y}`,
                class: "tie " + g.cls,
            }, staff.noteLayer);
        };
        for (const n of notes) {
            if (n.rest) continue;
            const g = groups.find((g) => g.notes.includes(n));
            const to = n.tieTo;
            if (n.tieStart) {
                const sameSys = to && ms[to.measure].sys === ms[n.measure].sys;
                arc(g.x + 0.9, sameSys ? this.colX(to.measure, to.start) - 0.9 : this.systems[ms[n.measure].sys].x1, n, g);
            }
            const from = n.tieFrom;
            if (from && ms[from.measure].sys !== ms[n.measure].sys) {
                const sys = this.systems[ms[n.measure].sys];
                arc(sys.head + 0.2, g.x - 0.9, n, g);
            }
        }
    }

    // ---- the mouse ----

    // The measure under the pointer: [measure or null, x and y as parts of the screen].
    hit(clientX, clientY) {
        const r = this.screen.getBoundingClientRect();
        const fx = (clientX - r.left) / r.width;
        const fy = (clientY - r.top) / r.height;
        const x = fx * this.width;
        if (this.mode === "line") {
            if (x < this.headerWidth) return [null, fx, fy];
            return [this.measureAt(Math.min(this.cam + x, this.total - 0.01)), fx, fy];
        }
        const y = this.cam + fy * this.height;
        const sys = this.systems[this.systemAt(y)];
        return [this.measureIn(sys.from, sys.to, x) ?? sys.from, fx, fy];
    }

    // The hover target under the pointer on svg, or null. The smallest box
    // wins: a note head over the tie that starts at it.
    targetAt(svg, clientX, clientY) {
        const ctm = svg.getScreenCTM();
        if (!ctm || !this.song) return null;
        const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
        let x = pt.x;
        let y = pt.y;
        let lists = [];
        let s = null;
        if (this.mode === "line") {
            s = this.line.findIndex((p) => p.svg === svg);
            if (s < 0) return null;
            if (x < this.headerWidth * S) lists = [this.line[s].headerBoxes];
            else {
                x += this.cam * S;
                lists = this.boxes.values();
            }
        } else {
            y += this.cam * S;
            lists = this.boxes.values();
        }
        let best = null;
        let area = Infinity;
        for (const list of lists) {
            for (const b of list) {
                if (b.s !== s || x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue;
                const a = (b.x1 - b.x0) * (b.y1 - b.y0);
                if (a < area) {
                    area = a;
                    best = b;
                }
            }
        }
        return best?.target ?? null;
    }

    setHover(target, clientX = 0, clientY = 0) {
        if (!target && !this.hovered) return;
        this.hovered = target;
        this.on.hover?.(target, clientX, clientY);
    }

    pointer(svg) {
        svg.addEventListener("wheel", (e) => {
            if (!this.song) return;
            e.preventDefault();
            this.setHover(null);
            const d = this.mode === "line" && Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            const px = d * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
            const r = svg.getBoundingClientRect();
            if (this.follow) this.manualCam = this.cam;
            this.follow = false;
            const size = this.mode === "line" ? r.width : r.height;
            this.manualCam = this.clampCam(this.manualCam + (px / size) * this.span);
            this.animate();
        }, { passive: false });

        svg.addEventListener("pointerdown", (e) => {
            this.setHover(null);
            if (!this.song || e.button !== 0) return;
            const [start] = this.hit(e.clientX, e.clientY);
            if (start === null) return;
            try {
                svg.setPointerCapture(e.pointerId);
            } catch {
                // No capture: the drag still works while the pointer is over the score.
            }
            const drag = {
                startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
                start, end: start, moved: false, edge: 0,
                range: () => ({ first: Math.min(drag.start, drag.end), last: Math.max(drag.start, drag.end) }),
            };
            this.drag = drag;
        });
        svg.addEventListener("pointermove", (e) => {
            const drag = this.drag;
            if (!drag) {
                if (e.pointerType === "mouse") this.setHover(this.targetAt(svg, e.clientX, e.clientY), e.clientX, e.clientY);
                return;
            }
            drag.lastX = e.clientX;
            drag.lastY = e.clientY;
            if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_PX) return;
            if (!drag.moved) {
                drag.moved = true;
                if (this.follow) this.manualCam = this.cam;
            }
            const [, fx, fy] = this.hit(e.clientX, e.clientY);
            if (this.mode === "line") drag.edge = fx > 1 - EDGE ? 1 : fx < this.headerWidth / this.width + EDGE ? -1 : 0;
            else drag.edge = fy > 1 - EDGE ? 1 : fy < EDGE ? -1 : 0;
            this.dragMove(e.clientX, e.clientY);
            if (drag.edge) this.animate();
        });
        const end = (e) => {
            const drag = this.drag;
            if (!drag) return;
            this.drag = null;
            if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
            if (e.type === "pointercancel") {
                this.drawSelection();
                return;
            }
            if (drag.moved) {
                const { first, last } = drag.range();
                this.on.select(first, last);
            } else {
                this.on.seek(drag.start);
            }
        };
        svg.addEventListener("pointerup", end);
        svg.addEventListener("pointerleave", () => this.setHover(null));
        svg.addEventListener("pointercancel", end);
    }

    dragMove(clientX, clientY) {
        const r = this.screen.getBoundingClientRect();
        // Over the line header: the first measure right of it.
        const cx = this.mode === "line" ? Math.max(clientX, r.left + (this.headerWidth / this.width) * r.width + 1) : clientX;
        const [m] = this.hit(cx, clientY);
        if (m === null || m === this.drag.end) return;
        this.drag.end = m;
        this.drawSelection();
    }
}
