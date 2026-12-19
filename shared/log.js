// The practice log: every attempt of every game, with every key, for later
// analysis. Raw data only: no sums, no averages. Periods, accuracy and weak
// points are queries over the log.
//
// Two binary tables, little-endian, packed rows, plus text dictionaries:
//
// attempts (24 bytes a row): one task of a game (a note, an interval, a
// chord, a scale, a line, a run through a song part).
//   start_s    u32  seconds since EPOCH
//   start_ms   u16  milliseconds of start_s (0..999)
//   duration   u32  ms from the start to the end
//   first_key  u32  the row of the first key in keys
//   key_count  u16  the number of key rows of the attempt
//   game       u8   GAME_CODES
//   outcome    u8   bit 0: no miss and no early key (right at the first try)
//                   bits 1-2: STATUS (done, skipped, aborted)
//                   bit 3: a setting changed during the attempt
//   config     u16  the row in the dictionary "configs": {settings (the
//                   game's), shared (the shared settings that change play),
//                   device (the MIDI input name), rules (the game's timing
//                   constants), tz (the minutes of UTC offset)}
//   item       u32  the row in the dictionary "items" (what the task was)
//
// keys (9 bytes a row): one key event of an attempt.
//   dt         u32  ms from the start of the attempt
//   moment     u16  songs: the place in the play order; sight reading: the
//                   note of the line; else NO_MOMENT
//   midi       u8   the note; for an answer row: the index of the answer
//   velocity   u8   0: the key goes up
//   flags      u8   bit 0: the on-screen keyboard
//                   bits 1-3: JUDGE
//                   bit 4: an answer (a click on an answer button), not a
//                          key; midi 255 (CUE): the game played the task
//                   bit 5: a note the player did not play (velocity 0);
//                          dt: the time the note was due
//                   bit 6: a control change: midi = the controller (64
//                          sustain, 66 sostenuto, 67 soft), velocity = value
//
// Dictionaries: items (text), configs (JSON text), songs (hash -> name and
// the number of measures). An item of Songs: "<hash>:<first>-<last>:<hands>"
// (measures from 1); its moments count in the play order of that part with
// those hands (repeats unfolded).
// An item text is short and game specific, e.g. "treble:M3+C4".
// plans (item -> JSON): what the item asks to play, where the item alone does
// not say it: Songs [[measure number, quarters from the part start,
// [[midi, staff, finger]...]]...] per moment; Scales [{rh, lh: [midi, finger]}]
// per step; Chords {clef, midis}. songFiles (hash -> the MusicXML file,
// gzip, base64), so a song item stays readable without the file.
// marks: {time (ms since 1970), kind ("lesson"), text}.
//
// An attempt's start: the first key, the task on screen, or for a tempo run
// in Songs the time of the part's start in the run's time (so the due time
// of moment i is start + quarters / tempo).
//
// Storage: IndexedDB, the tables as chunks of ArrayBuffer. Keys come from
// shared/ui.js (MIDI and on-screen keyboard) through key(), before the game
// sees them; the game opens and closes attempts and judges keys.

import * as settings from "./settings.js";
import { INTERVALS } from "./intervals.js";

export const EPOCH = Date.UTC(2026, 0, 1);
export const FORMAT_VERSION = 2;
// Never change or reuse a code: the log keeps them.
export const GAME_CODES = {
    "note-trainer": 1, "sight-reading": 2, "scales": 3, "chords": 4,
    "intervals": 5, "ear-training": 6, "songs": 7,
};
export const STATUS = { done: 0, skipped: 1, aborted: 2 };
export const JUDGE = { none: 0, hit: 1, miss: 2, early: 3, late: 4, extra: 5 };
export const NO_MOMENT = 0xFFFF;
export const ATTEMPT_BYTES = 24;
export const KEY_BYTES = 9;
const FLAG_SCREEN = 1;
const FLAG_ANSWER = 16;
const FLAG_UNPLAYED = 32;
const FLAG_CONTROL = 64;
const CONTROLS = new Set([64, 66, 67]);
const CONTROL_STEP = 8;          // a smaller pedal move is not kept (64 crossings are)
// Shared settings that change what the player sees or hears.
const SHARED_KEYS = ["names", "keyLabels", "onScreenKeyboard", "keyboardSize", "keyboardSound", "wrongSound", "language"];
const CHUNK = 65520;             // bytes in a chunk: whole rows of both tables
const DB_NAME = "piano-games-log";
const DB_VERSION = 1;
const ORPHAN_MS = 1000;          // a key this recent can start the next attempt

