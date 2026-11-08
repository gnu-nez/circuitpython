// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/featherwings.mjs — FeatherWings and the I2C chips on them or
// beside them, at the level their Adafruit drivers use:
//   SpiTft        a TFT on SPI with a D/C pin (FourWire): the 3.5" 480x320 HX8357
//                 FeatherWing, drawn by the ILI9341 model (the same commands)
//   SsdEpaper     an SSD168x e-paper controller of any size (the 4.2" 400x300
//                 SSD1683, black/white/red): RAM windows and counters, data entry
//                 mode, both RAM planes, refresh (0x20), optional BUSY
//   TSC2007       resistive touch controller (I2C 0x48): X, Y, Z1/Z2 in 12 bits
//   MAX17048      LiPo fuel gauge (0x36): VCELL, SOC, version 0x0012, CONFIG,
//                 and the reset command that it NAKs, as the real chip does
//   STCC4         Sensirion CO2 sensor (0x64): its commands, words with Sensirion
//                 CRC-8, product ID 0x0901018A, CO2, temperature, humidity
//   Si7021        humidity and temperature (0x40): reset, user register 0x3A,
//                 the ID bytes (0x15: Si7021), measurements with CRC
//   SeesawGamepad Adafruit's Mini I2C Gamepad (seesaw at 0x50): buttons and joystick

import { ILI9341 } from './ili9341.mjs';

export class SpiTft {
    constructor({ cs, dc, width = 480, height = 320, clock = null }) {
        this.csPin = cs;
        this.dcPin = dc;
        this.clockPin = clock ?? undefined;
        this.tft = new ILI9341({ data0: null, width, height });
        this.width = width;
        this.height = height;
    }
    spiTransfer(out, len, fill, bus) {
        if (!out) return null;
        this.tft.onParallel(bus.readPin(this.dcPin) === 0, out);
        return null;
    }
    get on() { return this.tft.on; }
    get updates() { return this.tft.updates; }
    rgb(x, y) { return this.tft.rgb(x, y); }
}

export class SsdEpaper {
    /** width, height: the panel (native: sources x gates); busy: a pin, or null when the wing doesn't bring it out. */
    constructor({ cs, dc, busy = null, clock = null, width = 400, height = 300, colors = 'tri', refreshMs = 1000 }) {
        Object.assign(this, { csPin: cs, dcPin: dc, busyPin: busy, width, height, colors, refreshMs });
        this.clockPin = clock ?? undefined;
        this.rowBytes = Math.ceil(width / 8);
        this.bw = new Uint8Array(this.rowBytes * height).fill(0xFF);
        this.red = new Uint8Array(this.rowBytes * height);
        this.glass = new Uint8Array(width * height).fill(1);        // 0 black, 1 white, 2 red
        this.refreshCount = 0;
        this._busyUntil = 0;
        this._reset();
    }
    _reset() { this.cmd = null; this.args = []; this.writing = null; this.entry = 3; this.x = 0; this.y = 0; this.xs = 0; this.xe = this.rowBytes - 1; this.ys = 0; this.ye = this.height - 1; }
    attach(bus) { this._bus = bus; if (this.busyPin !== null) bus.drivePin(this.busyPin, 0); }
    tick(now) { if (this.busyPin !== null && this._busyUntil && now >= this._busyUntil) { this._busyUntil = 0; this._bus?.drivePin(this.busyPin, 0); } }
    spiTransfer(out, len, fill, bus) {
        if (!out) return null;
        const command = bus.readPin(this.dcPin) === 0;
        for (const b of out) {
            if (command) this._command(b);
            else this._data(b);
        }
        return null;
    }
    _command(c) {
        this.cmd = c; this.args = []; this.writing = null;
        if (c === 0x12) this._reset();
        else if (c === 0x24) this.writing = this.bw;
        else if (c === 0x26) this.writing = this.red;
        else if (c === 0x20) {                                        // refresh: the RAM onto the glass
            for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
                const i = y * this.rowBytes + (x >> 3), bit = 7 - (x & 7);
                const r = (this.red[i] >> bit) & 1, w = (this.bw[i] >> bit) & 1;
                this.glass[y * this.width + x] = this.colors === 'tri' && r ? 2 : w;
            }
            this.refreshCount++;
            if (this.busyPin !== null && this._bus) { this._busyUntil = this._bus.now() + this.refreshMs; this._bus.drivePin(this.busyPin, 1); }
        }
        this.cmd = c;
    }
    _data(b) {
        if (this.writing) { this._ram(this.writing, b); return; }
        const a = this.args; a.push(b);
        if (this.cmd === 0x11) this.entry = a[0] & 7;
        else if (this.cmd === 0x44 && a.length === 2) { this.xs = a[0]; this.xe = a[1]; }
        else if (this.cmd === 0x45 && a.length === 4) { this.ys = a[0] | (a[1] << 8); this.ye = a[2] | (a[3] << 8); }
        else if (this.cmd === 0x4E) this.x = a[0];
        else if (this.cmd === 0x4F && a.length === 2) this.y = a[0] | (a[1] << 8);
    }
    _ram(ram, b) {
        if (this.x < this.rowBytes && this.y < this.height) ram[this.y * this.rowBytes + this.x] = b;
        const xInc = this.entry & 1, yInc = this.entry & 2;
        if (xInc ? this.x >= this.xe : this.x <= this.xe) { this.x = this.xs; this.y += yInc ? 1 : -1; }
        else this.x += xInc ? 1 : -1;
    }
    /** What the glass shows at x, y: [r, g, b]. */
    rgb(x, y) { return [[0, 0, 0], [255, 255, 255], [220, 0, 0]][this.glass[y * this.width + x]]; }
}

