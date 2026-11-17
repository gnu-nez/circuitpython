// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ssd1327.mjs — an SSD1327 4-bit grayscale OLED on I2C (128x128 at 0x3D or 0x3C), as
// CircuitPython's i2cdisplaybus and the adafruit_ssd1327 driver use it:
//
//   * I2C writes as the SSD1306's (js/devices/ssd1306.mjs): a control byte (0x80: one command byte
//     follows; 0x00: commands; 0x40: data), then bytes.
//   * Commands with their arguments: column range 0x15 (in bytes: two pixels each), row range 0x75,
//     remap 0xA0, start line 0xA1, offset 0xA2, normal/all on/all off/inverse 0xA4-0xA7, multiplex
//     0xA8, contrast 0x81, the gray table 0xB8 (15 levels), display off/on 0xAE/0xAF; the timing and
//     power ones (0xAB, 0xB1, 0xB3, 0xB6, 0xBC, 0xBE, 0xD5, 0xFD) accepted.
//   * RAM: 64 bytes by 128 rows, each byte two pixels, the left one in the high nibble; data fills the
//     column range, then the next row (horizontal addressing, as the driver sets).  The driver's remap
//     (0x53) is upright on Adafruit's module, so the RAM is drawn as it is.

const ARGS = { 0x15: 2, 0x75: 2, 0xA0: 1, 0xA1: 1, 0xA2: 1, 0xA8: 1, 0x81: 1, 0xAB: 1, 0xB1: 1, 0xB3: 1, 0xB6: 1, 0xB8: 15, 0xBC: 1, 0xBE: 1, 0xD5: 1, 0xFD: 1 };

export class SSD1327 {
    constructor({ width = 128, height = 128 } = {}) {
        this.width = width; this.height = height;
        this.ram = new Uint8Array(64 * 128);
        this.on = false; this.contrast = 0x7F; this.mode = 0xA4;
        this.colStart = 0; this.colEnd = 63; this.rowStart = 0; this.rowEnd = 127; this.col = 0; this.row = 0;
        this.gray = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 13, 17, 22, 28, 35, 43].map((v) => v * 4);     // a default gray table
        this.pending = null; this.updates = 0;
    }
    i2cTransfer(out, inLen) {
        let i = 0;
        while (i < out.length) {
            const control = out[i++], data = (control & 0x40) !== 0;
            if (control & 0x80) { if (i < out.length) { data ? this._data(out[i]) : this._command(out[i]); i++; } }
            else for (; i < out.length; i++) data ? this._data(out[i]) : this._command(out[i]);
        }
        if (out.length) this.updates++;
        return new Uint8Array(inLen);
    }
    _command(b) {
        if (this.pending) {
            this.pending.args.push(b);
            if (this.pending.args.length === this.pending.need) { const p = this.pending; this.pending = null; this._run(p.cmd, p.args); }
            return;
        }
        if (ARGS[b]) { this.pending = { cmd: b, need: ARGS[b], args: [] }; return; }
        this._run(b, []);
    }
    _run(c, a) {
        if (c === 0xAE || c === 0xAF) this.on = c === 0xAF;
        else if (c >= 0xA4 && c <= 0xA7) this.mode = c;
        else if (c === 0x81) this.contrast = a[0];
        else if (c === 0x15) { this.colStart = a[0] & 63; this.colEnd = a[1] & 63; this.col = this.colStart; }
        else if (c === 0x75) { this.rowStart = a[0] & 127; this.rowEnd = a[1] & 127; this.row = this.rowStart; }
        else if (c === 0xB8) this.gray = [0, ...a.map((v) => v & 0x3F)];
    }
    _data(b) {
        this.ram[this.row * 64 + this.col] = b;
        if (this.col >= this.colEnd) { this.col = this.colStart; this.row = this.row >= this.rowEnd ? this.rowStart : this.row + 1; } else this.col++;
    }
    /** The gray level (0-15) the viewer sees at (x, y). */
    level(x, y) {
        if (!this.on || x < 0 || y < 0 || x >= this.width || y >= this.height || this.mode === 0xA6) return 0;
        if (this.mode === 0xA5) return 15;
        const b = this.ram[y * 64 + (x >> 1)], v = x & 1 ? b & 0x0F : b >> 4;
        return this.mode === 0xA7 ? 15 - v : v;
    }
    paint(rgba) {
        const top = this.gray[15] || 1, scale = 60 + 195 * (this.contrast / 255);
        for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
            const o = (y * this.width + x) * 4, v = Math.round(scale * (this.gray[this.level(x, y)] || 0) / top);
            rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255;
        }
    }
}