let current = null;              // the open attempt
const listeners = new Set();     // onAttempt callbacks
const loaded = new Map();        // game -> Promise of its attempt summaries
const seen = new Set();          // summary ids, so a summary counts once
let closing = null;              // an ended attempt that waits for its keys to go up
const CLOSE_MS = 15000;          // the longest wait for those keys
let lastEnded = null;            // the attempt that ended last (begin can take keys from it)
let device = null;               // the MIDI input name
const controlLast = new Map();   // controller -> the last value kept
let orphan = null;               // the last key outside an attempt
let queue = [];                  // ended attempts not yet in the database
let flushing = null;
let dbPromise = null;

// ---- the attempt in play ----

// Opens an attempt of game for item (text). gameSettings: the game's
// settings object (kept by reference: a change before the end sets bit 3).
// An open attempt ends as aborted.
// opts.adoptKey: the key that started the attempt came just before (e.g. a
//   run that starts with the first key): it becomes the first key, and its
//   time the start.
// opts.at: the start (performance.now() time), e.g. the part's start in a
//   tempo run. opts.carry: the keys of the attempt that just ended from
//   opts.at on belong to this one.
// opts.plan: what the item asks to play (see plans above), kept once per item.
// opts.rules: the game's timing constants.
export function begin(game, item, gameSettings, opts = {}) {
    if (current) end({ status: "aborted" });
    const now = performance.now();
    let perfStart = opts.at ?? now;
    const keys = [];
    if (opts.adoptKey && orphan && now - orphan.time < ORPHAN_MS) {
        if (opts.at === undefined) perfStart = orphan.time;
        keys.push(orphan.row);
    }
    orphan = null;
    if (opts.carry && lastEnded && opts.at !== undefined) {
        const moved = lastEnded.keys.filter((k) => k.time >= opts.at && !(k.flags & FLAG_UNPLAYED));
        if (moved.length) {
            lastEnded.keys = lastEnded.keys.filter((k) => !moved.includes(k));
            lastEnded.duration = Math.max(0, Math.round(opts.at - lastEnded.perfStart));
            lastEnded.ok = isOk(lastEnded.keys);
            keys.unshift(...moved);
            if (closing?.attempt === lastEnded) {
                for (const k of moved) closing.held.delete(k.midi);
                if (!closing.held.size) finishClosing();
            }
        }
    }
    for (const k of keys) k.dt = Math.max(0, Math.round(k.time - perfStart));
    const config = { settings: gameSettings, shared: shared(game), device, rules: opts.rules ?? null, tz: -new Date().getTimezoneOffset() };
    current = {
        game, item: String(item), config: stableJson(config), settingsRef: gameSettings,
        settingsJson: stableJson(gameSettings), sharedJson: stableJson(config.shared),
        plan: opts.plan === undefined ? null : stableJson(opts.plan),
        wall: Date.now() - (now - perfStart), perfStart, keys,
    };
}

function shared(game) {
    const v = settings.effective(game);
    return Object.fromEntries(SHARED_KEYS.map((k) => [k, v[k] ?? null]));
}

const isOk = (keys) => !keys.some((k) => k.judge === JUDGE.miss || k.judge === JUDGE.early);

// The MIDI input in use (shared/ui.js).
export function setDevice(name) {
    device = name ?? null;
}

// Ends the open attempt. status: "done", "skipped" or "aborted".
export function end({ status = "done" } = {}) {
    const a = current;
    if (!a) return;
    current = null;
    const now = performance.now();
    const changed = stableJson(a.settingsRef) !== a.settingsJson || stableJson(shared(a.game)) !== a.sharedJson;
    const done = { ...a, duration: Math.max(0, Math.round(now - a.perfStart)), ok: isOk(a.keys), changed, status: STATUS[status] ?? 0 };
    lastEnded = done;
    // Keys still down: their release belongs to this attempt.
    const held = new Set();
    for (const k of a.keys) {
        if (k.flags & (FLAG_ANSWER | FLAG_UNPLAYED | FLAG_CONTROL)) continue;
        if (k.velocity > 0) held.add(k.midi);
        else held.delete(k.midi);
    }
    finishClosing();
    if (!held.size) {
        queue.push(done);
        scheduleFlush();
        return;
    }
    // A key the next attempt takes (begin with carry) must not wait here.
    closing = { attempt: done, held, timer: setTimeout(finishClosing, CLOSE_MS) };
}

