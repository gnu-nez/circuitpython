// A HUB75 RGB LED matrix panel, driven by CircuitPython's rgbmatrix (Protomatter's core over the simulator's
// architecture layer, which bit-bangs nothing): it shows the RGB565 framebuffer the port points it to (bus.rgbmatrix,
// set when Protomatter's timer is enabled, cleared when it's disabled: paused or deinit leave the panel dark), each
// channel quantised to the bit depth, as Protomatter's bitplanes show it.  A copy about 30 times a second.
export class Hub75Panel {
    constructor({ width = 64, height = 32 } = {}) { this.width = width; this.height = height; this.rgb = new Uint8Array(width * height * 3); this.frames = 0; this.lit = false; this._last = -1e9; }
    attach(bus) { this.bus = bus; }
    tick(now) {
        const m = this.bus?.rgbmatrix;
        if (!m || !m.running) { if (this.lit) { this.lit = false; this.rgb.fill(0); this.frames++; } return; }
        if (now - this._last < 33) return;
        this._last = now;
        const src = new DataView(this.bus._memory.buffer, m.ptr, m.width * m.height * 2), keep = (v, bits) => (v >> (8 - bits)) * 255 / ((1 << bits) - 1);
        const bits = Math.max(1, Math.min(8, m.depth));
        for (let y = 0; y < Math.min(this.height, m.height); y++) for (let x = 0; x < Math.min(this.width, m.width); x++) {
            const v = src.getUint16((y * m.width + x) * 2, true), o = (y * this.width + x) * 3;
            const r = ((v >> 11) & 31) << 3, g = ((v >> 5) & 63) << 2, b = (v & 31) << 3;
            this.rgb[o] = Math.round(keep(r, bits)); this.rgb[o + 1] = Math.round(keep(g, bits)); this.rgb[o + 2] = Math.round(keep(b, bits));
        }
        this.lit = true; this.frames++;
    }
    pixel(x, y) { const o = (y * this.width + x) * 3; return [this.rgb[o], this.rgb[o + 1], this.rgb[o + 2]]; }
}