export class TSC2007 {
    constructor() { this.point = null; }       // { x, y } as fractions, or null
    touch(fx, fy) { this.point = fx === null || fx === undefined ? null : { x: Math.max(0, Math.min(1, fx)), y: Math.max(0, Math.min(1, fy)) }; }
    i2cTransfer(out, inLen) {
        if (out.length) this.fn = out[0] >> 4;
        if (!inLen) return new Uint8Array(0);
        const p = this.point;
        const v = this.fn === 12 ? (p ? p.x * 4095 : 0) : this.fn === 13 ? (p ? p.y * 4095 : 0) : this.fn === 14 ? (p ? 600 : 0) : this.fn === 15 ? (p ? 3000 : 4095) : 0;
        const n = Math.round(v) & 0xFFF;
        return new Uint8Array([n >> 4, (n & 0xF) << 4].slice(0, inLen));
    }
}

export class MAX17048 {
    constructor({ volts = 3.9, percent = 76 } = {}) { Object.assign(this, { volts, percent }); this.ptr = 0; this.regs = { 0x06: 0, 0x0C: 0x971C, 0x14: 0x00FF, 0x18: 0x9600, 0x1A: 0x0100 }; }
    i2cTransfer(out, inLen) {
        if (out.length) {
            this.ptr = out[0];
            if (out.length >= 3) {
                const v = (out[1] << 8) | out[2];
                if (this.ptr === 0xFE) { this.regs[0x1A] |= 0x0100; return null; }   // the reset command: the chip NAKs it
                if (this.ptr === 0x1A) this.regs[0x1A] = v & ~0x0100 & 0xFFFF;
                else this.regs[this.ptr] = v;
            } else if (out.length === 2) {
                if (this.ptr === 0x06) this.regs[0x06] = out[1] << 8;
            }
        }
        if (!inLen) return new Uint8Array(0);
        const word = { 0x02: Math.round(this.volts / 78.125e-6), 0x04: Math.round(this.percent * 256), 0x08: 0x0012, 0x16: 0, 0x19: 0x0100 }[this.ptr]
            ?? this.regs[this.ptr] ?? 0;
        const b = [(word >> 8) & 0xFF, word & 0xFF];
        return new Uint8Array(this.ptr === 0x19 ? [0x01] : b.slice(0, inLen));
    }
}

// Sensirion's CRC-8 (polynomial 0x31, initial 0xFF), one per 16-bit word.
const crc8 = (a, b) => { let c = 0xFF; for (const v of [a, b]) { c ^= v; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x31) & 0xFF : (c << 1) & 0xFF; } return c; };
const words = (list) => list.flatMap((w) => [(w >> 8) & 0xFF, w & 0xFF, crc8((w >> 8) & 0xFF, w & 0xFF)]);

