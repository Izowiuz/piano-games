// A small picture of the whole song next to the score, as the minimap of a
// code editor: every note as a dash, the part on the screen as a frame, the
// cursor and the loop. A click or a drag on it scrolls the score there.
//
// line:  a strip over the score. x is the place in the line, y the pitch.
// pages: a strip right of the score. The systems are rows, one under the
//        other, the notes at their place in the system.
//
// The notes go into a canvas of their own once, and again only when the
// layout, the loop, the hands or the colors change. Each frame copies that
// canvas and draws the frame and the cursor over it.
//
// Trouble: a shade over each measure where the recent passes went wrong
// (setTrouble), darker the more often.

import { CLEFS } from "../../shared/staff.js";
import { spelledStep } from "../../shared/spelling.js";

const PAD = 2;              // CSS pixels around the picture
const HAND_STAFF = { rh: 1, lh: 2 };

export class Minimap {
    // canvas: the <canvas> to draw in. view: the ScoreView it shows.
    constructor(canvas, view) {
        this.canvas = canvas;
        this.view = view;
        this.base = document.createElement("canvas");
        this.baseKey = "";
        this.dragging = false;
        this.trouble = [];     // measure index -> 0..1
        new ResizeObserver(() => requestAnimationFrame(() => this.draw())).observe(canvas);
        this.pointer();
    }

    colors() {
        const css = getComputedStyle(document.documentElement);
        const get = (name) => css.getPropertyValue(name).trim();
        return {
            right: get("--right-hand"), left: get("--left-hand"), muted: get("--muted"),
            line: get("--line"), accent: get("--accent"), soft: get("--accent-soft"), cursor: get("--cursor-color"),
            wrong: get("--wrong"),
        };
    }

    // Sizes the canvas to its box. Returns false when it has no box.
    fit() {
        const r = this.canvas.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.round(r.width * dpr);
        const h = Math.round(r.height * dpr);
        if (this.canvas.width !== w || this.canvas.height !== h) {
            this.canvas.width = w;
            this.canvas.height = h;
        }
        this.dpr = dpr;
        this.w = r.width;
        this.h = r.height;
        return true;
    }

    // Scales: score staff spaces to CSS pixels on the canvas.
    scales() {
        const v = this.view;
        const iw = this.w - 2 * PAD;
        const ih = this.h - 2 * PAD;
        if (v.mode === "line") return { sx: iw / v.total, sy: 1, iw, ih };
        const right = Math.max(...v.systems.map((s) => s.x1));
        return { sx: iw / right, sy: ih / v.total, iw, ih };
    }

    // trouble: measure index -> a part 0..1 of the recent passes that went wrong there.
    setTrouble(trouble) {
        this.trouble = trouble;
        this.baseKey = "";
        this.draw();
    }

    draw() {
        const v = this.view;
        if (!v.song || !v.width || !v.state || !this.fit()) return;
        const c = this.colors();
        const sel = v.state.selection;
        const key = [v.mode, v.total, v.width, this.w, this.h, this.dpr, sel?.first, sel?.last, v.state.hands, Object.values(c).join()].join("|");
        if (key !== this.baseKey) {
            this.baseKey = key;
            this.drawBase(c);
        }
        const ctx = this.canvas.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.drawImage(this.base, 0, 0);
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const { sx, sy, iw, ih } = this.scales();

        // The part of the score on the screen.
        ctx.fillStyle = c.accent;
        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 1;
        let fx, fy, fw, fh;
        if (v.mode === "line") {
            fx = PAD + v.cam * sx;
            fw = Math.max(4, v.width * sx);
            fy = PAD;
            fh = ih;
        } else {
            fx = PAD;
            fw = iw;
            fy = PAD + v.cam * sy;
            fh = Math.max(4, v.height * sy);
        }
        ctx.globalAlpha = 0.1;
        ctx.fillRect(fx, fy, fw, fh);
        ctx.globalAlpha = 0.6;
        ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fh - 1);
        ctx.globalAlpha = 1;