function finishClosing() {
    if (!closing) return;
    clearTimeout(closing.timer);
    if (lastEnded === closing.attempt) lastEnded = null;
    queue.push(closing.attempt);
    closing = null;
    scheduleFlush();
}

export function inAttempt() {
    return current !== null;
}

// A key event from MIDI or the on-screen keyboard (shared/ui.js).
// time: performance.now() of the event.
export function key(midi, on, time = performance.now(), velocity = 0, screen = false) {
    const row = {
        dt: 0, moment: NO_MOMENT, midi,
        velocity: on ? Math.max(1, velocity || 64) : 0,
        flags: screen ? FLAG_SCREEN : 0, judge: JUDGE.none, time,
    };
    if (!on && current && isDown(current, midi)) {
        row.dt = Math.max(0, Math.round(time - current.perfStart));
        current.keys.push(row);
        return;
    }
    if (!on && closing?.held.has(midi)) {
        const a = closing.attempt;
        row.dt = Math.max(0, Math.round(time - a.perfStart));
        a.keys.push(row);
        closing.held.delete(midi);
        if (!closing.held.size) finishClosing();
        return;
    }
    if (!current) {
        if (on) orphan = { time, row };
        return;
    }
    row.dt = Math.max(0, Math.round(time - current.perfStart));
    current.keys.push(row);
}

// A key of midi is down in attempt a: its last press has no release after it.
function isDown(a, midi) {
    for (let i = a.keys.length - 1; i >= 0; i--) {
        const k = a.keys[i];
        if (k.midi !== midi || (k.flags & (FLAG_ANSWER | FLAG_UNPLAYED | FLAG_CONTROL))) continue;
        return k.velocity > 0;
    }
    return false;
}

// A control change (pedals) from MIDI. Small moves of a pedal are not kept,
// a move across the middle (64) always is.
export function control(cc, value, time = performance.now()) {
    if (!CONTROLS.has(cc)) return;
    const last = controlLast.get(cc) ?? 0;
    if (Math.abs(value - last) < CONTROL_STEP && (value >= 64) === (last >= 64)) return;
    // The pedal's state counts outside attempts too, so its next move compares right.
    controlLast.set(cc, value);
    if (!current) return;
    current.keys.push({
        dt: Math.max(0, Math.round(time - current.perfStart)), moment: NO_MOMENT, midi: cc, velocity: value & 0x7F,
        flags: FLAG_CONTROL, judge: JUDGE.none, time,
    });
}

// The game's verdict on the last press of midi in the attempt. moment: the
// place in the song or line, or undefined.
export function judge(midi, verdict, moment) {
    if (!current) return;
    for (let i = current.keys.length - 1; i >= 0; i--) {
        const k = current.keys[i];
        if (k.midi === midi && k.velocity > 0 && !(k.flags & (FLAG_ANSWER | FLAG_UNPLAYED | FLAG_CONTROL))) {
            k.judge = JUDGE[verdict] ?? JUDGE.none;
            if (moment !== undefined) k.moment = moment;
            return;
        }
    }
}

// A click on answer index (e.g. an interval name), with the verdict.
export function answer(index, verdict) {
    if (!current) return;
    const time = performance.now();
    current.keys.push({
        dt: Math.max(0, Math.round(time - current.perfStart)), moment: NO_MOMENT, midi: index, velocity: 0,
        flags: FLAG_ANSWER, judge: JUDGE[verdict] ?? JUDGE.none, time,
    });
}

// The game played the task (ear training): an answer row with index CUE.
export const CUE = 255;
export function cue() {
    answer(CUE, "none");
}

// A note the player did not play in time (tempo mode): a miss with no key.
// time: when the note was due.
export function unplayed(midi, moment, time = performance.now()) {
    if (!current) return;
    current.keys.push({
        dt: Math.max(0, Math.round(time - current.perfStart)), moment, midi, velocity: 0,
        flags: FLAG_UNPLAYED, judge: JUDGE.miss, time,
    });
}

// A song file: hash (text) -> name and the number of measures. Items of
// songs name the song by its hash.
// text: the file, kept once per hash (gzip, base64).
const songsSeen = new Set();
export async function song(hash, name, measures, text = null) {
    if (songsSeen.has(hash)) return;
    songsSeen.add(hash);
    const file = text === null ? null : await gzipBase64(text).catch(() => null);
    queue.push({ song: { hash, name, measures, file } });
    scheduleFlush();
}

