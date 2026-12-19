import { t, localize } from "../../shared/i18n.js";
import { useAppearance, effective } from "../../shared/settings.js";
import { wrongClick, metronomeClick } from "../../shared/sound.js";
import { segmented, namesField, midiField, screenKeyboard, settingsDrawer, statsPanel, sharedField, pageWidthField } from "../../shared/ui.js";
import { record } from "../../shared/history.js";
import * as log from "../../shared/log.js";
import { parseMusicXml, playOrder, ScoreError } from "./musicxml.js";
import { ScoreView } from "./render.js";
import { explain } from "./theory.js";
import { SongProgress } from "./progress.js";

const GAME_ID = "songs";
const STORE_KEY = "songs-v1";
const FILE_KEY = "songs-file-v1";   // the last opened file: {name, text}
const TIME_CAP_MS = 10000;          // longest time one note adds to the playing time

// Tempo mode. Times in quarters. A note counts from EARLY before its time to
// LATE after it; a note not played by then is a miss. The run stops when no
// key is pressed for IDLE_MEASURES measures; the next note of the cursor
// starts it again. A run over a selected part does not stop in silence.
const EARLY = 0.3;
const LATE = 0.35;
const IDLE_MEASURES = 2;
const LOOKAHEAD_S = 0.15;          // metronome clicks are scheduled this far ahead

const DEFAULTS = {
    hands: "both",      // "rh", "lh" or "both"
    fingering: "on",
    first: 0,           // measure indexes of the loop, both included
    last: null,         // null: the last measure
    mode: "wait",       // "wait" or "tempo"
    view: "line",       // "line" or "pages": the score view
    bpm: 80,            // quarters per minute, tempo mode
    metronome: "on",
    countIn: "off",     // "off", "start" (a run from Play) or "lap" (and before each repeat)
};

const HAND_STAFF = { rh: 1, lh: 2 };

function load(key) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? {};
    } catch {
        return {};
    }
}

const saved = load(STORE_KEY);
const settings = { ...DEFAULTS, ...saved.settings };
const stats = { hits: 0, misses: 0, timeSum: 0, ...saved.stats };
const $ = (id) => document.getElementById(id);
const view = new ScoreView([$("staff-upper"), $("staff-lower")], $("score-pages"), { seek, select, hover }, $("minimap"));

// ---- progress from the practice log ----

const progress = new SongProgress(() => showProgress());

// The minimap shades the measures where the recent passes went wrong.
function showProgress() {
    if (!song || !songHash) return;
    view.minimap?.setTrouble(progress.trouble(song, songHash, settings.hands));
}

// ---- the theory card ----

const CARD_DELAY = 200;     // ms of hover before the card shows
const CARD_GAP = 14;        // px from the pointer
let cardTarget = null;
let cardTimer = 0;

const sameTarget = (a, b) => !!a && !!b && a.kind === b.kind && a.note === b.note
    && a.measure === b.measure && a.clef === b.clef && a.side === b.side;

// render.js calls this for each mouse move over the score.
function hover(target, x, y) {
    if (sameTarget(target, cardTarget)) return;
    cardTarget = target;
    clearTimeout(cardTimer);
    $("theory-card").hidden = true;
    if (target) cardTimer = setTimeout(() => showCard(target, x, y), CARD_DELAY);
}

function showCard(target, x, y) {
    const info = song && explain(target, song, effective(GAME_ID).names);
    const card = $("theory-card");
    if (!info) return;
    const title = document.createElement("div");
    title.className = "theory-title" + (info.raise ? " raise" : "");
    title.textContent = info.title;
    card.replaceChildren(title);
    if (info.rows.length) {
        const table = document.createElement("table");
        for (const [label, value] of info.rows) {
            const tr = table.insertRow();
            const th = document.createElement("th");
            th.textContent = label;
            tr.append(th);
            tr.insertCell().textContent = value;
        }
        card.append(table);
    }
    for (const text of info.sentences) {
        const p = document.createElement("p");
        p.textContent = text;
        card.append(p);
    }
    card.hidden = false;
    // Below right of the pointer; flipped when it does not fit.
    const r = card.getBoundingClientRect();
    const left = x + CARD_GAP + r.width > innerWidth ? x - CARD_GAP - r.width : x + CARD_GAP;
    const top = y + CARD_GAP + r.height > innerHeight ? y - CARD_GAP - r.height : y + CARD_GAP;
    card.style.left = Math.max(4, left) + "px";
    card.style.top = Math.max(4, top) + "px";
}

