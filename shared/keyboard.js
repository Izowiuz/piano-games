// An on-screen piano keyboard in SVG. Piano colors in every theme.
//
// Clicks and touches send onNote(midi, on, time) like MidiIn: a press sends
// on, a release off, a drag over the keys moves the note (glissando), and
// every finger is its own note, so chords work on a touch screen.
// Look: the .kb rules in common.css.

import { isWhite, nameOf } from "./notes.js";

const NS = "http://www.w3.org/2000/svg";
const W = 20, H = 100;          // white key, viewBox units
const BW = 12, BH = 62;         // black key
const LABEL_WHITE = 8, LABEL_BLACK = 6;
const BADGE = 11;
const MAX_WHITE_PX = 36;        // widest white key on screen
const VERDICT_MIN_MS = 250;     // a verdict color stays at least this long

let instances = 0;              // for unique gradient ids

function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
}

export class Keyboard {
    // opts.onNote(midi, on, time): clicks; none makes the keyboard read-only.
    // opts.onHover(midi, rect): the pointer enters a key (rect: its client
    // rectangle) or leaves the keyboard (midi null).
    // opts.labelFn(midi, names): the label of a key; default nameOf().
    constructor(container, opts = {}) {
        this.onNote = opts.onNote ?? null;
        this.onHover = opts.onHover ?? null;
        this.labelFn = opts.labelFn ?? nameOf;
        this.labels = "c";        // "off", "c" or "all"
        this.names = "en";
        this.svg = el("svg", { class: "kb" + (this.onNote ? " kb-play" : ""), role: "img" }, container);
        this.keys = new Map();    // midi -> rect
        this.down = new Map();    // pointerId -> midi
        this.marks = new Map();   // midi -> class
        this.labelEls = new Map(); // midi -> text
        this.verdicts = new Map(); // midi -> { cls, since, timer }
        this.badges = new Map();  // midi -> text
        this.setRange(48, 72);
        this.listen();
    }

    // Shows lo..hi, widened to whole octaves: from a C up to a C.
    // exact: shows lo..hi as given (both must be white keys).
    setRange(lo, hi, exact = false) {
        if (!exact) {
            lo -= lo % 12;
            if (hi % 12 !== 0) hi += 12 - (hi % 12);
        }
        if (lo === this.lo && hi === this.hi) return;
        this.lo = lo;
        this.hi = hi;
        this.render();
    }

    // mode: "off", "c" or "all". names: "en" or "pl".
    setLabels(mode, names) {
        if (mode === this.labels && names === this.names) return;
        this.labels = mode;
        this.names = names;
        this.render();
    }

    // Labels again, e.g. after the key of a game changes the spelling.
    relabel() {
        this.render();
    }

    render() {
        this.releaseAll();
        for (const m of [...this.verdicts.keys()]) this.clearVerdict(m);
        const svg = this.svg;
        svg.replaceChildren();
        this.keys.clear();
        this.labelEls.clear();
        const whites = [];
        for (let m = this.lo; m <= this.hi; m++) if (isWhite(m)) whites.push(m);
        svg.setAttribute("viewBox", `0 0 ${whites.length * W + 1} ${H + 1}`);
        svg.style.maxWidth = whites.length * MAX_WHITE_PX + "px";
        this.gradients(svg);
        const whiteLayer = el("g", {}, svg);
        const blackLayer = el("g", {}, svg);
        const glossLayer = el("g", { "pointer-events": "none" }, svg);
        const labelLayer = el("g", { "pointer-events": "none" }, svg);
        this.badgeLayer = el("g", { "pointer-events": "none" }, svg);
        const label = (m, x, y, size, cls) => {
            if (this.labels === "off" || (this.labels === "c" && m % 12 !== 0)) return;
            const t = el("text", { x, y, "font-size": size, "text-anchor": "middle", class: "kb-label " + cls }, labelLayer);
            t.textContent = this.labelFn(m, this.names);
            this.labelEls.set(m, t);
        };
        whites.forEach((m, i) => {
            const r = el("rect", { x: i * W + 0.5, y: 0.5, width: W, height: H, rx: 2.5, class: "kb-key kb-white", "data-midi": m }, whiteLayer);
            this.keys.set(m, r);
            label(m, i * W + W / 2 + 0.5, H - 6, LABEL_WHITE, "kb-label-white");
        });
        whites.forEach((m, i) => {
            const b = m + 1;
            if (b > this.hi || isWhite(b)) return;
            const x = (i + 1) * W - BW / 2 + 0.5;
            const r = el("rect", { x, y: 0.5, width: BW, height: BH, rx: 1.5, class: "kb-key kb-black", "data-midi": b }, blackLayer);
            this.keys.set(b, r);
            el("rect", { x: x + 1.6, y: 1.5, width: BW - 3.2, height: BH * 0.62, rx: 1, fill: `url(#${this.gradId}g)`, class: "kb-gloss" }, glossLayer);
            label(b, x + BW / 2, BH - 5, LABEL_BLACK, "kb-label-black");
        });
        for (const [m, cls] of this.marks) this.keys.get(m)?.classList.add("mark-" + cls);
        for (const m of this.marks.keys()) this.syncLabel(m);
        this.drawBadges();
    }