export class STCC4 {
    constructor({ co2 = 600, celsius = 22, humidity = 45 } = {}) { Object.assign(this, { co2, celsius, humidity }); this.reply = []; }
    i2cTransfer(out, inLen) {
        if (out.length >= 2) {
            const cmd = (out[0] << 8) | out[1];
            if (cmd === 0x365B) this.reply = words([0x0901, 0x018A, 0x0000, 0x0000, 0x1234, 0x5678]);            // product ID, serial
            else if (cmd === 0xEC05) this.reply = words([this.co2, Math.round((this.celsius + 45) * 65535 / 175), Math.round((this.humidity + 6) * 65535 / 125), 0x0000]);
            else if (cmd === 0x278C) this.reply = words([0x0000]);                                                 // self test: passed
            else this.reply = [];
        }
        if (!inLen) return new Uint8Array(0);
        const r = new Uint8Array(inLen);
        r.set(this.reply.slice(0, inLen));
        return r;
    }
}

const si7021Crc = (bytes) => { let c = 0; for (const v of bytes) { c ^= v; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x131) & 0xFF : (c << 1) & 0xFF; } return c; };

export class Si7021 {
    constructor({ celsius = 22, humidity = 45 } = {}) { Object.assign(this, { celsius, humidity }); this.reply = []; }
    i2cTransfer(out, inLen) {
        if (out.length) {
            const c = out[0];
            const meas = (raw) => { const v = raw & 0xFFFC; this.reply = [v >> 8, v & 0xFF, si7021Crc([v >> 8, v & 0xFF])]; };
            if (c === 0xF5 || c === 0xE5) meas(Math.round((this.humidity + 6) * 65536 / 125));
            else if (c === 0xF3 || c === 0xE3 || c === 0xE0) meas(Math.round((this.celsius + 46.85) * 65536 / 175.72));
            else if (c === 0xE7) this.reply = [0x3A];
            else if (c === 0xFA) this.reply = [0x01, 0, 0x02, 0, 0x03, 0, 0x04, 0];
            else if (c === 0xFC) this.reply = [0x15, 0xFF, 0x00, 0, 0x00, 0, 0x00, 0];       // SNB_3 0x15: Si7021
            else if (c === 0x84) this.reply = [0x20];
            else if (c === 0xFE) this.reply = [];
        }
        if (!inLen) return new Uint8Array(0);
        const r = new Uint8Array(inLen);
        r.set(this.reply.slice(0, inLen));
        return r;
    }
}

// The Mini I2C Gamepad's buttons (seesaw pins) and joystick (ADC pins 14 and 15).
export const GAMEPAD_BUTTONS = { X: 6, Y: 2, A: 5, B: 1, SELECT: 0, START: 16 };

export class SeesawGamepad {
    constructor() { this.held = new Set(); this.joyX = 512; this.joyY = 512; this.base = 0; this.fn = 0; }
    press(name) { this.held.add(name); }
    release(name) { this.held.delete(name); }
    joystick(x, y) { this.joyX = Math.round(x); this.joyY = Math.round(y); }
    i2cTransfer(out, inLen) {
        if (out.length >= 2) { this.base = out[0]; this.fn = out[1]; }
        if (!inLen) return new Uint8Array(0);
        const r = new Uint8Array(inLen);
        const be = (v, n) => { for (let i = 0; i < Math.min(n, inLen); i++) r[i] = (v >>> (8 * (n - 1 - i))) & 0xFF; };
        if (this.base === 0x00 && this.fn === 0x01) be(0x87, 1);                         // HW_ID: ATtiny817
        else if (this.base === 0x00 && this.fn === 0x02) be((5743 << 16) | 0x2B1A, 4);   // VERSION: product 5743
        else if (this.base === 0x01 && this.fn === 0x04) {                               // GPIO bulk: buttons to GND, pulled up
            let bits = 0xFFFFFFFF;
            for (const n of this.held) bits &= ~(1 << GAMEPAD_BUTTONS[n]);
            be(bits >>> 0, 4);
        } else if (this.base === 0x09 && this.fn >= 0x07) {                              // ADC channel
            const pin = this.fn - 0x07;
            be(pin === 14 ? this.joyX : pin === 15 ? this.joyY : 0, 2);
        }
        return r;
    }
}