let song = null;
let moments = [];       // [{t, measure, runStart, notes}] in playing order, notes of the hands in play
let pos = 0;            // the moment to play
// Keys of the current moment played since it became current. In wait mode a
// key leaves the set when it is released: a chord counts when all its keys
// are down together.
let pressed = new Set();
let scored = new Set();    // keys of the current moment already counted as hits
const held = new Set();    // keys down now
let lastTime = 0;
let loopLength = 0;     // quarters of one pass through the loop
let order = [];         // [{mi, pt}] the measures of one pass in playing order, pt: play time of the start
// A click on a measure: the notes before the cursor show as played only from
// this measure on, until the next jump back. -1: from the start of the pass.
let playedFrom = -1;
let beats = [];         // [{pt, accent}] metronome beats of one pass
// Tempo mode: null while waiting for the first note. lap: passes through the loop.
let run = null;         // {startPerf, lap, beat, beatLap, lastPress}

function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings, stats }));
}

const staffInPlay = (staff) => settings.hands === "both" || HAND_STAFF[settings.hands] === staff;

function loopRange() {
    const n = song.measures.length;
    const first = Math.min(Math.max(0, settings.first), n - 1);
    const last = settings.last === null ? n - 1 : Math.min(Math.max(first, settings.last), n - 1);
    return { first, last };
}

// ---- the song ----

// Moments: the times where a hand in play starts a note, in playing order
// (repeats unfolded). A tied note goes on. runStart: the first measure played
// since the last jump back; notes from there to the cursor show as played.
function buildMoments() {
    const { first, last } = loopRange();
    const byMeasure = new Map();
    for (const n of song.notes) {
        if (n.rest || n.tieStop || !staffInPlay(n.staff)) continue;
        if (!byMeasure.has(n.measure)) byMeasure.set(n.measure, new Map());
        const map = byMeasure.get(n.measure);
        const key = Math.round(n.start * 1e6);
        if (!map.has(key)) map.set(key, { t: n.start, measure: n.measure, notes: [] });
        map.get(key).notes.push(n);
    }
    moments = [];
    beats = [];
    order = [];
    playedFrom = -1;
    let runStart = first;
    let prev = null;
    let pt = 0;   // play time of the measure start
    for (const mi of playOrder(song.measures, first, last)) {
        if (prev !== null && mi <= prev) runStart = mi;
        prev = mi;
        const ms = song.measures[mi];
        order.push({ mi, pt });
        const list = [...(byMeasure.get(mi)?.values() ?? [])].sort((a, b) => a.t - b.t);
        for (const m of list) moments.push({ ...m, runStart, pt: pt + m.t - ms.start });
        for (let b = 0; b < ms.length - 1e-6; b++) beats.push({ pt: pt + b, accent: b === 0 });
        pt += ms.length;
    }
    loopLength = pt;
    pos = 0;
    clearMoment();
    stopRun();
}

function required(m) {
    return new Set(m.notes.map((n) => n.midi));
}

// The log names a song by the hash of its file.
let songHash = null;

function setSong(s, name, text) {
    song = s;
    songHash = null;
    log.hashText(text).then((h) => {
        if (song !== s) return;
        songHash = h;
        log.song(h, name, s.measures.length, text);
        showProgress();
    });
    showSong();   // first: the view measures the shown score
    view.setSong(song);
    buildMoments();
    const all = song.notes.filter((n) => !n.rest).map((n) => n.midi);
    if (all.length) keyboard.setRange(Math.min(...all), Math.max(...all));
    showRangeFields();
    lastTime = performance.now();
    draw();
}

