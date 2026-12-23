// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ssd1680.mjs — model of an SSD1680 e-paper controller with a
// 2.9" 128x296 4-level grayscale panel, as on the Adafruit MagTag (2025).
//
// What it models, as seen from the MCU:
//   * SPI commands and data (D/C pin low = command), chip select, the
//     hardware reset pin, and the BUSY output (high while busy).
//   * The User ID read that CircuitPython's MagTag board.c bit-bangs on the
//     data line at boot to tell panel types apart.
//   * Both RAM planes, RAM windows (0x44/0x45), address counters
//     (0x4E/0x4F), data entry mode (0x11), soft reset (0x12), deep sleep
//     (0x10, left only by a hardware reset) and display update (0x20).
//   * The image on the glass: updated when a refresh completes, kept through
//     resets and deep sleep, like real e-paper.
//
// Gray levels: CircuitPython writes luma bit 7 to the black/white RAM and
// bit 6 to the "red" RAM.  Each pixel's two bits pick one of the waveforms in
// the table the driver sends (command 0x32, 153 bytes: board.c's start
// sequence), and what that waveform does to the pixel's grey decides its new
// level (js/devices/ssd1680-waveform.mjs): so a table with its polarity or its
// grey levels the wrong way round shows wrong greys, and a table without a
// reset phase leaves ghosts.  The table's timing groups give the refresh's
// frames exactly, and its steps (the flash the page plays); their duration in
// milliseconds depends on the frame-rate codes, whose table the datasheet
// doesn't give, so it's only an estimate (waveform.ms).  BUSY therefore stays
// high for refreshMs, as before, with the flash's steps scaled to it, unless
// the model is made with tableTiming: true.  With no table sent (or after a
// soft reset) the panel's own: the level is (bw << 1) | red, 0 black ... 3
// white.

import { LUT_BYTES, decodeLut, waveformTable, sourceVolts } from './ssd1680-waveform.mjs';

const RAM_BYTES_PER_ROW = 32;    // 250 sources rounded up to whole bytes
const RAM_ROWS = 296;            // gates
const PANEL_WIDTH = 128;         // visible sources (native orientation)
const PANEL_HEIGHT = 296;

export class SSD1680 {
    /**
     * @param {object} pins  {cs, dc, reset, busy, sck, mosi} GPIO numbers
     * @param {object} [options]
     *   userId     byte returned by the User ID read (0x44: FPC-7519 rev.b,
     *              which uses RAM column offset 8; 0x00: earlier panel)
     *   refreshMs  how long BUSY stays high after a display update
     *   tableTiming  BUSY for as long as the waveform table's timing (an estimate)
     */
    constructor(pins, { userId = 0x44, refreshMs = 1000, tableTiming = false } = {}) {
        this.tableTiming = tableTiming;
        this.kind = 'SSD1680';
        this.pins = pins;
        this.csPin = pins.cs;            // for HardwareBus SPI routing
        this.clockPin = pins.sck;
        this.userId = userId;
        this.columnOffset = (userId === 0x00) ? 0 : 1;   // in RAM bytes (8 px)
        this.refreshMs = refreshMs;
        this.bw = new Uint8Array(RAM_BYTES_PER_ROW * RAM_ROWS);
        this.red = new Uint8Array(RAM_BYTES_PER_ROW * RAM_ROWS);
        this.glass = new Uint8Array(PANEL_WIDTH * PANEL_HEIGHT).fill(3);  // white
        this.refreshCount = 0;
        this.history = [];               // the glass after each refresh
        this.detectedBy = null;          // how the last User ID read went
        this.log = [];
        this._bus = null;
        this._now = 0;
        this._busyUntil = 0;
        this._pendingImage = null;
        this.lut = null;                 // the waveform table the driver sent (0x32), or null
        this.waveform = null;            // decoded: { table, steps, ms, frames }
        this._flash = null;              // while refreshing: the waveform's steps
        this.flashImage = null;          // ... and the image of the step reached (tick)
        this.flashStep = -1;
        this._resetState();
        this._bitbang = null;
        this._asleep = false;
    }

    attach(bus) {
        this._bus = bus;
        bus.drivePin(this.pins.busy, 0);
    }

    // ── controller state ──

    _resetState() {
        this._command = null;
        this._args = [];
        this._entryMode = 0x03;           // X increment, Y increment, X first
        this._xStart = 0; this._xEnd = RAM_BYTES_PER_ROW - 1;
        this._yStart = 0; this._yEnd = RAM_ROWS - 1;
        this._x = 0; this._y = 0;
        this._writing = null;             // 'bw' | 'red' while 0x24/0x26 data flows
    }

    _setBusy(ms) {
        if (this._bus) this._now = this._bus.now();
        this._busyUntil = Math.max(this._busyUntil, this._now + ms);
        if (this._bus) this._bus.drivePin(this.pins.busy, 1);
    }

