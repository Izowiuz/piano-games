// Sounds of the games: a short click for a wrong key (setting "Wrong note
// sound") and a simple synth for the on-screen keyboard ("Keyboard sound").
//
// Browsers start audio only after a click or a key press on the page; a MIDI
// key does not count. So the AudioContext starts on the first pointer or
// keyboard event, and the sounds are silent until then. A click on the
// on-screen keyboard is such an event, so its notes play at once.

let ctx = null;

function unlock() {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") ctx.resume();
}

for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, unlock, { capture: true });
}

const LENGTH = 0.06;   // seconds
const PEAK = 0.12;     // gain

export function wrongClick() {
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(140, t + LENGTH);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(PEAK, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + LENGTH);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + LENGTH + 0.01);
}

// ---- synth for the on-screen keyboard ----

const voices = new Map();   // midi -> {osc, gain}
const SYNTH_PEAK = 0.16;
const SYNTH_SUSTAIN = 0.07;
const SYNTH_RELEASE = 0.18; // seconds

export function noteOn(midi) {
    unlock();
    if (ctx.state !== "running" && ctx.state !== "suspended") return;
    noteOff(midi);
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(440 * 2 ** ((midi - 69) / 12), t);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(SYNTH_PEAK, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(SYNTH_SUSTAIN, t + 0.5);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    voices.set(midi, { osc, gain });
}

export function noteOff(midi) {
    const v = voices.get(midi);
    if (!v) return;
    voices.delete(midi);
    const t = ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(Math.max(v.gain.gain.value, 0.0001), t);
    v.gain.gain.exponentialRampToValueAtTime(0.0001, t + SYNTH_RELEASE);
    v.osc.stop(t + SYNTH_RELEASE + 0.02);
}