function showSong() {
    const has = song !== null;
    $("song").hidden = !has;
    $("open-stage").hidden = has;
    $("song-title").textContent = has ? song.title || load(FILE_KEY).name || "" : "";
}

function showError(kind) {
    $("error-file").hidden = kind !== "not-musicxml";
    $("error-piano").hidden = kind !== "no-piano";
}

function openText(name, text) {
    try {
        const s = parseMusicXml(text);
        showError(null);
        try {
            localStorage.setItem(FILE_KEY, JSON.stringify({ name, text }));
        } catch {
            // Too large to keep: the song plays now, but is not there after a reload.
        }
        return s;
    } catch (e) {
        showError(e instanceof ScoreError ? e.kind : "not-musicxml");
        return null;
    }
}

// ---- drawing ----

// Staff 1 is the right hand, staff 2 the left hand.
const handClass = (staff) => (staff === 1 ? "right-hand" : "left-hand");

function noteClass(n) {
    if (!staffInPlay(n.staff)) return "other";
    const { first, last } = loopRange();
    if (n.measure < first || n.measure > last) return "other";
    const m = moments[pos];
    if (!m) return "target";
    if (n.start < m.t - 1e-6 && n.measure >= Math.max(m.runStart, playedFrom)) return "hit";
    if (Math.abs(n.start - m.t) < 1e-6 && !n.rest) return lit(n.midi) ? "hit" : "current " + handClass(n.staff);
    return "target";
}

function draw() {
    if (!song) return;
    const m = moments[pos];
    const { first, last } = loopRange();
    view.update({
        clsOf: noteClass,
        fingering: settings.fingering === "on",
        hands: settings.hands,
        cursor: m ? { measure: m.measure, t: m.t, notes: m.notes } : null,
        selection: first === 0 && last === song.measures.length - 1 ? null : { first, last },
        glide: !run,
    });
    showKeys();
}

// The keys of the current moment with their finger numbers: still to play in
// the accent color, played in the hit color until the whole moment is played.
function showKeys() {
    const marks = new Map();
    const badges = new Map();
    const m = moments[pos];
    if (m) {
        for (const n of m.notes) {
            if (marks.get(n.midi) === "hit") continue;   // a key of both hands
            marks.set(n.midi, lit(n.midi) ? "hit" : handClass(n.staff));
            if (settings.fingering === "on" && n.fingers.length) badges.set(n.midi, String(n.fingers[0]));
        }
    }
    keyboard.setMarks(marks);
    keyboard.setBadges(badges);
}


// ---- playing ----

function clearMoment() {
    pressed = new Set();
    scored = new Set();
}

// A key of the current moment shows the hit color while it is down.
const lit = (midi) => pressed.has(midi) && held.has(midi);

// A key pressed again after its release counts no second hit.
function hit(midi, time) {
    pressed.add(midi);
    keyboard.verdict(midi, "hit");
    if (scored.has(midi)) return;
    scored.add(midi);
    log.judge(midi, "hit", pos);
    const took = Math.min(Math.max(0, time - lastTime), TIME_CAP_MS);
    stats.hits++;
    stats.timeSum += took;
    record(GAME_ID, { hits: 1, time: took });
    lastTime = time;
}

function miss(count = 1) {
    stats.misses += count;
    record(GAME_ID, { misses: count });
}

// verdict for the log: "miss", or "early" for a key of the moment before its window.
function wrongKey(midi, m, verdict = "miss") {
    keyboard.verdict(midi, "wrong");
    log.judge(midi, verdict, pos);
    miss();
    if (effective(GAME_ID).wrongSound === "on") wrongClick();
}

// A key of a hand not in play, or of the other hand, at the time of m: no mistake.
function otherHand(midi, m) {
    return song.notes.some((n) => !n.rest && n.midi === midi && Math.abs(n.start - m.t) < 1e-6);
}