    tick(nowMs) {
        this._now = nowMs;
        if (this._flash && this._busyUntil && nowMs < this._busyUntil) this._flashAt(nowMs);
        if (this._busyUntil && nowMs >= this._busyUntil) {
            this._busyUntil = 0;
            if (this._pendingImage) {
                this.glass = this._pendingImage;
                this._pendingImage = null;
                this._flash = null;
                this.flashImage = null;
                this.flashStep = -1;
                this.refreshCount++;
                this.history.push(this.glass);
            }
        }
        // Re-assert BUSY every frame (a pin reset in C must not lose it).
        if (this._bus) this._bus.drivePin(this.pins.busy, this._busyUntil ? 1 : 0);
    }

    // ── pins: reset, and the bit-banged User ID read ──

    onPinChanged(pin, value, bus) {
        const p = this.pins;
        if (pin === p.reset && value === 0) {
            this._resetState();
            this._asleep = false;          // only a hardware reset ends deep sleep
            return;
        }
        if (pin === p.cs) {
            if (value === 0 && bus.readPin(p.dc) === 0) {
                this._bitbang = { bits: 0, count: 0, reading: false, out: 0, outBits: 0 };
            } else if (value === 1) {
                this._bitbang = null;
            }
            return;
        }
        const bb = this._bitbang;
        if (!bb) return;
        if (pin === p.dc && value === 1 && bb.count === 8) {
            // Command clocked in; the controller now drives the data line.
            if (bb.bits === 0x2E) {
                bb.reading = true;
                bb.out = this.userId;
                bb.outBits = 0;
                this.detectedBy = `User ID read: answered 0x${this.userId.toString(16).padStart(2, '0')}`;
                bus.drivePin(p.mosi, (bb.out >> 7) & 1);
            }
            return;
        }
        if (pin === p.sck) {
            if (!bb.reading && value === 1 && bb.count < 8) {
                bb.bits = ((bb.bits << 1) | bus.readPin(p.mosi)) & 0xFF;
                bb.count++;
            } else if (bb.reading && value === 0) {
                bb.outBits++;
                if (bb.outBits < 8) bus.drivePin(p.mosi, (bb.out >> (7 - bb.outBits)) & 1);
            }
        }
    }

    // ── SPI ──

    spiTransfer(out, len, fill, bus) {
        if (!out) return null;
        const isCommand = bus.readPin(this.pins.dc) === 0;
        for (const byte of out) {
            if (isCommand) this._startCommand(byte);
            else this._data(byte);
        }
        return null;                       // the SSD1680 doesn't answer on MISO here
    }

    _startCommand(cmd) {
        this._finishCommand();
        if (this._asleep) return;
        this._command = cmd;
        this._args = [];
        this._writing = null;
        switch (cmd) {
            case 0x12:                     // SW reset: defaults (the panel's own waveform), busy briefly
                this._resetState();
                this.lut = null;
                this.waveform = null;
                this.sourceVoltage = null;
                this._setBusy(10);
                break;
            case 0x32: this._lutBytes = []; break;   // the waveform table follows
            case 0x24: this._writing = 'bw'; break;
            case 0x26: this._writing = 'red'; break;
            case 0x20: {                   // master activation: refresh the glass
                if (this.waveform) {
                    // Each pixel's waveform, run from what the glass shows now.
                    const lut = this.render().map((lvl) => ((lvl & 1) << 1) | (lvl >> 1));   // 2 * red + bw
                    const start = this.glass;
                    const end = this.waveform.table;
                    this._pendingImage = lut.map((l, i) => end[l][start[i]]);
                    const ms = this.tableTiming ? this.waveform.ms : this.refreshMs;
                    const scale = this.waveform.ms ? ms / this.waveform.ms : 0;
                    const steps = this.waveform.steps.map((s) => ({ atMs: s.atMs * scale, levels: s.levels }));
                    this._flash = { from: this._bus ? this._bus.now() : this._now, lut, start, steps };
                    this._setBusy(ms);
                } else {
                    this._pendingImage = this.render();
                    this._setBusy(this.refreshMs);
                }
                this.log.push('refresh');
                break;
            }
        }
    }

