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
// Gray levels: the two planes form each pixel's 2-bit level as on the
// SSD1680 path, (DTM1 bit << 1) | DTM2 bit, 0 black .. 3 white.  CircuitPython
// writes the planes the same way for both controllers, and the waveform
// tables board.c loads make those levels the right grays.  (Decoding the
// tables to check this is FUTURE-WORK item "E-paper waveform table".)

const PANEL_WIDTH = 128;     // native: 128 columns ...
const PANEL_HEIGHT = 296;    // ... by 296 rows

export class IL0373 {
    constructor(pins, { refreshMs = 1000 } = {}) {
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
        this.luts = {};              // 0x20-0x24 as loaded, for a future waveform decode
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
        if (this._busyUntil && nowMs >= this._busyUntil) {
            this._busyUntil = 0;
            if (this._pendingImage) {
                this.glass = this._pendingImage;
                this._pendingImage = null;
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
            case 0x12:                                                       // display refresh
                this._pendingImage = this.render();
                this._setBusy(this.refreshMs);
                break;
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
        if (cmd >= 0x20 && cmd <= 0x24) this.luts[cmd] = Uint8Array.from(a);
        if (cmd === 0x61 && a.length >= 3) this.resolution = [a[0], (a[1] << 8) | a[2]];
        this._command = null;
        this._plane = null;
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