async function gzipBase64(text) {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

// A mark in time, e.g. kind "lesson" with the lesson date as text.
export function mark(kind, text = "") {
    queue.push({ mark: { time: Date.now(), kind, text } });
    scheduleFlush();
}

// A short hash of a text: the first 16 hex digits of its SHA-256.
export async function hashText(text) {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// A spelled pitch (spelling.js) as item text: C4, F#4, Bb3, Fx5, Ebb2.
export function pitchText(sp) {
    const acc = { [-2]: "bb", [-1]: "b", 0: "", 1: "#", 2: "x" }[sp.acc] ?? "";
    return "CDEFGAB"[sp.letter] + acc + sp.octave;
}

export const INTERVAL_CODE = {
    "minor second": "m2", "major second": "M2", "minor third": "m3", "major third": "M3",
    "perfect fourth": "P4", "tritone": "TT", "perfect fifth": "P5", "minor sixth": "m6",
    "major sixth": "M6", "minor seventh": "m7", "major seventh": "M7", "octave": "P8",
};

// An interval task (intervals.js) as item text: treble:M3+C4 (up from C4),
// bass:P5-G3 (down from G3).
export function intervalText(task) {
    return `${task.clef}:${INTERVAL_CODE[task.interval.name] ?? task.interval.name}${task.up ? "+" : "-"}${pitchText(task.from.sp)}`;
}

// Objects as JSON with sorted keys, so equal settings give equal text.
function stableJson(v) {
    if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
    if (Array.isArray(v)) return "[" + v.map(stableJson).join(",") + "]";
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stableJson(v[k])).join(",") + "}";
}

// A page that goes away ends its attempt.
if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => {
        if (current) end({ status: "aborted" });
        finishClosing();
    });
}

// ---- summaries: one small record per attempt, for the counters ----

// {game, item, settings (the game's), plan (JSON text or null), start (ms
// since 1970), duration, ok, status ("done" ...), hits (keys judged hit, no
// answers), misses (the moments of misses and early keys, a moment once per
// miss)}.
function summaryOf(a) {
    const hits = a.keys.filter((k) => k.judge === JUDGE.hit && !(k.flags & FLAG_ANSWER)).length;
    const misses = a.keys.filter((k) => k.judge === JUDGE.miss || k.judge === JUDGE.early).map((k) => k.moment);
    return {
        game: a.game, item: a.item, settings: JSON.parse(a.settingsJson), plan: a.plan,
        start: Math.round(a.wall), duration: a.duration, ok: a.ok, status: statusName(a.status), hits, misses,
    };
}

const statusName = (code) => Object.keys(STATUS).find((k) => STATUS[k] === code) ?? "done";
const summaryId = (x) => `${x.game}|${x.start}`;

function publish(x) {
    if (seen.has(summaryId(x))) return;
    seen.add(summaryId(x));
    const list = loaded.get(x.game);
    if (list) list.then((l) => l.push(x));
    for (const cb of listeners) cb(x);
}

// cb(summary) after each attempt that ends on this page.
export function onAttempt(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
}

// The summaries of every attempt of game in the log, oldest first, and of
// the attempts this page ends later on (the list grows).
export function history(game) {
    if (!loaded.has(game)) {
        loaded.set(game, readAll().then((all) => {
            const a = new DataView(all.attempts);
            const k = new DataView(all.keys);
            const code = GAME_CODES[game];
            const out = [];
            for (let i = 0; i < all.counts.attempts; i++) {
                const o = i * ATTEMPT_BYTES;
                if (a.getUint8(o + 16) !== code) continue;
                const first = a.getUint32(o + 10, true);
                const n = a.getUint16(o + 14, true);
                let hits = 0;
                const misses = [];
                for (let j = first; j < first + n; j++) {
                    const f = k.getUint8(j * KEY_BYTES + 8);
                    const v = (f >> 1) & 7;
                    if (v === JUDGE.hit && !(f & FLAG_ANSWER)) hits++;
                    if (v === JUDGE.miss || v === JUDGE.early) misses.push(k.getUint16(j * KEY_BYTES + 4, true));
                }
                const outcome = a.getUint8(o + 17);
                const item = all.items[a.getUint32(o + 20, true)];
                let config = {};
                try {
                    config = JSON.parse(all.configs[a.getUint16(o + 18, true)]);
                } catch {
                    // An unreadable config: no settings.
                }
                const x = {
                    game, item, settings: config.settings ?? config, plan: all.plans[item] ?? null,
                    start: EPOCH + a.getUint32(o, true) * 1000 + a.getUint16(o + 4, true),
                    duration: a.getUint32(o + 6, true), ok: (outcome & 1) === 1, status: statusName((outcome >> 1) & 3), hits, misses,
                };
                if (seen.has(summaryId(x))) continue;
                seen.add(summaryId(x));
                out.push(x);
            }
            return out;
        }).catch(() => []));
    }
    return loaded.get(game);
}

