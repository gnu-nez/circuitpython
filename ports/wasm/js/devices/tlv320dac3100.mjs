// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/tlv320dac3100.mjs — a TI TLV320DAC3100 stereo DAC (the Fruit Jam's audio), on I2C at 0x18: its
// registers in pages (register 0 picks the page), their reset values, the software reset (page 0 register 1, which
// reads back 0), the status flags it reports (page 0 registers 37 and 38: what's powered), and the headset
// detection result (page 0 register 67).  Held in reset (its RESET pin low) it doesn't answer and its registers go
// back to their reset values.  What it does to the I2S stream it's sent: levels() follows the signal chain, as TI's
// datasheet (SLAS666) describes it — each DAC powered and unmuted at its digital volume (registers 63-66), routed to
// the output mixer or straight to the headphone driver (page 1 register 35), through the analog volume to each
// driver (registers 36-38), and the headphone drivers (31, 40, 41) and the class-D speaker amplifier (32, 42),
// each powered, unmuted and at its gain.

// The analog volume's steps (page 1 registers 36-38, bits 6-0), in dB: the datasheet's Table 6-24.
const ANALOG_DB = [0, -0.5, -1, -1.5, -2, -2.5, -3, -3.5, -4, -4.5, -5, -5.5, -6, -6.5, -7, -7.5, -8, -8.5, -9, -9.5,
    -10, -10.5, -11, -11.5, -12, -12.5, -13, -13.5, -14, -14.5, -15, -15.5, -16, -16.5, -17, -17.5, -18.1, -18.6, -19.1,
    -19.6, -20.1, -20.6, -21.1, -21.6, -22.1, -22.6, -23.1, -23.6, -24.1, -24.6, -25.1, -25.6, -26.1, -26.6, -27.1,
    -27.6, -28.1, -28.6, -29.1, -29.6, -30.1, -30.6, -31.1, -31.6, -32.1, -32.6, -33.1, -33.6, -34.1, -34.6, -35.2,
    -35.7, -36.2, -36.7, -37.2, -37.7, -38.2, -38.7, -39.2, -39.7, -40.2, -40.7, -41.2, -41.7, -42.1, -42.7, -43.2,
    -43.8, -44.3, -44.8, -45.2, -45.8, -46.2, -46.7, -47.4, -47.9, -48.2, -48.7, -49.3, -50, -50.3, -51, -51.4, -51.8,
    -52.2, -52.7, -53.7, -54.2, -55.3, -56.7, -58.3, -60.2, -62.7, -64.3, -66.2, -68.7, -72.2, -78.3, -78.3, -78.3,
    -78.3, -78.3, -78.3, -78.3, -78.3, -78.3, -78.3, -78.3];

// Reset values (others 0): page 0, page 1, page 3.
const RESET = {
    0: { 0x03: 0x02, 0x05: 0x11, 0x06: 0x04, 0x0b: 0x01, 0x0c: 0x01, 0x0e: 0x80, 0x3f: 0x14, 0x40: 0x0c },
    1: { 0x1f: 0x04, 0x20: 0x06, 0x21: 0x3e, 0x24: 0x7f, 0x25: 0x7f, 0x26: 0x7f, 0x28: 0x02, 0x29: 0x02 },
    3: { 0x10: 0x01 },
};
const SPEAKER_GAIN_DB = [6, 12, 18, 24];
// The page plays the chain's level this much louder, at most full scale: the driver's quiet defaults (about -34 dB
// to the headphones, -18 dB to the speaker, as 0.11 and 0.71 of full scale) are heard, and turning a volume up or
// down is heard as on the board.
export const PAGE_REFERENCE_DB = 15;

export class TLV320DAC3100 {
    constructor({ resetPin = null, headset = false } = {}) {
        this.resetPin = resetPin;
        this.headset = headset;          // headphones in the jack (what detection reports)
        this.inReset = false;
        this.resets = 0;
        this._reset();
    }

    _reset() {
        this.pages = {};
        for (const p of [0, 1, 3, 8]) {
            this.pages[p] = new Uint8Array(128);
            for (const [r, v] of Object.entries(RESET[p] || {})) this.pages[p][r] = v;
        }
        this.page = 0;
        this.ptr = 0;
    }

    attach(bus) { this.bus = bus; }