function complete() {
    return [...required(moments[pos])].every((k) => pressed.has(k));
}

function advance() {
    const from = moments[pos];
    pos++;
    if (pos === moments.length) {
        pos = 0;
        if (run) run.lap++;
        if (log.inAttempt()) {
            log.end();
            // The next lap starts at the part's start in the run's time; keys
            // from then on move to it.
            if (run) beginAttempt(false, { at: run.startPerf + run.lap * lapLength() / quartersPerMs(), carry: true });
        }
    }
    if (moments[pos].runStart !== from.runStart || pos === 0) playedFrom = -1;
    clearMoment();
}

function onNote(midi, on, time) {
    if (!on) {
        held.delete(midi);
        if (settings.mode !== "tempo") pressed.delete(midi);
        if (moments.length) draw();
        return;
    }
    held.add(midi);
    if (!moments.length) return;
    if (settings.mode !== "tempo" && !log.inAttempt()) beginAttempt(true);
    if (settings.mode === "tempo") tempoNote(midi, time);
    else waitNote(midi, time);
    draw();
    save();
}

function waitNote(midi, time) {
    const m = moments[pos];
    if (required(m).has(midi)) {
        if (pressed.has(midi)) return;   // played again: no mistake
        hit(midi, time);
        if (complete()) advance();
    } else if (!otherHand(midi, m)) {
        wrongKey(midi, m);
    } else {
        log.judge(midi, "extra", pos);
    }
}

// The keys of the current moment not played: misses, each in the log.
function missLeft() {
    const left = [...required(moments[pos])].filter((k) => !pressed.has(k));
    const due = run ? run.startPerf + absPt(pos) / quartersPerMs() : performance.now();
    for (const k of left) log.unplayed(k, pos, due);
    if (left.length) miss(left.length);
}

// ---- tempo mode ----

const quartersPerMs = () => settings.bpm / 60000;

// The count-in: one measure of clicks, the length of the measure it leads to.
const countLength = (mi) => song.measures[mi].length;
// "every lap": a count-in after each pass, before the part comes round again.
const lapGap = () => (settings.countIn === "lap" ? countLength(order[0].mi) : 0);
// The quarters of one lap: the pass and its count-in.
const lapLength = () => loopLength + lapGap();

// The play time (quarters) of moment i in the current lap; i may be one past the end.
function absPt(i) {
    if (i >= moments.length) return moments[0].pt + (run.lap + 1) * lapLength();
    return moments[i].pt + run.lap * lapLength();
}

// The count-in clicks from the scheduled one up to play time ahead. A
// count-in of lap n ends where lap n starts; lap 0 has one only when the
// run starts with Play (run.countFrom).
function countClicks(q, ahead) {
    for (;;) {
        let start;
        if (run.cLap === 0) {
            if (run.countFrom === null) { run.cLap = 1; continue; }
            start = run.countFrom;
        } else {
            if (!lapGap()) return;
            start = run.cLap * lapLength() - lapGap();
        }
        const n = Math.ceil((run.cLap === 0 ? run.countLen : lapGap()) - 1e-6);
        const at = start + run.cBeat;
        if (at > ahead) return;
        if (at >= q - 0.05) metronomeClick((at - q) / quartersPerMs() / 1000, run.cBeat === 0);
        if (++run.cBeat >= n) {
            run.cBeat = 0;
            run.cLap++;
        }
    }
}

function songTime(perf) {
    return (perf - run.startPerf) * quartersPerMs();
}

// Moments whose window has closed: their keys not played are misses.
function catchUp(q) {
    let moved = false;
    while (q > absPt(pos) + LATE) {
        missLeft();
        advance();
        moved = true;
    }
    return moved;
}