    _data(byte) {
        if (this._asleep || this._command === null) return;
        if (this._writing) {
            this._writeRam(this._writing === 'bw' ? this.bw : this.red, byte);
            return;
        }
        if (this._command === 0x32) {
            if (this._lutBytes.length < LUT_BYTES) this._lutBytes.push(byte);
            if (this._lutBytes.length === LUT_BYTES) {
                this.lut = Uint8Array.from(this._lutBytes);
                this._decodeWaveform();
            }
            return;
        }
        this._args.push(byte);
        const a = this._args;
        switch (this._command) {
            case 0x11: this._entryMode = a[0] & 0x07; break;
            case 0x44:
                if (a.length === 2) { this._xStart = a[0] & 0x3F; this._xEnd = a[1] & 0x3F; }
                break;
            case 0x45:
                if (a.length === 4) {
                    this._yStart = (a[0] | (a[1] << 8)) & 0x1FF;
                    this._yEnd = (a[2] | (a[3] << 8)) & 0x1FF;
                }
                break;
            case 0x4E: this._x = a[0] & 0x3F; break;
            case 0x4F: if (a.length === 2) this._y = (a[0] | (a[1] << 8)) & 0x1FF; break;
            case 0x10: if ((a[0] & 0x03) !== 0) this._asleep = true; break;
            case 0x04:                     // source voltages: the waveform's strength
                if (a.length === 3) { this.sourceVoltage = a.slice(); if (this.lut) this._decodeWaveform(); }
                break;
        }
    }

    _decodeWaveform() {
        const decoded = decodeLut(this.lut);
        const volts = sourceVolts(this.sourceVoltage);
        const { table, steps } = waveformTable(decoded, volts);
        this.waveform = { table, steps, ms: decoded.ms, frames: decoded.frames, volts };
    }

    _finishCommand() {
        this._command = null;
        this._writing = null;
    }

    _writeRam(ram, byte) {
        if (this._x < RAM_BYTES_PER_ROW && this._y < RAM_ROWS) {
            ram[this._y * RAM_BYTES_PER_ROW + this._x] = byte;
        }
        // Advance the address counters within the window (data entry mode).
        const xInc = this._entryMode & 0x01, yInc = this._entryMode & 0x02;
        const xFirst = (this._entryMode & 0x04) === 0;
        const stepX = () => {
            if (xInc) { if (this._x >= this._xEnd) { this._x = this._xStart; return true; } this._x++; }
            else { if (this._x <= this._xEnd) { this._x = this._xStart; return true; } this._x--; }
            return false;
        };
        const stepY = () => {
            if (yInc) { if (this._y >= this._yEnd) { this._y = this._yStart; return true; } this._y++; }
            else { if (this._y <= this._yEnd) { this._y = this._yStart; return true; } this._y--; }
            return false;
        };
        if (xFirst) { if (stepX()) stepY(); } else { if (stepY()) stepX(); }
    }

    // ── the image ──

    /** RAM contents as panel levels (0..3), native 128x296, row-major. */
    render() {
        const img = new Uint8Array(PANEL_WIDTH * PANEL_HEIGHT);
        for (let y = 0; y < PANEL_HEIGHT; y++) {
            for (let x = 0; x < PANEL_WIDTH; x++) {
                const i = y * RAM_BYTES_PER_ROW + this.columnOffset + (x >> 3);
                const bit = 7 - (x & 7);
                const bw = (this.bw[i] >> bit) & 1;
                const red = (this.red[i] >> bit) & 1;
                img[y * PANEL_WIDTH + x] = (bw << 1) | red;
            }
        }
        return img;
    }

    // The flash: the image of the waveform step reached at nowMs (computed in
    // tick(), so the page's copy of the model in the worker mode gets it in
    // its snapshot as flashImage, with flashStep).
    _flashAt(nowMs) {
        const f = this._flash;
        const t = nowMs - f.from;
        let k = -1;
        for (let i = 0; i < f.steps.length; i++) { if (f.steps[i].atMs <= t) k = i; else break; }
        if (k === this.flashStep && this.flashImage) return;
        this.flashStep = k;
        const levels = k < 0 ? null : f.steps[k].levels;
        this.flashImage = levels ? f.lut.map((l, i) => levels[l][f.start[i]]) : f.start;
    }

    /** What the glass shows now: during a refresh with a waveform table, the step
     *  the refresh's flash has reached (for the page); else the glass. */
    visible() {
        return (this._busyUntil && this.flashImage) ? this.flashImage : this.glass;
    }

    /** The glass as a viewer sees it with the board upright: 296x128. */
    landscape(img = this.glass) {
        // Native (column x, row y) appears at viewer (column 295 - y, row x):
        // the panel turned 90 degrees clockwise, which is what CircuitPython's
        // rotation 270 shows upright (sim_tests: t03_orientation).
        const out = new Uint8Array(PANEL_WIDTH * PANEL_HEIGHT);
        for (let y = 0; y < PANEL_HEIGHT; y++) {
            for (let x = 0; x < PANEL_WIDTH; x++) {
                out[x * PANEL_HEIGHT + (PANEL_HEIGHT - 1 - y)] = img[y * PANEL_WIDTH + x];
            }
        }
        return { width: PANEL_HEIGHT, height: PANEL_WIDTH, levels: out };
    }
}
