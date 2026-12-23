// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/il0373.mjs — the original MagTag's e-paper controller, an
// IL0373 driving a 2.9" 128x296 panel in 4-level grayscale.  Same interface
// as ssd1680.mjs (glass, refreshCount, history, landscape(), tick(), BUSY),
// so the board view, tests and MCP don't care which panel is fitted.
//
// What CircuitPython's board.c does with it (boards/.../board.c):
//   * detection: a bit-banged read of SSD1680 register 0x2E.  The IL0373 has
//     no such register and doesn't drive the data line, which reads 0xFF, so
//     board.c picks the IL0373 sequences.
//   * start sequence: power setting (0x01), booster (0x06), power on (0x04),
//     panel setting (0x00), CDI (0x50), PLL (0x30), resolution (0x61:
//     128 x 296), VCM DC (0x82), and the five waveform tables (0x20-0x24).
//   * a refresh: DTM1 (0x10) and DTM2 (0x13), each a whole frame, rows of
//     128 pixels, 1 bit per pixel, then display refresh (0x12).
//   * stop sequence: CDI, VCM DC, power off (0x02).
// BUSY is active low on the IL0373 (busy_state false in board.c).
//
// Gray levels: each pixel's DTM1 and DTM2 bits pick one of the four pixel
// tables board.c loads (0x21-0x24, with panel setting REG_EN), and what that
// table, with the VCOM table, does to the pixel's grey decides its new level
// (js/devices/il0373-waveform.mjs): so a table with its polarity or its
// greys the wrong way round shows wrong greys, a table without a reset leaves
// ghosts, and the refresh lasts as long as the tables at the PLL's frame rate
// (board.c's: 102 frames at 50 Hz, 2.04 s; BUSY low meanwhile; the page plays
// the flash).  Unlike the SSD1680's, that time follows from the datasheet, so
// it's BUSY's by default (tableTiming).  With the tables from OTP (REG_EN
// clear) or missing, the level is (DTM1 bit << 1) | DTM2 bit, 0 black .. 3
// white, and the refresh takes refreshMs.

import { il0373Waveform } from './il0373-waveform.mjs';

const PANEL_WIDTH = 128;     // native: 128 columns ...
const PANEL_HEIGHT = 296;    // ... by 296 rows

export class IL0373 {
    constructor(pins, { refreshMs = 1000, tableTiming = true } = {}) {
        this.tableTiming = tableTiming;
        this.kind = 'IL0373';
        this.pins = pins;
        this.csPin = pins.cs;
        this.clockPin = pins.sck;
        this.refreshMs = refreshMs;
        this.width = PANEL_WIDTH;
        this.height = PANEL_HEIGHT;
        this.dtm1 = new Uint8Array((PANEL_WIDTH / 8) * PANEL_HEIGHT);
        this.dtm2 = new Uint8Array((PANEL_WIDTH / 8) * PANEL_HEIGHT);
        this.glass = new Uint8Array(PANEL_WIDTH * PANEL_HEIGHT).fill(3);
        this.refreshCount = 0;
        this.history = [];
        this.detectedBy = null;
        this.luts = {};              // 0x20-0x24 as loaded
        this.waveform = null;        // their effect, decoded at a refresh
        this._flash = null;          // while refreshing: the waveform's steps
        this.flashImage = null;      // ... and the image of the step reached (tick)
        this.flashStep = -1;
        this._registerDefaults();
        this.log = [];
        this._bus = null;
        this._now = 0;
        this._busyUntil = 0;
        this._pendingImage = null;
        this._asleep = false;
        this._bitbang = null;
        this._resetState();
    }

    attach(bus) {
        this._bus = bus;
        bus.drivePin(this.pins.busy, 1);          // idle: high (BUSY is active low)
    }

    // The registers a hardware reset sets back (the datasheet's defaults).
    _registerDefaults() {
        this.luts = {};
        this.panelSetting = 0x0F;    // REG_EN clear: the tables from OTP
        this.power = null;           // 0x01's bytes
        this.pll = 0x3C;             // 50 Hz
        this.waveform = null;
    }

    _resetState() {
        this._command = null;
        this._args = [];
        this._plane = null;
        this._index = 0;
        this._poweredOn = false;
    }

    _setBusy(ms) {
        if (this._bus) this._now = this._bus.now();
        this._busyUntil = Math.max(this._busyUntil, this._now + ms);
        if (this._bus) this._bus.drivePin(this.pins.busy, 0);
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
        if (this._bus) this._bus.drivePin(this.pins.busy, this._busyUntil ? 0 : 1);
    }

    // ── pins: reset, and the detection read meant for an SSD1680 ──