// adopt: a key started the run (false: the Play button).
// From Play with a count-in, the cursor's note comes one measure later.
function startRun(time, adopt = true) {
    const q0 = moments[pos].pt;
    const counted = !adopt && settings.countIn !== "off";
    const countLen = countLength(moments[pos].measure);
    const lead = counted ? countLen / quartersPerMs() : 0;
    run = {
        startPerf: 0, lap: 0, beat: 0, beatLap: 0, lastPress: time + lead,
        q0, countFrom: counted ? q0 - countLen : null, countLen, cLap: 0, cBeat: 0,
    };
    run.startPerf = time + lead - q0 / quartersPerMs();
    beginAttempt(adopt, { at: run.startPerf });
    // The first metronome beat from the cursor's note on.
    run.beat = beats.findIndex((b) => b.pt >= q0 - 1e-6);
    if (run.beat < 0) {
        run.beat = 0;
        run.beatLap = 1;
    }
    requestAnimationFrame(tick);
    showTransport();
}

// A run through the part ends when the cursor leaves the part's order: a
// jump, a new part, other hands, another mode, or a tempo run that stops.
function stopRun() {
    run = null;
    if (log.inAttempt()) log.end({ status: "aborted" });
    showTransport();
}

// The transport buttons: Play only in tempo mode, Pause while a run is on.
function showTransport() {
    const play = document.getElementById("t-play");
    if (!play) return;
    play.hidden = settings.mode !== "tempo";
    const label = t(run ? "Pause" : "Play");
    play.title = label;
    play.setAttribute("aria-label", label);
    // An SVG element has no hidden property: set the attribute.
    play.querySelector(".i-play").toggleAttribute("hidden", !!run);
    play.querySelector(".i-pause").toggleAttribute("hidden", !run);
}

// An attempt: one pass through the part, from the first key to the wrap.
// adopt: the key that starts it was just pressed.
// opts: {at, carry} for log.begin.
function beginAttempt(adopt, opts = {}) {
    if (!songHash) return;
    const { first, last } = loopRange();
    // What the part asks: per moment the measure number, the quarters from
    // the part's start (its first measure), and the notes with staff and finger.
    const plan = moments.map((m) => [song.measures[m.measure].number, Math.round(m.pt * 1000) / 1000,
        m.notes.map((n) => [n.midi, n.staff, n.fingers[0] ?? 0])]);
    log.begin(GAME_ID, `${songHash}:${first + 1}-${last + 1}:${settings.hands}`, settings, {
        adoptKey: adopt, plan, rules: { EARLY, LATE, IDLE_MEASURES }, ...opts,
    });
}

function tempoNote(midi, time) {
    if (!run) {
        // Waiting: the cursor's next key starts the run.
        const m = moments[pos];
        if (required(m).has(midi) && !pressed.has(midi)) {
            startRun(time);
            hit(midi, time);
            if (complete()) advance();
        } else if (!required(m).has(midi) && !otherHand(midi, m)) {
            wrongKey(midi, m);
        }
        return;
    }
    run.lastPress = time;
    const q = songTime(time);
    catchUp(q);
    const m = moments[pos];
    if (required(m).has(midi)) {
        if (pressed.has(midi)) return;
        if (q < absPt(pos) - EARLY) {
            wrongKey(midi, m, "early");
            return;
        }
        hit(midi, time);
        if (complete()) advance();
        return;
    }
    // A key of the next moment, a little early: the current one is over.
    const next = moments[(pos + 1) % moments.length];
    if (required(next).has(midi) && q >= absPt(pos + 1) - EARLY) {
        missLeft();
        advance();
        hit(midi, time);
        if (complete()) advance();
        return;
    }
    if (!otherHand(midi, m)) wrongKey(midi, m);
    else log.judge(midi, "extra", pos);
}

// The place of play time q, {x, mi}: the cursor in a run.
// In a count-in the cursor waits at the note that comes next.
function placeAtPlay(q) {
    q = Math.max(q, run.q0);
    const lap = lapLength();
    let p = ((q % lap) + lap) % lap;
    if (p >= loopLength) p = 0;
    let lo = 0;
    let hi = order.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (order[mid].pt <= p + 1e-9) lo = mid;
        else hi = mid - 1;
    }
    const { mi, pt } = order[lo];
    return { x: view.xAtTime(mi, song.measures[mi].start + p - pt), mi };
}

