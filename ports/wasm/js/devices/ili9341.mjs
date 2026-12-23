// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ili9341.mjs — an ILI9341 TFT controller (and MIPI-compatible
// ones) on an 8-bit parallel bus: commands and data as busdisplay sends them.
// It keeps a 16-bit (RGB565) frame of width x height in the controller's
// column/page addressing (MADCTL's exchange bit decides which is which), and
// counts updates so a view can redraw when something changed.
//
//   0x01 SWRESET, 0x11 SLPOUT, 0x28/0x29 DISPOFF/ON, 0x36 MADCTL, 0x3A COLMOD,
//   0x2A CASET, 0x2B PASET, 0x2C RAMWR (16-bit pixels, high byte first)

export class ILI9341 {
    constructor({ data0, width = 320, height = 240 } = {}) {
        this.data0 = data0;
        this.width = width;
        this.height = height;
        this.frame = new Uint16Array(width * height);
        this.reset();
    }

    reset() {
        this.cmd = 0;
        this.args = [];
        this.on = false;
        this.awake = false;
        this.madctl = 0;
        this.col = [0, this.width - 1];
        this.row = [0, this.height - 1];
        this.x = 0; this.y = 0;
        this.pending = -1;          // a high byte waiting for its low byte
        this.updates = 0;
    }

    onParallel(isCommand, bytes) {
        if (isCommand) {
            for (const b of bytes) this._command(b);
            return;
        }
        if (this.cmd === 0x2C || this.cmd === 0x3C) { this._pixels(bytes); return; }
        for (const b of bytes) {
            this.args.push(b);
            this._args();
        }
    }

    _command(b) {
        this.cmd = b; this.args = []; this.pending = -1;
        if (b === 0x01) { const f = this.frame; this.reset(); this.frame = f; }
        else if (b === 0x11) this.awake = true;
        else if (b === 0x10) this.awake = false;
        else if (b === 0x29) { this.on = true; this.updates++; }
        else if (b === 0x28) { this.on = false; this.updates++; }
        else if (b === 0x2C) { this.x = this.col[0]; this.y = this.row[0]; }
    }

    _args() {
        const a = this.args;
        if (this.cmd === 0x36 && a.length === 1) this.madctl = a[0];
        else if (this.cmd === 0x2A && a.length === 4) this.col = [(a[0] << 8) | a[1], (a[2] << 8) | a[3]];
        else if (this.cmd === 0x2B && a.length === 4) this.row = [(a[0] << 8) | a[1], (a[2] << 8) | a[3]];
    }

    _pixels(bytes) {
        const w = this.width, h = this.height, f = this.frame;
        for (const b of bytes) {
            if (this.pending < 0) { this.pending = b; continue; }
            const v = (this.pending << 8) | b;
            this.pending = -1;
            if (this.x < w && this.y < h) f[this.y * w + this.x] = v;
            if (++this.x > this.col[1]) { this.x = this.col[0]; if (++this.y > this.row[1]) this.y = this.row[0]; }
        }
        this.updates++;
    }

    /** RGB of one pixel (for tests). */
    rgb(x, y) {
        const v = this.frame[y * this.width + x];
        return [((v >> 11) & 31) * 255 / 31 | 0, ((v >> 5) & 63) * 255 / 63 | 0, (v & 31) * 255 / 31 | 0];
    }
}
