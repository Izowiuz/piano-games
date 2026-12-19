// Web MIDI input. Calls onNote(midi, true, time) for each Note On and
// onNote(midi, false, time) for each Note Off on the selected input.
// time is a performance.now() timestamp in ms. A fourth argument gives the
// velocity (0 for a Note Off). onControl(controller, value, time), when set,
// gets each control change (pedals).
//
// onTransport(action, time), when set, gets the transport buttons of a
// control surface in Mackie Control mode (a KeyLab's DAW port, for one):
// "rewind", "forward", "stop", "play" or "record". They come from the
// inputs other than the selected one, as Mackie Control sends them as notes
// 91-95 that a keyboard also has.

const MACKIE_TRANSPORT = { 91: "rewind", 92: "forward", 93: "stop", 94: "play", 95: "record" };

export class MidiIn {
    constructor(onNote, onDevices) {
        this.onNote = onNote;
        this.onDevices = onDevices;
        this.access = null;
        this.selectedId = null;
    }

    // Throws "unsupported" or the browser's error if access is refused.
    async open() {
        if (!navigator.requestMIDIAccess) throw new Error("unsupported");
        this.access = await navigator.requestMIDIAccess();
        this.access.onstatechange = () => this.refresh();
        this.refresh();
    }

    inputs() {
        if (!this.access) return [];
        return [...this.access.inputs.values()].filter((i) => i.state === "connected");
    }

    refresh() {
        const list = this.inputs();
        if (!list.some((i) => i.id === this.selectedId)) this.selectedId = null;
        this.attach();
        this.onDevices(list, this.selectedId);
    }

    select(id) {
        this.selectedId = id;
        this.attach();
    }

    attach() {
        for (const input of this.inputs()) {
            input.onmidimessage = input.id === this.selectedId
                ? (e) => this.message(e.data, e.timeStamp)
                : (e) => this.transport(e.data, e.timeStamp);
        }
    }

    // A button press of a Mackie Control transport: Note On, channel 1.
    transport(data, time) {
        const action = data[0] === 0x90 && data[2] > 0 ? MACKIE_TRANSPORT[data[1]] : null;
        if (action) this.onTransport?.(action, time || performance.now());
    }

    // time: the event's performance.now() timestamp in ms.
    message(data, time) {
        const t = time || performance.now();
        const cmd = data[0] & 0xf0;
        // Note On with velocity 0 is a Note Off.
        if (cmd === 0x90 && data[2] > 0) this.onNote(data[1], true, t, data[2]);
        else if (cmd === 0x80 || cmd === 0x90) this.onNote(data[1], false, t, 0);
        else if (cmd === 0xB0) this.onControl?.(data[1], data[2], t);
    }
}

// The input to pick when none is saved: a known keyboard first, never "Midi Through".
export function preferredInput(list) {
    const score = (i) => (/keylab|pisound/i.test(i.name) ? 2 : /through/i.test(i.name) ? 0 : 1);
    return [...list].sort((a, b) => score(b) - score(a))[0] || null;
}
