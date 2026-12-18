// Sounds of the games: a short click for a wrong key (setting "Wrong note
// sound") and a piano for the on-screen keyboard ("Keyboard sound").
//
// The piano plays recorded samples (sounds/piano, Salamander Grand Piano,
// CC BY 3.0): one every minor third, the notes between them pitch-shifted.
// The samples load when the page opens. Until then, a piano-like synth plays
// a key of the on-screen keyboard. playNotes() waits for its samples.
//
// Browsers start audio only after a click or a key press on the page; a MIDI
// key does not count. So the AudioContext starts on the first pointer or
// keyboard event, and the sounds are silent until then. A click on the
// on-screen keyboard is such an event, so its notes play at once.

let ctx = null;
let out = null;     // the bus every sound goes to: a compressor, so chords do not clip

function unlock() {
    if (!ctx) {
        ctx = new AudioContext();
        out = ctx.createDynamicsCompressor();
        out.threshold.value = -14;
        out.knee.value = 12;
        out.ratio.value = 4;
        out.attack.value = 0.003;
        out.release.value = 0.25;
        out.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
}

// ---- samples ----

const SAMPLE_NAMES = ["A0", "C1", "Ds1", "Fs1", "A1", "C2", "Ds2", "Fs2", "A2", "C3", "Ds3", "Fs3",
    "A3", "C4", "Ds4", "Fs4", "A4", "C5", "Ds5", "Fs5", "A5", "C6", "Ds6", "Fs6", "A6", "C7", "Ds7",
    "Fs7", "A7", "C8"];
const SAMPLE_LO = 21;          // A0; the next sample is a minor third (3 semitones) higher
const SAMPLE_GAIN = 0.9;
const SAMPLE_DAMP_TAU = 0.08;  // seconds: the damper after a key release
const samples = new Map();     // midi of the recorded note -> AudioBuffer

const SAMPLE_WAIT_MS = 3000;   // playNotes() waits this long for its samples at most

// The files download and decode at once. An OfflineAudioContext decodes
// without a click on the page; its buffers play in any AudioContext.
// loaded[i]: a promise of sample i, or of null when it does not load.
const decoder = new OfflineAudioContext(1, 1, 44100);
const loaded = SAMPLE_NAMES.map((name, i) =>
    fetch(new URL(`../sounds/piano/${name}.mp3`, import.meta.url))
        .then((r) => r.arrayBuffer())
        .then((data) => decoder.decodeAudioData(data))
        .then((buffer) => {
            const mono = shorten(buffer);
            samples.set(SAMPLE_LO + 3 * i, mono);
            return mono;
        })
        .catch(() => null));   // the synth plays this note

// A sample in mono, at most SAMPLE_MAX seconds, the last SAMPLE_FADE seconds
// faded out. The recordings ring up to 25 s: whole and in stereo they would
// take about 160 MB of memory.
const SAMPLE_MAX = 6;
const SAMPLE_FADE = 1.5;

function shorten(buffer) {
    const rate = buffer.sampleRate;
    const length = Math.min(buffer.length, Math.round(SAMPLE_MAX * rate));
    const mono = new AudioBuffer({ numberOfChannels: 1, length, sampleRate: rate });
    const dst = mono.getChannelData(0);
    const chans = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
    const trimmed = length < buffer.length;
    const fadeFrom = length - Math.round(SAMPLE_FADE * rate);
    for (let i = 0; i < length; i++) {
        let v = 0;
        for (const ch of chans) v += ch[i];
        v /= chans.length;
        if (trimmed && i > fadeFrom) v *= (length - i) / (length - fadeFrom);
        dst[i] = v;
    }
    return mono;
}

// The index of the recorded note nearest to midi.
const sampleIndex = (midi) => Math.max(0, Math.min(SAMPLE_NAMES.length - 1, Math.round((midi - SAMPLE_LO) / 3)));

// The recorded note nearest to midi, or null while it is not loaded.
function sampleFor(midi) {
    const root = SAMPLE_LO + 3 * sampleIndex(midi);
    const buffer = samples.get(root);
    return buffer ? { buffer, root } : null;
}

function startSample({ buffer, root }, midi, t) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 2 ** ((midi - root) / 12);
    const gain = ctx.createGain();
    gain.gain.value = SAMPLE_GAIN;
    src.connect(gain).connect(out);
    src.start(t);
    return { gain, sources: [src], tau: SAMPLE_DAMP_TAU };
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
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + LENGTH + 0.01);
}

// A metronome click `delay` seconds from now (at least 0); accent: the first
// beat of a measure, higher. Silent until the page gets a click or a key press.
export function metronomeClick(delay, accent = false) {
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime + Math.max(0, delay);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(accent ? 1760 : 1320, t);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(accent ? 0.16 : 0.1, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.05);
}

// ---- piano-like synth, until the samples are loaded ----
//
// A note is a sum of partials, slightly sharp as on a stiff string. Each
// partial falls in two stages: fast right after the hammer, then a long tail
// (shorter for higher notes and higher partials). A low-pass filter makes the
// note darker as it sounds, a short noise burst is the hammer, and a key
// release damps the note.

const VOICE_PEAK = 0.22;       // gain of a note's loudest moment
const MAX_PARTIALS = 10;
const TOP_FREQ = 9000;         // no partials above this (Hz)
const PROMPT = 0.35;           // the level the fast stage falls to, of the peak
const PROMPT_TAU = 0.09;       // seconds: the fast stage
const DAMP_TAU = 0.07;         // seconds: the damper after a key release
const MAX_VOICES = 24;