// ---- the database ----

function req(r) {
    return new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

function db() {
    if (!dbPromise) {
        const r = indexedDB.open(DB_NAME, DB_VERSION);
        r.onupgradeneeded = () => {
            const d = r.result;
            d.createObjectStore("meta");
            d.createObjectStore("dict", { keyPath: "id" });
            d.createObjectStore("attempts");
            d.createObjectStore("keys");
        };
        dbPromise = req(r);
        // Ask the browser not to remove the log when the disk gets full.
        navigator.storage?.persist?.().catch(() => {});
    }
    return dbPromise;
}

function scheduleFlush() {
    if (!flushing) flushing = Promise.resolve().then(flush).finally(() => { flushing = null; if (queue.length) scheduleFlush(); });
}

async function flush() {
    const batch = queue;
    queue = [];
    if (!batch.length) return;
    const d = await db();
    const tx = d.transaction(["meta", "dict", "attempts", "keys"], "readwrite");
    const meta = tx.objectStore("meta");
    const dict = tx.objectStore("dict");
    const counts = { attempts: 0, keys: 0, items: 0, configs: 0, songs: 0, plans: 0, marks: 0, ...(await req(meta.get("counts"))) };

    // Dictionary rows: the index of text in kind, added when new.
    const cache = new Map();
    const index = async (kind, text, extra = {}) => {
        const id = kind + "|" + text;
        if (cache.has(id)) return cache.get(id);
        let rec = await req(dict.get(id));
        if (!rec) {
            rec = { id, kind, text, index: counts[kind]++, ...extra };
            dict.put(rec);
        }
        cache.set(id, rec.index);
        return rec.index;
    };

    const aRows = [];
    const kRows = [];
    for (const e of batch) {
        if (e.song) {
            await index("songs", e.song.hash, { name: e.song.name, measures: e.song.measures, file: e.song.file });
            continue;
        }
        if (e.mark) {
            await index("marks", `${e.mark.time}|${e.mark.kind}`, { time: e.mark.time, markKind: e.mark.kind, markText: e.mark.text });
            continue;
        }
        if (lastEnded === e) lastEnded = null;
        publish(summaryOf(e));
        if (e.plan !== null) await index("plans", e.item, { plan: e.plan });
        const keys = e.keys.slice(0, 0xFFFF);
        const a = new DataView(new ArrayBuffer(ATTEMPT_BYTES));
        const rel = Math.max(0, Math.round(e.wall - EPOCH));
        a.setUint32(0, Math.floor(rel / 1000), true);
        a.setUint16(4, rel % 1000, true);
        a.setUint32(6, Math.min(e.duration, 0xFFFFFFFF), true);
        a.setUint32(10, counts.keys + kRows.length, true);
        a.setUint16(14, keys.length, true);
        a.setUint8(16, GAME_CODES[e.game] ?? 0);
        a.setUint8(17, (e.ok ? 1 : 0) | (e.status << 1) | (e.changed ? 8 : 0));
        a.setUint16(18, Math.min(await index("configs", e.config), 0xFFFF), true);
        a.setUint32(20, await index("items", e.item), true);
        aRows.push(new Uint8Array(a.buffer));
        for (const k of keys) {
            const v = new DataView(new ArrayBuffer(KEY_BYTES));
            v.setUint32(0, Math.min(Math.max(0, Math.round(k.time - e.perfStart)), 0xFFFFFFFF), true);
            v.setUint16(4, k.moment, true);
            v.setUint8(6, k.midi & 0xFF);
            v.setUint8(7, k.velocity & 0x7F);
            v.setUint8(8, k.flags | (k.judge << 1));
            kRows.push(new Uint8Array(v.buffer));
        }
    }
    await append(tx.objectStore("attempts"), counts.attempts, ATTEMPT_BYTES, aRows);
    await append(tx.objectStore("keys"), counts.keys, KEY_BYTES, kRows);
    counts.attempts += aRows.length;
    counts.keys += kRows.length;
    meta.put(counts, "counts");
    await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
    });
}

