// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/galactic_unicorn.mjs — the Galactic Unicorn's 53x11 RGB LED
// matrix (and the Cosmic's 32x32 and Stellar's 16x16, the same driver): column shift registers (CLOCK GPIO13, DATA 14, LATCH 15, BLANK 16)
// and row selects (GPIO17-20), as Pimoroni's PIO program drives them.  It
// takes the state machine whose pins are those, reads the bitstream the
// program loops (from memory, as the PIO's DMA does), and turns it back into
// the light of each LED: per row and BCD frame, a column's bit is lit for the
// frame's ticks; the sum, over all of the row's ticks, is the LED's on-time.
//
//   frame layout (60 bytes): pixel count - 1, row select, 53 x xxxxxrgb
//   (blue bit 0, green 1, red 2), padding, ticks (32-bit little-endian)

export const WIDTH = 53, HEIGHT = 11;

// The three Unicorns: the same pins and program, different geometry
// (Pimoroni's galactic_, cosmic_ and stellar_unicorn drivers).  unplace turns
// (bitstream row, pixel index) back into (x, y), undoing the drivers' mirroring
// (and the Cosmic's folding of 32x32 into 16 rows of 64).
export const UNICORNS = {
    galactic: { width: 53, height: 11, padding: 1, unplace: (row, i) => [52 - i, 10 - row] },
    cosmic: { width: 32, height: 32, padding: 2, unplace: (row, i) => (i >= 32 ? [31 - (i - 32), 31 - row] : [31 - i, 31 - (row + 16)]) },
    stellar: { width: 16, height: 16, padding: 2, unplace: (row, i) => [15 - i, 15 - row] },
};

export class GalacticUnicornMatrix {
    constructor({ clock = 13, data = 14, rowBit0 = 17, kind = 'galactic' } = {}) {
        Object.assign(this, { clock, data, rowBit0, kind }, UNICORNS[kind]);
        this.sm = null;
        this.loop = null;       // {ptr, len} of the looping bitstream
        this.light = new Float32Array(this.width * this.height * 3);   // linear on-time 0..1, per colour
    }

    attach(bus) { this._bus = bus; }

    onPio(op, sm, { ptr, len, cfg }) {
        if (op === 0) {
            const p = cfg?.pins || {};
            if (p.out?.[0] === this.rowBit0 && p.set?.[0] === this.data && p.sideset?.[0] === this.clock) { this.sm = sm; this.loop = null; }
        } else if (sm === this.sm) {
            if (op === 2) this.loop = { ptr, len, stride: Number(cfg) || 1 };
            else if (op === 3 || op === 4) { this.loop = null; this.light.fill(0); if (op === 4) this.sm = null; }
        }
    }

    /** In the worker mode: computed before each snapshot, so the page draws it. */
    beforeSnapshot() { this.update(); }

    /** Read the bitstream now; returns the linear on-time per LED and colour (x, y as the program addresses them). */
    update() {
        const out = this.light;
        // The page's twin in the worker mode has no memory to read: its light
        // comes in the snapshots (beforeSnapshot, in the worker).
        if (this._bus && !this._bus._memory) return out;
        out.fill(0);
        if (!this.loop || !this._bus) return out;
        const raw = this._bus._bytes(this.loop.ptr, this.loop.len);
        // What the state machine's output shift register sees: DMA moves one
        // element per transfer and the FIFO takes a 32-bit word per transfer, a
        // narrower element repeated across it (as the RP2040's bus does), and the
        // program shifts each word out low byte first.
        let s = raw;
        if (this.loop.stride === 1) { s = new Uint8Array(raw.length * 4); for (let i = 0; i < raw.length; i++) s.fill(raw[i], i * 4, i * 4 + 4); }
        else if (this.loop.stride === 2) { s = new Uint8Array(raw.length * 2); for (let i = 0; i + 1 < raw.length; i += 2) s.set([raw[i], raw[i + 1], raw[i], raw[i + 1]], i * 2); }
        // Walk it as Pimoroni's program does: per frame, pixel count - 1, the row
        // select (4 row pins), that many pixels plus one, a padding byte, 32-bit ticks.
        const W = this.width, H = this.height;
        const rowTicks = new Float64Array(16), acc = new Float64Array(W * H * 3), rowOf = new Int8Array(W * H).fill(-1);
        for (let o = 0; o + 8 <= s.length;) {
            const count = s[o] + 1, row = s[o + 1] & 15;
            const end = o + 2 + count + this.padding + 4;
            if (end > s.length) break;
            const ticks = s[end - 4] | (s[end - 3] << 8) | (s[end - 2] << 16) | (s[end - 1] << 24) >>> 0;
            rowTicks[row] += ticks;
            {
                for (let i = 0; i < count; i++) {
                    const b = s[o + 2 + i];
                    const [x, y] = this.unplace(row, i);
                    if (x < 0 || x >= W || y < 0 || y >= H) continue;
                    rowOf[y * W + x] = row;
                    if (!(b & 7)) continue;
                    const k = (y * W + x) * 3;
                    if (b & 4) acc[k] += ticks;
                    if (b & 2) acc[k + 1] += ticks;
                    if (b & 1) acc[k + 2] += ticks;
                }
            }
            o = end;
        }
        // Each LED's on-time, over all of its row's ticks.
        for (let j = 0; j < W * H; j++) {
            const t = rowOf[j] >= 0 ? rowTicks[rowOf[j]] || 1 : 1;
            for (let c = 0; c < 3; c++) out[j * 3 + c] = acc[j * 3 + c] / t;
        }
        return out;
    }

    /** An LED's colour as a screen would show it (linear light to sRGB-ish, 0..255). */
    rgb(x, y) {
        this.update();
        const k = (y * this.width + x) * 3;
        return [0, 1, 2].map((c) => Math.round(Math.pow(this.light[k + c], 1 / 2.2) * 255));
    }
}