const voices = new Map();      // midi -> voice
let noise = null;              // a short white noise buffer for the hammer

const freqOf = (midi) => 440 * 2 ** ((midi - 69) / 12);

// The long tail: about 8 s at C2, 3 s at C4, 1.2 s at C6 (time to -60 dB).
const tailOf = (midi) => Math.min(9, Math.max(0.8, 8 * 2 ** (-(midi - 36) / 18)));

function hammerNoise() {
    if (!noise) {
        noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.05), ctx.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return noise;
}

function startVoice(midi, t) {
    const f0 = freqOf(midi);
    const tail = tailOf(midi);
    const voice = { gain: ctx.createGain(), sources: [], tau: DAMP_TAU };
    voice.gain.gain.value = 1;

    // Brightness: bright at the hammer, darker as the note sounds.
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.5;
    filter.frequency.setValueAtTime(Math.min(16000, f0 * 14), t);
    filter.frequency.setTargetAtTime(Math.min(12000, f0 * 4 + 300), t + 0.01, 0.35);
    filter.connect(voice.gain).connect(out);

    // Inharmonicity: stronger for higher notes.
    const B = 0.00008 * 2 ** ((midi - 48) / 24);
    // Low notes have more upper partials; high notes are nearly pure.
    const tilt = 1.1 + Math.max(0, (midi - 48) / 36);
    const level = VOICE_PEAK * (midi < 48 ? 1 : 1 - (midi - 48) / 140);

    for (let n = 1; n <= MAX_PARTIALS; n++) {
        const f = n * f0 * Math.sqrt(1 + B * n * n);
        if (f > TOP_FREQ) break;
        const amp = level / n ** tilt;
        const partTail = tail / (1 + 0.7 * (n - 1));
        // The fundamental and the second partial have a second, slightly
        // detuned string: a slow beat as on a real piano.
        const detunes = n <= 2 ? [-1.5, 1.5] : [0];
        for (const cents of detunes) {
            const osc = ctx.createOscillator();
            osc.frequency.value = f;
            osc.detune.value = cents;
            const g = ctx.createGain();
            const a = amp / detunes.length;
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(a, t + 0.004);
            g.gain.setTargetAtTime(a * PROMPT, t + 0.004, PROMPT_TAU / (1 + 0.15 * n));
            g.gain.setTargetAtTime(0, t + 0.25, partTail / 6.9);
            osc.connect(g).connect(filter);
            osc.start(t);
            voice.sources.push(osc);
        }
    }

    // The hammer: a short burst of filtered noise.
    const hit = ctx.createBufferSource();
    hit.buffer = hammerNoise();
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = Math.min(5000, f0 * 5);
    band.Q.value = 1.2;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0, t);
    hg.gain.linearRampToValueAtTime(level * 0.35, t + 0.001);
    hg.gain.setTargetAtTime(0, t + 0.002, 0.008);
    hit.connect(band).connect(hg).connect(out);
    hit.start(t);
    hit.stop(t + 0.05);

    // Every source stops once the tail is silent.
    for (const s of voice.sources) s.stop(t + tail + 0.5);
    return voice;
}

function damp(voice, t) {
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
    voice.gain.gain.setTargetAtTime(0, t, voice.tau);
    for (const s of voice.sources) {
        try { s.stop(t + 8 * voice.tau); } catch { /* already stopped */ }
    }
}

export function noteOn(midi) {
    unlock();
    noteOff(midi);
    if (voices.size >= MAX_VOICES) {
        const [oldest] = voices.keys();
        noteOff(oldest);
    }
    const t = ctx.currentTime;
    const sample = sampleFor(midi);
    voices.set(midi, sample ? startSample(sample, midi, t) : startVoice(midi, t));
}

export function noteOff(midi) {
    const v = voices.get(midi);
    if (!v) return;
    voices.delete(midi);
    damp(v, ctx.currentTime);
}

// True when sounds can play now (after a click or a key press on the page).
export function audioRunning() {
    return ctx?.state === "running";
}

// Notes that play by themselves, e.g. a task of a game: [{midi, delay,
// length}]. Each starts `delay` seconds after the first and is damped after
// `length` seconds. They play also with the setting "Keyboard sound" off.
// They wait until their samples are loaded (SAMPLE_WAIT_MS at most), so one
// note never sounds as a sample and the next as the synth. A new call damps
// the notes of the call before it and cancels them if they still wait, so
// two calls never sound over each other. Silent until the page gets a click
// or a key press; a click that calls it is such an event.
let playing = { voices: [], cancelled: false };   // the notes of the last call

export function playNotes(notes) {
    unlock();
    playing.cancelled = true;
    for (const voice of playing.voices) damp(voice, ctx.currentTime);
    const mine = { voices: [], cancelled: false };
    playing = mine;
    const ready = Promise.all(notes.map((n) => loaded[sampleIndex(n.midi)]));
    const timeout = new Promise((resolve) => setTimeout(resolve, SAMPLE_WAIT_MS));
    return Promise.race([ready, timeout]).then(() => {
        if (mine.cancelled) return;
        const t0 = ctx.currentTime;
        for (const { midi, delay = 0, length = 1 } of notes) {
            const t = t0 + delay;
            const sample = sampleFor(midi);
            const voice = sample ? startSample(sample, midi, t) : startVoice(midi, t);
            damp(voice, t + length);
            mine.voices.push(voice);
        }
    });
}