// Appends rows to a chunked table that holds `count` rows.
async function append(store, count, size, rows) {
    const per = Math.floor(CHUNK / size);
    let n = count;
    let i = 0;
    while (i < rows.length) {
        const c = Math.floor(n / per);
        const used = n - c * per;
        const take = Math.min(per - used, rows.length - i);
        const old = used ? new Uint8Array(await req(store.get(c))) : new Uint8Array(0);
        const buf = new Uint8Array((used + take) * size);
        buf.set(old.subarray(0, used * size));
        for (let j = 0; j < take; j++) buf.set(rows[i + j], (used + j) * size);
        store.put(buf.buffer, c);
        n += take;
        i += take;
    }
}

// ---- reading ----

// The whole log: {counts, attempts: ArrayBuffer, keys: ArrayBuffer,
// items: [text], configs: [text], songs: [{hash, name, measures}]}.
export async function readAll() {
    await flushing;
    const d = await db();
    const tx = d.transaction(["meta", "dict", "attempts", "keys"], "readonly");
    const counts = { attempts: 0, keys: 0, items: 0, configs: 0, songs: 0, plans: 0, marks: 0, ...(await req(tx.objectStore("meta").get("counts"))) };
    const table = async (name, rows, size) => {
        const chunks = await req(tx.objectStore(name).getAll());
        const out = new Uint8Array(rows * size);
        let o = 0;
        for (const c of chunks) {
            out.set(new Uint8Array(c), o);
            o += c.byteLength;
        }
        return out.buffer;
    };
    const attempts = await table("attempts", counts.attempts, ATTEMPT_BYTES);
    const keys = await table("keys", counts.keys, KEY_BYTES);
    const dicts = { items: [], configs: [], songs: [], plans: {}, marks: [] };
    for (const r of await req(tx.objectStore("dict").getAll())) {
        if (r.kind === "songs") dicts.songs[r.index] = { hash: r.text, name: r.name, measures: r.measures, file: r.file ?? null };
        else if (r.kind === "plans") dicts.plans[r.text] = r.plan;
        else if (r.kind === "marks") dicts.marks[r.index] = { time: r.time, kind: r.markKind, text: r.markText };
        else dicts[r.kind][r.index] = r.text;
    }
    return { counts, attempts, keys, ...dicts };
}

// The log as one file: "PGLOG1\n", a u32 header length, the header (JSON:
// version, epoch, codes, layouts, dictionaries, row counts), then the
// attempts table, then the keys table.
export async function exportBlob() {
    const all = await readAll();
    const header = new TextEncoder().encode(JSON.stringify({
        version: FORMAT_VERSION,
        epoch: new Date(EPOCH).toISOString(),
        games: GAME_CODES, status: STATUS, judge: JUDGE, noMoment: NO_MOMENT,
        attempts: all.counts.attempts, keys: all.counts.keys,
        attemptLayout: [["start_s", "u4"], ["start_ms", "u2"], ["duration", "u4"], ["first_key", "u4"], ["key_count", "u2"],
            ["game", "u1"], ["outcome", "u1"], ["config", "u2"], ["item", "u4"]],
        keyLayout: [["dt", "u4"], ["moment", "u2"], ["midi", "u1"], ["velocity", "u1"], ["flags", "u1"]],
        items: all.items, configs: all.configs, songs: all.songs, plans: all.plans, marks: all.marks,
        answers: { "ear-training": INTERVALS.map((i) => i.name) }, cue: CUE,
    }));
    const len = new DataView(new ArrayBuffer(4));
    len.setUint32(0, header.length, true);
    return new Blob([new TextEncoder().encode("PGLOG1\n"), len.buffer, header, all.attempts, all.keys], { type: "application/octet-stream" });
}

// Saves the export as a file.
export async function download() {
    const url = URL.createObjectURL(await exportBlob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `piano-games-log-${new Date().toISOString().slice(0, 10)}.pglog`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Waits until every ended attempt is in the database (for tests).
export async function settled() {
    finishClosing();
    while (flushing || queue.length) {
        if (!flushing) scheduleFlush();
        await flushing;
    }
}
