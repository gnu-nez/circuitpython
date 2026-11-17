// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ssd1306.mjs — an SSD1306 monochrome OLED on I2C (128x64 at 0x3D, 128x32 at 0x3C), as
// CircuitPython's i2cdisplaybus and the adafruit_displayio_ssd1306 driver use it:
//
//   * I2C writes: a control byte, then bytes.  0x80: one command byte follows, then another control
//     byte (i2cdisplaybus sends each command byte so: 0x80 cmd 0x80 arg ...); 0x00: the rest are
//     command bytes; 0x40: the rest are display RAM data.
//   * Commands, with their arguments: display on/off (0xAF/0xAE), contrast (0x81), normal/inverse
//     (0xA6/0xA7), entire display on (0xA5/0xA4), addressing mode (0x20: horizontal, vertical,
//     page), column and page ranges (0x21, 0x22), page mode's page and column starts (0xB0-0xB7,
//     0x00-0x1F), start line (0x40-0x7F), segment remap (0xA0/0xA1), COM scan direction (0xC0/0xC8),
//     multiplex ratio (0xA8), display offset (0xD3), and the timing and power ones (0xD5, 0xD9, 0xDA,
//     0xDB, 0x8D, 0xAD), accepted; scrolling (0x26-0x2F, 0xA3) is accepted and not animated.
//   * RAM: 128 columns by 8 pages; each byte is a column of 8 pixels, the top one in bit 0.
//   * What the viewer sees (pixel(x, y)): Adafruit's modules mount the glass so that segment remap
//     (0xA1) with a reversed COM scan (0xC8), the driver's settings, is upright; either one the other
//     way flips that axis.  Off (0xAE) is dark; 0xA7 inverts; 0xA5 lights every pixel.

const ARGS = { 0x81: 1, 0x20: 1, 0x21: 2, 0x22: 2, 0xA8: 1, 0xD3: 1, 0xD5: 1, 0xD9: 1, 0xDA: 1, 0xDB: 1, 0x8D: 1, 0xAD: 1,
    0x26: 6, 0x27: 6, 0x29: 5, 0x2A: 5, 0xA3: 2 };

export class SSD1306 {
    constructor({ width = 128, height = 64 } = {}) {
        this.width = width; this.height = height;
        this.ram = new Uint8Array(128 * 8);
        this.on = false; this.contrast = 0x7F; this.inverse = false; this.entireOn = false;
        this.mode = 2;                          // page addressing, the chip's own default
        this.colStart = 0; this.colEnd = 127; this.pageStart = 0; this.pageEnd = 7;
        this.col = 0; this.page = 0;
        this.segRemap = false; this.comReverse = false; this.startLine = 0; this.offset = 0; this.mux = 63;
        this.pending = null;                    // a command waiting for its arguments
        this.updates = 0;                       // counts changes, for the Parts card's repaint
    }

    i2cTransfer(out, inLen) {
        let i = 0;
        while (i < out.length) {
            const control = out[i++];
            const data = (control & 0x40) !== 0, single = (control & 0x80) !== 0;
            if (single) {                       // Co = 1: one byte, then another control byte
                if (i < out.length) { data ? this._data(out[i]) : this._command(out[i]); i++; }
            } else {                            // Co = 0: the rest of this write
                for (; i < out.length; i++) data ? this._data(out[i]) : this._command(out[i]);
            }
        }
        if (out.length) this.updates++;
        return new Uint8Array(inLen);           // a read gets the status byte: 0 (on, not busy)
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
        else if (c === 0x81) this.contrast = a[0];
        else if (c === 0xA6 || c === 0xA7) this.inverse = c === 0xA7;
        else if (c === 0xA4 || c === 0xA5) this.entireOn = c === 0xA5;
        else if (c === 0x20) this.mode = a[0] & 3;
        else if (c === 0x21) { this.colStart = a[0] & 127; this.colEnd = a[1] & 127; this.col = this.colStart; }
        else if (c === 0x22) { this.pageStart = a[0] & 7; this.pageEnd = a[1] & 7; this.page = this.pageStart; }
        else if (c >= 0xB0 && c <= 0xB7) this.page = c & 7;
        else if (c <= 0x0F) this.col = (this.col & 0xF0) | c;
        else if (c >= 0x10 && c <= 0x1F) this.col = ((c & 0x0F) << 4) | (this.col & 0x0F);
        else if (c >= 0x40 && c <= 0x7F) this.startLine = c & 0x3F;
        else if (c === 0xA0 || c === 0xA1) this.segRemap = c === 0xA1;
        else if (c === 0xC0 || c === 0xC8) this.comReverse = c === 0xC8;
        else if (c === 0xA8) this.mux = a[0] & 0x3F;
        else if (c === 0xD3) this.offset = a[0] & 0x3F;
        // (0xD5, 0xD9, 0xDA, 0xDB, 0x8D, 0xAD, scrolling: accepted, nothing to show)
    }

    _data(b) {
        this.ram[this.page * 128 + (this.col & 127)] = b;
        if (this.mode === 0) {                  // horizontal: across the column range, then the next page
            if (this.col >= this.colEnd) { this.col = this.colStart; this.page = this.page >= this.pageEnd ? this.pageStart : this.page + 1; } else this.col++;
        } else if (this.mode === 1) {           // vertical: down the page range, then the next column
            if (this.page >= this.pageEnd) { this.page = this.pageStart; this.col = this.col >= this.colEnd ? this.colStart : this.col + 1; } else this.page++;
        } else {                                // page: along the page, wrapping at its end
            this.col = (this.col + 1) & 127;
        }
    }

    /** Whether the pixel the viewer sees at (x, y) is lit. */
    pixel(x, y) {
        if (!this.on || x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
        if (this.entireOn) return true;
        const seg = this.segRemap ? x : 127 - x;                     // 0xA1 is upright (see the top)
        const row = this.comReverse ? y : this.mux - y;              // 0xC8 is upright
        const line = (row + this.startLine + this.offset) & 63;
        const lit = (this.ram[(line >> 3) * 128 + (seg & 127)] >> (line & 7)) & 1;
        return Boolean(lit) !== this.inverse;
    }

    /** The screen as RGBA, the OLED's white on black (dimmer at a low contrast). */
    paint(rgba) {
        const level = this.on ? 110 + Math.round(145 * this.contrast / 255) : 0;
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                const o = (y * this.width + x) * 4, v = this.pixel(x, y) ? level : 0;
                rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255;
            }
        }
    }
}