// Animation frame while a run is on: closes windows, plays the metronome,
// stops the run after IDLE_MEASURES quiet measures (not in a selected part),
// moves the cursor.
function tick() {
    if (!run || settings.mode !== "tempo") return;
    const now = performance.now();
    const q = songTime(now);
    const at = placeAtPlay(q);
    view.cursorAt(at.x, at.mi);
    // A run over a selected part goes on in silence: the player waits for
    // the part to come round again.
    const { first, last } = loopRange();
    const looped = first > 0 || last < song.measures.length - 1;
    const measureMs = song.measures[moments[pos].measure].length / quartersPerMs();
    if (!looped && now - run.lastPress > IDLE_MEASURES * measureMs) {
        stopRun();
        clearMoment();
        draw();
        return;
    }
    if (catchUp(q)) {
        draw();
        save();
    }
    const ahead = q + LOOKAHEAD_S * 1000 * quartersPerMs();
    countClicks(q, ahead);   // with the metronome on or off
    if (settings.metronome === "on" && beats.length) {
        for (;;) {
            const b = beats[run.beat];
            const at = b.pt + run.beatLap * lapLength();
            if (at > ahead) break;
            metronomeClick((at - q) / quartersPerMs() / 1000, b.accent);
            run.beat++;
            if (run.beat === beats.length) {
                run.beat = 0;
                run.beatLap++;
            }
        }
    }
    requestAnimationFrame(tick);
}

// ---- MIDI and shared settings ----

useAppearance(GAME_ID);

const keyboard = screenKeyboard($("keyboard"), GAME_ID, onNote);

midiField($("midi-field"), GAME_ID, (midi, on, time) => {
    keyboard.pressed(midi, on);
    onNote(midi, on, time);
}, {
    unsupported: $("error-unsupported"),
    noInput: $("error-no-input"),
    onTransport: transport,
});

// The transport buttons of a control surface. Play starts a tempo run at
// the cursor and pauses it; Stop goes to the start of the part; Rewind and
// Forward go one measure back and on, inside the part.
function transport(action, time) {
    if (!song || !moments.length) return;
    const { first, last } = loopRange();
    const at = moments[pos].measure;
    if (action === "play") {
        if (settings.mode !== "tempo") return;
        if (run) {
            stopRun();
            clearMoment();
            draw();
        } else {
            startRun(time, false);
        }
    } else if (action === "stop") {
        seek(first);
    } else if (action === "rewind") {
        const prev = moments.findLast((m) => m.measure < at);
        seek(prev && prev.measure >= first ? prev.measure : first);
    } else if (action === "forward") {
        const next = moments.find((m) => m.measure > at);
        seek(next && next.measure <= last ? next.measure : at);
    }
}

// ---- settings panel ----

function gameSeg(id, get, set) {
    segmented($(id), get, (v) => { set(v); save(); });
}

gameSeg("hands", () => settings.hands, (v) => {
    settings.hands = v;
    showProgress();
    stopRun();
    if (song) {
        buildMoments();
        draw();
    }
});

function showModeFields() {
    const tempo = settings.mode === "tempo";
    $("tempo-field").hidden = !tempo;
    $("metronome-field").hidden = !tempo;
    $("count-in-field").hidden = !tempo;
    showTransport();
}

// "Score view": one line that scrolls left, or systems that scroll up.
function showView() {
    $("song").classList.toggle("pages", settings.view === "pages");   // first: the size of the view
    view.setMode(settings.view);
}

gameSeg("view", () => settings.view, (v) => {
    settings.view = v;
    showView();
});

gameSeg("mode", () => settings.mode, (v) => {
    settings.mode = v;
    stopRun();
    clearMoment();
    showModeFields();
    draw();
});

gameSeg("metronome", () => settings.metronome, (v) => {
    settings.metronome = v;
});

gameSeg("count-in", () => settings.countIn, (v) => {
    settings.countIn = v;
    stopRun();   // a run has one lap length
    clearMoment();
    draw();
});