        // The cursor.
        if (v.state.cursor) {
            ctx.strokeStyle = c.cursor;
            ctx.lineWidth = 2;
            ctx.beginPath();
            const x = PAD + v.cursorX * sx;
            if (v.mode === "line") {
                ctx.moveTo(x, PAD);
                ctx.lineTo(x, PAD + ih);
            } else {
                const sys = v.systems[v.cursorSys];
                ctx.moveTo(x, PAD + (sys.upper - 1) * sy);
                ctx.lineTo(x, PAD + (sys.lower + 5) * sy);
            }
            ctx.stroke();
        }
    }

    // The notes, the loop and the staves or measures, once.
    drawBase(c) {
        const v = this.view;
        const song = v.song;
        const ms = song.measures;
        this.base.width = this.canvas.width;
        this.base.height = this.canvas.height;
        const ctx = this.base.getContext("2d");
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.clearRect(0, 0, this.w, this.h);
        const { sx, sy, ih } = this.scales();
        const sel = v.state.selection;
        const inPlay = (staff) => v.state.hands === "both" || HAND_STAFF[v.state.hands] === staff;
        const inLoop = (mi) => !sel || (mi >= sel.first && mi <= sel.last);

        // The loop.
        if (sel) {
            ctx.fillStyle = c.soft;
            if (v.mode === "line") {
                ctx.fillRect(PAD + ms[sel.first].x0 * sx, PAD, (ms[sel.last].x1 - ms[sel.first].x0) * sx, ih);
            } else {
                for (let s = ms[sel.first].sys; s <= ms[sel.last].sys; s++) {
                    const sys = v.systems[s];
                    const a = ms[Math.max(sel.first, sys.from)];
                    const b = ms[Math.min(sel.last, sys.to)];
                    ctx.fillRect(PAD + a.x0 * sx, PAD + sys.y * sy, (b.x1 - a.x0) * sx, sys.h * sy);
                }
            }
        }

        // Trouble.
        ctx.fillStyle = c.wrong;
        this.trouble.forEach((t, mi) => {
            const m = ms[mi];
            if (!t || !m) return;
            ctx.globalAlpha = 0.12 + 0.38 * t;
            if (v.mode === "line") ctx.fillRect(PAD + m.x0 * sx, PAD, (m.x1 - m.x0) * sx, ih);
            else {
                const sys = v.systems[m.sys];
                ctx.fillRect(PAD + m.x0 * sx, PAD + sys.y * sy, (m.x1 - m.x0) * sx, sys.h * sy);
            }
        });
        ctx.globalAlpha = 1;

        // line: a tick at each measure; pages: a band for each staff.
        ctx.fillStyle = c.line;
        if (v.mode === "line") {
            for (const m of ms) ctx.fillRect(PAD + m.x0 * sx, PAD, 1, ih);
        } else {
            for (const sys of v.systems) {
                for (const top of [sys.upper, sys.lower]) {
                    ctx.fillRect(PAD, PAD + top * sy, sys.x1 * sx, Math.max(1, 4 * sy));
                }
            }
        }

        // The notes.
        const pitched = song.notes.filter((n) => !n.rest);
        let lo = Math.min(...pitched.map((n) => n.midi));
        let hi = Math.max(...pitched.map((n) => n.midi));
        if (!isFinite(lo)) return;
        lo -= 1;
        hi += 1;
        const rowH = ih / (hi - lo + 1);
        for (const n of pitched) {
            const m = ms[n.measure];
            const x0 = v.colX(n.measure, n.start);
            const end = n.start + n.dur;
            const x1 = end >= m.start + m.length - 1e-6 ? m.x1 : v.xAtTime(n.measure, end);
            const dim = !inPlay(n.staff) || !inLoop(n.measure);
            ctx.fillStyle = dim ? c.muted : n.staff === 1 ? c.right : c.left;
            ctx.globalAlpha = dim ? 0.35 : 0.9;
            const w = Math.max(1, (x1 - x0) * sx - 0.5);
            if (v.mode === "line") {
                ctx.fillRect(PAD + x0 * sx, PAD + (hi - n.midi) * rowH, w, Math.max(1, rowH));
            } else {
                const sys = v.systems[m.sys];
                const clef = m.clefs[n.staff - 1];
                const top = n.staff === 1 ? sys.upper : sys.lower;
                const y = top + (CLEFS[clef].bottomStep + 8 - spelledStep(n.sp)) / 2;
                ctx.fillRect(PAD + x0 * sx, PAD + (y - 0.4) * sy, w, Math.max(1, 0.8 * sy));
            }
        }
        ctx.globalAlpha = 1;
    }

    // A click or a drag scrolls the score so the place is in the middle.
    pointer() {
        const go = (e) => {
            const v = this.view;
            if (!v.song || !v.width) return;
            const r = this.canvas.getBoundingClientRect();
            const { sx, sy } = this.scales();
            if (v.follow) v.manualCam = v.cam;
            v.follow = false;
            if (v.mode === "line") v.manualCam = v.clampCam((e.clientX - r.left - PAD) / sx - v.width / 2);
            else v.manualCam = v.clampCam((e.clientY - r.top - PAD) / sy - v.height / 2);
            v.animate();
        };
        this.canvas.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            this.dragging = true;
            try {
                this.canvas.setPointerCapture(e.pointerId);
            } catch {
                // No capture: the drag works while the pointer is over the picture.
            }
            go(e);
        });
        this.canvas.addEventListener("pointermove", (e) => {
            if (this.dragging) go(e);
        });
        const end = () => { this.dragging = false; };
        this.canvas.addEventListener("pointerup", end);
        this.canvas.addEventListener("pointercancel", end);
    }
}
