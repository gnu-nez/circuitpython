// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ir.mjs — infrared, as pulse lengths: a receiver (a remote's
// presses arrive as NEC pulse trains for pulseio.PulseIn) and an LED (what
// the program sends with pulseio.PulseOut, decoded as NEC when it is).

// NEC timing (µs): a 9 ms mark and 4.5 ms space, then 32 bits, each a
// 562 µs mark and a 562 µs (0) or 1687 µs (1) space, then a final mark.
const HDR_MARK = 9000, HDR_SPACE = 4500, BIT_MARK = 562, ZERO = 562, ONE = 1687;

/** The four bytes as adafruit_irremote decodes them (first bit received = top bit of byte 0). */
export function necPulses(bytes) {
    const out = [HDR_MARK, HDR_SPACE];
    for (const b of bytes) for (let i = 7; i >= 0; i--) out.push(BIT_MARK, (b >> i) & 1 ? ONE : ZERO);
    out.push(BIT_MARK);
    return out;
}

/** The NEC repeat code a remote sends about every 108 ms while a button is held. */
export const NEC_REPEAT = [9000, 2250, 562];
export const NEC_REPEAT_MS = 108;

export function decodeNec(pulses) {
    if (pulses.length === 3 && pulses[0] > 7000 && pulses[1] > 1800 && pulses[1] < 3000) return 'repeat';
    const p = [...pulses];
    const start = p.findIndex((v, i) => v > 7000 && p[i + 1] > 3500);
    if (start < 0 || p.length - start < 2 + 64) return null;
    const bits = [];
    for (let i = start + 3; i < start + 2 + 64; i += 2) bits.push(p[i] > 1100 ? 1 : 0);
    const bytes = [];
    for (let b = 0; b < 4; b++) bytes.push(bits.slice(b * 8, b * 8 + 8).reduce((a, v) => (a << 1) | v, 0));
    return bytes;
}

// Adafruit's Mini Remote (product 389), as adafruit_irremote decodes it:
// [255, 2, command, 255 - command].  Vol-, Play/Pause and Vol+ are the codes
// Adafruit's CPX IR guides check; the others follow the same pattern.
export const MINI_REMOTE = {
    'Vol-': 255, 'Play/Pause': 127, 'Vol+': 191, 'Setup': 223, 'Up': 95, 'Stop/Mode': 159,
    'Left': 239, 'Enter/Save': 111, 'Right': 175, '0 10+': 207, 'Down': 79, 'Back': 143,
    '1': 247, '2': 119, '3': 183, '4': 215, '5': 87, '6': 151, '7': 231, '8': 103, '9': 167,
};
export const miniRemoteBytes = (button) => {
    const cmd = MINI_REMOTE[button];
    if (cmd === undefined) throw new Error(`no button ${button}; buttons: ${Object.keys(MINI_REMOTE).join(', ')}`);
    return [255, 2, cmd, 255 - cmd];
};

export class IRReceiver {
    constructor(pin) { this.pin = pin; this.queue = []; this.received = []; }
    /** A press of a remote's button (its four NEC bytes). */
    sendNec(bytes) { this.queue.push(...necPulses(bytes)); this.received.push(bytes); }
    sendPulses(pulses) { this.queue.push(...pulses); }
    /** The repeat code (a held button). */
    sendRepeat() { this.queue.push(...NEC_REPEAT); }
    /** Press and hold: the code, then a repeat every 108 ms until release() (browser and Node timers). */
    hold(bytes) {
        this.release();
        this.sendNec(bytes);
        this._held = setInterval(() => this.sendRepeat(), NEC_REPEAT_MS);
    }
    release() { if (this._held) { clearInterval(this._held); this._held = null; } }
    takePulses(pin, max) { return pin === this.pin ? this.queue.splice(0, max) : null; }
}

export class IRTransmitter {
    constructor(pin, { log = null } = {}) { this.pin = pin; this.sent = []; this.onLog = log; this.listeners = []; }
    onPulses(pin, pulses) {
        if (pin !== this.pin) return;
        const nec = decodeNec(pulses);
        this.sent.push({ pulses: pulses.length, nec });
        if (this.sent.length > 32) this.sent.shift();
        if (this.onLog) this.onLog(`[ir] sent ${pulses.length} pulses${nec ? ` (NEC ${JSON.stringify(nec)})` : ''}`);
        for (const f of this.listeners) f(pulses);
    }
}

/**
 * IR between simulated boards: what one board's IR LED sends reaches the IR
 * receivers of the others on the same channel (a BroadcastChannel, so
 * between a page's tabs in a browser, or between simulators in one Node
 * process), as if they faced each other.  A board doesn't hear itself.
 * Returns a function that unlinks.
 */
export function linkIr(devices, { channel = 'cpwasm-ir' } = {}) {
    const bc = new BroadcastChannel(channel);
    const id = Math.random().toString(36).slice(2);
    const send = (pulses) => bc.postMessage({ from: id, pulses });
    devices.irLed.listeners.push(send);
    bc.onmessage = (e) => { if (e.data?.from !== id && Array.isArray(e.data?.pulses)) devices.irReceiver.sendPulses(e.data.pulses); };
    return () => { bc.close(); devices.irLed.listeners = devices.irLed.listeners.filter((f) => f !== send); };
}