const tempo = $("tempo");
const showTempo = () => { $("tempo-value").textContent = settings.bpm + " BPM"; };
tempo.value = settings.bpm;
tempo.addEventListener("input", () => {
    if (run) stopRun();   // a run has one tempo
    settings.bpm = Number(tempo.value);
    showTempo();
});
tempo.addEventListener("change", () => {
    stopRun();
    clearMoment();
    draw();
    save();
});

gameSeg("fingering", () => settings.fingering, (v) => {
    settings.fingering = v;
    draw();
});

// "First measure" and "Last measure": the measure numbers of the song.
function showRangeFields() {
    const fill = (sel, value) => {
        sel.replaceChildren(...song.measures.map((m, i) => new Option(m.number, String(i))));
        sel.value = String(value);
    };
    const { first, last } = loopRange();
    fill($("first"), first);
    fill($("last"), last);
}

function changeRange() {
    let first = Number($("first").value);
    let last = Number($("last").value);
    if (last < first) [first, last] = [last, first];
    settings.first = first;
    settings.last = last === song.measures.length - 1 ? null : last;
    showRangeFields();
    buildMoments();
    draw();
    save();
}
$("first").addEventListener("change", changeRange);

// ---- the mouse on the score ----

// A click on measure mi: the cursor goes to its first note. A measure out of
// the loop clears the loop first.
function seek(mi) {
    const { first, last } = loopRange();
    if (mi < first || mi > last) {
        settings.first = 0;
        settings.last = null;
        showRangeFields();
        buildMoments();
    }
    stopRun();
    const i = moments.findIndex((m) => m.measure >= mi);
    pos = i < 0 ? 0 : i;
    playedFrom = i < 0 ? -1 : moments[pos].measure;
    clearMoment();
    draw();
    save();
}

// A drag over measures first..last: the loop.
function select(first, last) {
    settings.first = first;
    settings.last = last === song.measures.length - 1 ? null : last;
    showRangeFields();
    buildMoments();
    draw();
    save();
}

// Esc clears the loop; the cursor stays in its measure.
document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !song) return;
    const { first, last } = loopRange();
    if (first === 0 && last === song.measures.length - 1) return;
    const at = moments[pos]?.measure ?? 0;
    settings.first = 0;
    settings.last = null;
    showRangeFields();
    buildMoments();
    seek(at);
});
$("last").addEventListener("change", changeRange);

// The transport on the screen, and on the computer keyboard: Space plays
// and pauses, the arrows go one measure back and on. Not in a form control,
// as the tempo slider and the measure lists take the arrows.
for (const [id, action] of [["t-rewind", "rewind"], ["t-play", "play"], ["t-stop", "stop"], ["t-forward", "forward"]]) {
    $(id).addEventListener("click", () => transport(action, performance.now()));
}
document.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest?.("input, select, textarea, [contenteditable]")) return;
    const action = { " ": "play", ArrowLeft: "rewind", ArrowRight: "forward" }[e.key];
    if (!action || !song) return;
    e.preventDefault();   // no click of a focused button, no page scroll
    transport(action, performance.now());
});

// "Open file": one button in the panel, one on the empty stage.
for (const b of [$("open-file"), $("open-stage")]) b.addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    const s = openText(file.name, text);
    if (!s) return;
    settings.first = 0;
    settings.last = null;
    save();
    setSong(s, file.name, text);
});


settingsDrawer($("settings"), $("toggle-settings"));
statsPanel($("toggle-stats"));
sharedField($("keyboard-size-field"), GAME_ID, "keyboardSize");
pageWidthField($("page-width-field"), GAME_ID);
showModeFields();
showView();
showTempo();
namesField($("names-field"), GAME_ID);
const stored = load(FILE_KEY);
if (stored.text) {
    try {
        setSong(parseMusicXml(stored.text), stored.name ?? "", stored.text);
    } catch {
        showSong();
    }
} else {
    showSong();
}
localize();
