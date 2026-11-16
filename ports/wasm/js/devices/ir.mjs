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
// ── Other protocols, as remotes send them (pulse lengths in microseconds) ──
//
// adafruit_irremote decodes pulse-distance and pulse-width codes generically
// (NEC, Samsung, Sony SIRC: the data bits as transmitted, first bit = top bit
// of byte 0); Philips RC5 is biphase (Manchester), which its mark/space
// decoding turns into meaningless bits, as it would on a board.

/** Samsung (TVs): like NEC, with a 4.5 ms / 4.5 ms header; 4 bytes. */
export function samsungPulses(bytes) {
    const out = [4500, 4500];
    for (const b of bytes) for (let i = 7; i >= 0; i--) out.push(BIT_MARK, (b >> i) & 1 ? ONE : ZERO);
    out.push(BIT_MARK);
    return out;
}

/** Sony SIRC: a 2.4 ms header, then bits least significant first, 1 = a 1.2 ms
 *  mark and 0 = 0.6 ms, each after a 0.6 ms space: 7 command bits and 5
 *  (12-bit), 8 (15-bit) or 13 (20-bit) address bits. */
export function sonyPulses(command, address, bits = 12) {
    const out = [2400];
    const value = (command & 0x7F) | (address << 7);
    for (let i = 0; i < bits; i++) out.push(600, (value >> i) & 1 ? 1200 : 600);
    return out;
}

/** Philips RC5: 14 biphase bits of 889 µs halves (two start bits, toggle, 5
 *  address bits, 6 command bits, most significant first; a 1 is space then mark). */
export function rc5Pulses(address, command, toggle = 0) {
    const bits = [1, 1, toggle & 1];
    for (let i = 4; i >= 0; i--) bits.push((address >> i) & 1);
    for (let i = 5; i >= 0; i--) bits.push((command >> i) & 1);
    const halves = bits.flatMap((b) => (b ? [0, 1] : [1, 0]));   // 1: low (space) then high (mark)
    const out = [];
    let level = null, n = 0;
    for (const h of halves.slice(1)) {                            // the first half is the idle space
        if (h === level) n++;
        else { if (level !== null) out.push(n * 889); level = h; n = 1; }
    }
    out.push(n * 889);
    return out;
}

/** What a pulse train is: { protocol: 'nec' | 'samsung', bytes }, { protocol: 'sony', command, address, bits },
 *  { protocol: 'repeat' }, or null. */
export function decodeIr(pulses) {
    const nec = decodeNec(pulses);
    if (nec === 'repeat') return { protocol: 'repeat' };
    if (nec) return { protocol: 'nec', bytes: nec };
    if (pulses[0] > 3800 && pulses[0] < 5200 && pulses[1] > 3800 && pulses.length >= 2 + 64) {
        const bits = [];
        for (let i = 3; i < 2 + 64; i += 2) bits.push(pulses[i] > 1100 ? 1 : 0);
        const bytes = [0, 1, 2, 3].map((b) => bits.slice(b * 8, b * 8 + 8).reduce((a, v) => (a << 1) | v, 0));
        return { protocol: 'samsung', bytes };
    }
    if (pulses[0] > 2000 && pulses[0] < 2800 && (pulses.length - 1) % 2 === 0) {
        const n = (pulses.length - 1) / 2;
        if ([12, 15, 20].includes(n)) {
            let value = 0;
            for (let i = 0; i < n; i++) if (pulses[2 + 2 * i] > 900) value |= 1 << i;
            return { protocol: 'sony', command: value & 0x7F, address: value >> 7, bits: n };
        }
    }
    return null;
}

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
    /** Other protocols: sendIr('sony', { command, address, bits }), sendIr('samsung', { bytes }), sendIr('rc5', { address, command, toggle }). */
    sendIr(protocol, o = {}) {
        if (protocol === 'nec') return this.sendNec(o.bytes);
        const p = protocol === 'sony' ? sonyPulses(o.command ?? 0, o.address ?? 1, o.bits ?? 12)
            : protocol === 'samsung' ? samsungPulses(o.bytes ?? [7, 7, 2, 253])
                : protocol === 'rc5' ? rc5Pulses(o.address ?? 0, o.command ?? 0, o.toggle ?? 0) : null;
        if (!p) throw new Error(`unknown IR protocol ${protocol}: nec, samsung, sony, rc5`);
        this.queue.push(...p);
    }
    /** Press and hold: the code, then a repeat for every 108 ms of the hold until release(), by the
     *  device's own clock, as a remote sends them: a timer tick that comes late (the host busy)
     *  sends the repeats due by then, and release() those due before it.  (One repeat a tick lost
     *  one for each late tick: review finding R25.)  lastHold: the last hold's { ms, repeats }. */
    hold(bytes) {
        this.release();
        this.sendNec(bytes);
        this._hold = { start: performance.now(), repeats: 0 };
        this._held = setInterval(() => this._sendDue(performance.now()), NEC_REPEAT_MS);
    }
    _sendDue(now) {
        const due = Math.floor((now - this._hold.start) / NEC_REPEAT_MS);
        while (this._hold.repeats < due) { this.sendRepeat(); this._hold.repeats++; }
    }
    release() {
        if (this._held) { clearInterval(this._held); this._held = null; }
        if (!this._hold) return;
        const now = performance.now();
        this._sendDue(now);
        this.lastHold = { ms: Math.round(now - this._hold.start), repeats: this._hold.repeats };
        this._hold = null;
    }
    takePulses(pin, max) { return pin === this.pin ? this.queue.splice(0, max) : null; }
}

export class IRTransmitter {
    constructor(pin, { log = null } = {}) { this.pin = pin; this.sent = []; this.onLog = log; this.listeners = []; }
    onPulses(pin, pulses) {
        if (pin !== this.pin) return;
        const nec = decodeNec(pulses), code = decodeIr(pulses);
        this.sent.push({ pulses: pulses.length, nec: Array.isArray(nec) ? nec : null, ...(code ? { code } : {}) });
        if (this.sent.length > 32) this.sent.shift();
        const what = !code ? '' : code.protocol === 'sony' ? ` (Sony ${code.bits}-bit: command ${code.command}, address ${code.address})`
            : code.bytes ? ` (${code.protocol === 'nec' ? 'NEC' : 'Samsung'} ${JSON.stringify(code.bytes)})` : ' (NEC repeat)';
        if (this.onLog) this.onLog(`[ir] sent ${pulses.length} pulses${what}`);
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
