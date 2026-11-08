// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/galactic_unicorn.mjs — the Galactic Unicorn's 53x11 RGB LED
// matrix: column shift registers (CLOCK GPIO13, DATA 14, LATCH 15, BLANK 16)
// and row selects (GPIO17-20), as Pimoroni's PIO program drives them.  It
// takes the state machine whose pins are those, reads the bitstream the
// program loops (from memory, as the PIO's DMA does), and turns it back into
// the light of each LED: per row and BCD frame, a column's bit is lit for the
// frame's ticks; the sum, over all of the row's ticks, is the LED's on-time.
//
//   frame layout (60 bytes): pixel count - 1, row select, 53 x xxxxxrgb
//   (blue bit 0, green 1, red 2), padding, ticks (32-bit little-endian)

export const WIDTH = 53, HEIGHT = 11;
const FRAMES = 14, FRAME_BYTES = 60, ROW_BYTES = FRAMES * FRAME_BYTES;

export class GalacticUnicornMatrix {
    constructor({ clock = 13, data = 14, rowBit0 = 17 } = {}) {
        Object.assign(this, { clock, data, rowBit0 });
        this.sm = null;
        this.loop = null;       // {ptr, len} of the looping bitstream
        this.light = new Float32Array(WIDTH * HEIGHT * 3);   // linear on-time 0..1, per colour
    }

    attach(bus) { this._bus = bus; }

    onPio(op, sm, { ptr, len, cfg }) {
        if (op === 0) {
            const p = cfg?.pins || {};
            if (p.out?.[0] === this.rowBit0 && p.set?.[0] === this.data && p.sideset?.[0] === this.clock) { this.sm = sm; this.loop = null; }
        } else if (sm === this.sm) {
            if (op === 2) this.loop = { ptr, len };
            else if (op === 3 || op === 4) { this.loop = null; this.light.fill(0); if (op === 4) this.sm = null; }
        }
    }

    /** Read the bitstream now; returns the linear on-time per LED and colour (x, y as the program addresses them). */
    update() {
        const out = this.light;
        out.fill(0);
        if (!this.loop || !this._bus) return out;
        const buf = this._bus._bytes(this.loop.ptr, this.loop.len);
        const total = new Float64Array(HEIGHT), acc = new Float64Array(WIDTH * HEIGHT * 3);
        const rows = Math.floor(buf.length / ROW_BYTES);
        for (let r = 0; r < rows; r++) {
            for (let f = 0; f < FRAMES; f++) {
                const o = r * ROW_BYTES + f * FRAME_BYTES;
                const count = Math.min(WIDTH, buf[o] + 1), row = buf[o + 1];
                if (row >= HEIGHT) continue;
                const ticks = buf[o + 56] | (buf[o + 57] << 8) | (buf[o + 58] << 16) | (buf[o + 59] << 24);
                total[row] += ticks;
                for (let i = 0; i < count; i++) {
                    const b = buf[o + 2 + i];
                    if (!(b & 7)) continue;
                    // The first byte shifted out lands in the far column, and rows count
                    // from the bottom: Pimoroni's driver mirrors both, so undo that here.
                    const x = WIDTH - 1 - i, y = HEIGHT - 1 - row, k = (y * WIDTH + x) * 3;
                    if (b & 4) acc[k] += ticks;
                    if (b & 2) acc[k + 1] += ticks;
                    if (b & 1) acc[k + 2] += ticks;
                }
            }
        }
        for (let y = 0; y < HEIGHT; y++) {
            const t = total[HEIGHT - 1 - y] || 1;
            for (let x = 0; x < WIDTH; x++) for (let c = 0; c < 3; c++) { const k = (y * WIDTH + x) * 3 + c; out[k] = acc[k] / t; }
        }
        return out;
    }

    /** An LED's colour as a screen would show it (linear light to sRGB-ish, 0..255). */
    rgb(x, y) {
        this.update();
        const k = (y * WIDTH + x) * 3;
        return [0, 1, 2].map((c) => Math.round(Math.pow(this.light[k + c], 1 / 2.2) * 255));
    }
}