    // RESET: low holds the chip in reset; rising, it starts with its reset values.
    onPinChanged(pin, value, bus, released = false) {
        if (pin !== this.resetPin) return;
        const low = !released && value === 0;
        if (low && !this.inReset) { this.inReset = true; this.resets++; this._reset(); }
        else if (!low) this.inReset = false;
    }

    _reg(page, r) {
        const regs = this.pages[page] || new Uint8Array(128);
        if (page === 0 && r === 0x25) return this._flags();
        if (page === 0 && r === 0x26) return 0x11;                       // the PGAs at their programmed gain
        if (page === 0 && r === 0x43) return (regs[r] & 0x9f) | ((regs[r] & 0x80) && this.headset ? 0x20 : 0);
        return regs[r];
    }

    _write(r, v) {
        if (r === 0x00) { this.page = v; return; }
        const regs = this.pages[this.page] || (this.pages[this.page] = new Uint8Array(128));
        if (this.page === 0 && r === 0x01) { if (v & 1) { this._reset(); } return; }   // the software reset (reads back 0)
        regs[r] = v;
    }

    i2cTransfer(out, inLen) {
        if (this.inReset) return null;
        if (out.length) {
            this.ptr = out[0] & 127;
            for (let i = 1; i < out.length; i++) this._write((this.ptr + i - 1) & 127, out[i]);
        }
        const r = new Uint8Array(inLen);
        for (let i = 0; i < inLen; i++) r[i] = this._reg(this.page, (this.ptr + i) & 127);
        return r;
    }

    // Page 0 register 37: the DACs, headphone drivers and class-D driver powered.
    _flags() {
        const p0 = this.pages[0], p1 = this.pages[1];
        return ((p0[0x3f] & 0x80) ? 0x80 : 0) | ((p1[0x1f] & 0x80) ? 0x20 : 0) | ((p1[0x20] & 0x80) ? 0x10 : 0)
            | ((p0[0x3f] & 0x40) ? 0x08 : 0) | ((p1[0x1f] & 0x40) ? 0x02 : 0) | ((p1[0x20] & 0x80) ? 0x01 : 0);
    }

    /** Each output: on (sound reaches it) and its level in dB from a full-scale I2S sample. */
    levels() {
        const p0 = this.pages[0], p1 = this.pages[1];
        const s8 = (v) => (v > 127 ? v - 256 : v);
        const ch = (left) => {
            const powered = Boolean(p0[0x3f] & (left ? 0x80 : 0x40)), muted = Boolean(p0[0x40] & (left ? 0x08 : 0x04));
            const route = (p1[0x23] >> (left ? 6 : 2)) & 3;                 // 1: the mixer, 2: the headphone driver
            return { on: powered && !muted && route !== 0, route, db: s8(p0[left ? 0x41 : 0x42]) * 0.5 };
        };
        const L = ch(true), R = ch(false);
        const hp = (left) => {
            const c = left ? L : R, drv = p1[left ? 0x28 : 0x29], vol = p1[left ? 0x24 : 0x25];
            const powered = Boolean(p1[0x1f] & (left ? 0x80 : 0x40)), unmuted = Boolean(drv & 0x04);
            const analog = c.route === 2 ? 0 : ((vol & 0x80) ? ANALOG_DB[vol & 0x7f] : null);
            const on = !this.inReset && c.on && powered && unmuted && analog !== null;
            return { on, db: on ? c.db + analog + ((drv >> 3) & 15) : -Infinity };
        };
        const hpl = hp(true), hpr = hp(false);
        const spkVol = p1[0x26], spkDrv = p1[0x2a];
        const spkOn = !this.inReset && L.on && L.route === 1 && Boolean(p1[0x20] & 0x80) && Boolean(spkDrv & 0x04) && Boolean(spkVol & 0x80);
        return {
            headphone: { on: hpl.on || hpr.on, db: Math.max(hpl.db, hpr.db) },
            speaker: { on: spkOn, db: spkOn ? L.db + ANALOG_DB[spkVol & 0x7f] + SPEAKER_GAIN_DB[(spkDrv >> 3) & 3] : -Infinity },
        };
    }

    /** What the page plays an I2S sample at: the louder output's level, PAGE_REFERENCE_DB up, at most 1; 0 silent. */
    gain() {
        const l = this.levels(), db = Math.max(l.headphone.db, l.speaker.db);
        return db === -Infinity ? 0 : Math.min(1, 10 ** ((db + PAGE_REFERENCE_DB) / 20));
    }
}