    // The gradients of the keys (a glossy, glassy piano): white keys light
    // at the top and a little darker at the front, black keys with a shine.
    // CSS picks them up through --kb-white-fill and --kb-black-fill.
    gradients(svg) {
        this.gradId ??= `kb${++instances}`;
        const id = this.gradId;
        const defs = el("defs", {}, svg);
        const grad = (name, stops) => {
            const g = el("linearGradient", { id: id + name, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
            for (const [offset, color, opacity = 1] of stops) el("stop", { offset, "stop-color": color, "stop-opacity": opacity }, g);
        };
        grad("w", [["0", "#ffffff"], ["0.8", "#f4f6f9"], ["1", "#e4e8ee"]]);
        grad("b", [["0", "#3b3f46"], ["0.35", "#16181c"], ["1", "#08090b"]]);
        grad("g", [["0", "#ffffff", 0.28], ["1", "#ffffff", 0]]);
        svg.style.setProperty("--kb-white-fill", `url(#${id}w)`);
        svg.style.setProperty("--kb-black-fill", `url(#${id}b)`);
    }

    // Badges: midi -> a short text in the middle of the key, e.g. a finger
    // number. Replaces all badges. Light text: for keys with a mark color.
    setBadges(badges) {
        this.badges = new Map(badges);
        this.drawBadges();
    }

    drawBadges() {
        this.badgeLayer.replaceChildren();
        for (const [m, text] of this.badges) {
            const r = this.keys.get(m);
            if (!r) continue;
            const x = Number(r.getAttribute("x")) + Number(r.getAttribute("width")) / 2;
            const y = isWhite(m) ? H - 24 : BH - 14;
            el("text", { x, y, "font-size": BADGE, "text-anchor": "middle", class: "kb-badge" }, this.badgeLayer).textContent = text;
        }
    }

    // A label on a white key with a strong mark color turns light.
    syncLabel(midi) {
        const t = this.labelEls.get(midi);
        if (!t || !isWhite(midi)) return;
        const cls = this.marks.get(midi);
        t.classList.toggle("kb-label-on-color", this.verdicts.has(midi) || cls !== undefined);
    }

    // ---- state shown on the keys ----

    // A key held on another input (e.g. MIDI) shows as pressed.
    pressed(midi, on) {
        this.keys.get(midi)?.classList.toggle("down", on);
        if (!on) this.endVerdict(midi);
    }

    // The verdict of a press: "hit" (green) or "wrong" (red). The key keeps
    // the color while it is held, and at least VERDICT_MIN_MS.
    verdict(midi, cls) {
        this.clearVerdict(midi);
        this.verdicts.set(midi, { cls, since: performance.now(), timer: null });
        this.keys.get(midi)?.classList.add("verdict-" + cls);
        this.syncLabel(midi);
    }

    endVerdict(midi) {
        const v = this.verdicts.get(midi);
        if (!v || v.timer) return;
        const left = VERDICT_MIN_MS - (performance.now() - v.since);
        if (left <= 0) this.clearVerdict(midi);
        else v.timer = setTimeout(() => this.clearVerdict(midi), left);
    }

    clearVerdict(midi) {
        const v = this.verdicts.get(midi);
        if (!v) return;
        clearTimeout(v.timer);
        this.keys.get(midi)?.classList.remove("verdict-" + v.cls);
        this.verdicts.delete(midi);
        this.syncLabel(midi);
    }

    // Marks: midi -> one of "accent", "hit", "wrong". Replaces all marks.
    setMarks(marks) {
        for (const [m, cls] of this.marks) {
            if (marks.get(m) !== cls) this.keys.get(m)?.classList.remove("mark-" + cls);
        }
        for (const [m, cls] of marks) {
            if (this.marks.get(m) !== cls) this.keys.get(m)?.classList.add("mark-" + cls);
        }
        const changed = new Set([...this.marks.keys(), ...marks.keys()]);
        this.marks = new Map(marks);
        for (const m of changed) this.syncLabel(m);
    }

    // A fill color for one key (e.g. a heat map); null clears it.
    setFill(midi, color) {
        const r = this.keys.get(midi);
        if (r) r.style.fill = color ?? "";
    }

    // ---- pointer input ----

    keyAt(x, y) {
        const t = document.elementFromPoint(x, y);
        return t && this.svg.contains(t) && t.dataset.midi ? Number(t.dataset.midi) : null;
    }

    send(midi, on) {
        this.pressed(midi, on);
        this.onNote(midi, on, performance.now());
    }

    releaseAll() {
        if (!this.onNote) return;
        for (const m of this.down.values()) this.send(m, false);
        this.down.clear();
    }

    listen() {
        const svg = this.svg;
        if (this.onHover) {
            svg.addEventListener("pointerover", (e) => {
                const m = e.target.dataset?.midi;
                if (m !== undefined) this.onHover(Number(m), e.target.getBoundingClientRect());
            });
            svg.addEventListener("pointerleave", () => this.onHover(null, null));
        }
        if (!this.onNote) return;
        svg.addEventListener("pointerdown", (e) => {
            const m = this.keyAt(e.clientX, e.clientY);
            if (m === null) return;
            e.preventDefault();
            svg.setPointerCapture(e.pointerId);
            this.down.set(e.pointerId, m);
            this.send(m, true);
        });
        svg.addEventListener("pointermove", (e) => {
            if (!this.down.has(e.pointerId)) return;
            const m = this.keyAt(e.clientX, e.clientY);
            const prev = this.down.get(e.pointerId);
            if (m === prev) return;
            this.send(prev, false);
            if (m === null) {
                this.down.delete(e.pointerId);
                return;
            }
            this.down.set(e.pointerId, m);
            this.send(m, true);
        });
        const up = (e) => {
            const m = this.down.get(e.pointerId);
            if (m === undefined) return;
            this.down.delete(e.pointerId);
            this.send(m, false);
        };
        svg.addEventListener("pointerup", up);
        svg.addEventListener("pointercancel", up);
    }
}