    onPinChanged(pin, value, bus) {
        const p = this.pins;
        if (pin === p.reset && value === 0) {
            this._resetState();
            this._registerDefaults();
            this._asleep = false;
            return;
        }
        if (pin === p.cs) {
            this._bitbang = value === 0 && bus.readPin(p.dc) === 0 ? { bits: 0, count: 0, reading: false } : null;
            return;
        }
        const bb = this._bitbang;
        if (!bb) return;
        if (pin === p.dc && value === 1 && bb.count === 8) {
            // The MCU now reads the data line.  The IL0373 doesn't drive it,
            // and it reads high (0xFF) until CS goes high again.
            if (bb.bits === 0x2E) this.detectedBy = 'User ID read: no answer (reads 0xff), so board.c chose the IL0373';
            bb.reading = true;
            bus.drivePin(p.mosi, 1);
            return;
        }
        if (pin === p.sck) {
            if (bb.reading) bus.drivePin(p.mosi, 1);
            else if (value === 1 && bb.count < 8) {
                bb.bits = ((bb.bits << 1) | bus.readPin(p.mosi)) & 0xFF;
                bb.count++;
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
        return null;
    }

    _startCommand(cmd) {
        this._finishCommand();
        this._command = cmd;
        this._args = [];
        if (this._asleep) return;
        switch (cmd) {
            case 0x10: this._plane = this.dtm1; this._index = 0; break;      // DTM1
            case 0x13: this._plane = this.dtm2; this._index = 0; break;      // DTM2
            case 0x04: this._poweredOn = true; this._setBusy(20); break;     // power on
            case 0x02: this._poweredOn = false; this._setBusy(20); break;    // power off
            case 0x12: {                                                     // display refresh
                const levels = this.render();
                const w = this._waveformNow();
                if (w) {
                    // Each pixel's table, run from what the glass shows now.
                    const start = this.glass;
                    this._pendingImage = levels.map((l, i) => w.table[l][start[i]]);
                    const ms = this.tableTiming ? w.ms : this.refreshMs;
                    const scale = w.ms ? ms / w.ms : 0;
                    this._flash = { from: this._bus ? this._bus.now() : this._now, lut: levels, start,
                        steps: w.steps.map((s) => ({ atMs: s.atMs * scale, levels: s.levels })) };
                    this._setBusy(ms);
                } else {
                    this._pendingImage = levels;
                    this._setBusy(this.refreshMs);
                }
                this.log.push('refresh');
                break;
            }
            default: this._plane = null;
        }
    }

    _data(byte) {
        if (this._asleep) return;
        if (this._plane) {
            if (this._index < this._plane.length) this._plane[this._index++] = byte;
            return;
        }
        this._args.push(byte);
    }

    _finishCommand() {
        const cmd = this._command, a = this._args;
        if (cmd === null) return;
        if (cmd === 0x07 && a[0] === 0xA5) this._asleep = true;            // deep sleep: only RESET wakes it
        if (cmd >= 0x20 && cmd <= 0x24) { this.luts[cmd] = Uint8Array.from(a); this.waveform = null; }
        if (cmd === 0x00 && a.length >= 1) { this.panelSetting = a[0]; this.waveform = null; }
        if (cmd === 0x01 && a.length >= 5) { this.power = a.slice(); this.waveform = null; }
        if (cmd === 0x30 && a.length >= 1) { this.pll = a[0]; this.waveform = null; }
        if (cmd === 0x61 && a.length >= 3) this.resolution = [a[0], (a[1] << 8) | a[2]];
        this._command = null;
        this._plane = null;
    }

    // The tables' effect, if the panel uses the registers' tables and all four
    // pixel tables are loaded (decoded once until one of them changes).
    _waveformNow() {
        if (!(this.panelSetting & 0x20)) return null;
        if (![0x21, 0x22, 0x23, 0x24].every((r) => this.luts[r]?.length)) return null;
        if (!this.waveform) this.waveform = il0373Waveform(this.luts, this.pll, this.power);
        return this.waveform;
    }

    // The flash: the image of the step reached at nowMs (as ssd1680.mjs).
    _flashAt(nowMs) {
        const f = this._flash, t = nowMs - f.from;
        let k = -1;
        for (let i = 0; i < f.steps.length; i++) { if (f.steps[i].atMs <= t) k = i; else break; }
        if (k === this.flashStep && this.flashImage) return;
        this.flashStep = k;
        const levels = k < 0 ? null : f.steps[k].levels;
        this.flashImage = levels ? f.lut.map((l, i) => levels[l][f.start[i]]) : f.start;
    }

    /** What the glass shows now (the flash during a refresh with the tables). */
    visible() {
        return (this._busyUntil && this.flashImage) ? this.flashImage : this.glass;
    }

    render() {
        const img = new Uint8Array(PANEL_WIDTH * PANEL_HEIGHT);
        const rowBytes = PANEL_WIDTH / 8;
        for (let y = 0; y < PANEL_HEIGHT; y++) {
            for (let x = 0; x < PANEL_WIDTH; x++) {
                const i = y * rowBytes + (x >> 3), bit = 7 - (x & 7);
                img[y * PANEL_WIDTH + x] = (((this.dtm1[i] >> bit) & 1) << 1) | ((this.dtm2[i] >> bit) & 1);
            }
        }
        return img;
    }

    /** The glass as a viewer sees it with the board upright: 296x128 (as ssd1680.mjs). */
    landscape(img = this.glass) {
        const out = new Uint8Array(PANEL_WIDTH * PANEL_HEIGHT);
        for (let y = 0; y < PANEL_HEIGHT; y++) {
            for (let x = 0; x < PANEL_WIDTH; x++) {
                out[x * PANEL_HEIGHT + (PANEL_HEIGHT - 1 - y)] = img[y * PANEL_WIDTH + x];
            }
        }
        return { width: PANEL_HEIGHT, height: PANEL_WIDTH, levels: out };
    }
}
