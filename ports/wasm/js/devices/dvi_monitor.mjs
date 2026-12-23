// A DVI monitor on the board's HSTX output (picodvi): it shows the framebuffer the HSTX scans out (js/bus.mjs: bus.dvi,
// set by common-hal/picodvi), as a monitor does: on a 640x480 screen, the picture scaled to fill it (a 720x400 mode
// letterboxed), "no signal" while there's none.  It keeps a copy of the framebuffer and its mode, refreshed about 15
// times a second, which is what the page draws (and, in worker mode, what crosses to the page).
export const DVI_SCREEN = [640, 480];

/** Pixel (x, y) of a DVI framebuffer as [r, g, b]: 1 and 2 bits grayscale, 4 bits RGB in a nibble (its fourth bit
 *  ignored), 8 RGB332, 16 RGB565, 32 RGB888 (picodvi's formats). view: a DataView of the framebuffer's bytes. */
export function dviPixelOf(view, stride, depth, x, y) {
    const row = y * stride;
    if (depth < 8) {
        const bits = x * depth, v = (view.getUint8(row + (bits >> 3)) >> (bits & 7)) & ((1 << depth) - 1);
        if (depth === 4) return [(v & 4) ? 255 : 0, (v & 2) ? 255 : 0, (v & 1) ? 255 : 0];
        const g = Math.round((v * 255) / ((1 << depth) - 1));
        return [g, g, g];
    }
    if (depth === 8) { const v = view.getUint8(row + x); return [Math.round(((v >> 5) & 7) * 255 / 7), Math.round(((v >> 2) & 7) * 255 / 7), Math.round((v & 3) * 255 / 3)]; }
    if (depth === 16) { const v = view.getUint16(row + x * 2, true); return [Math.round(((v >> 11) & 31) * 255 / 31), Math.round(((v >> 5) & 63) * 255 / 63), Math.round((v & 31) * 255 / 31)]; }
    const v = view.getUint32(row + x * 4, true);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export class DVIMonitor {
    constructor() { this.mode = null; this.frame = null; this.frames = 0; this._last = -1e9; }
    attach(bus) { this.bus = bus; }                         // (tick(): the bus calls it each frame, a device with one)
    tick(now) {
        const d = this.bus?.dvi;
        if (!d) { if (this.mode) { this.mode = null; this.frame = null; this.frames++; } return; }
        if (now - this._last < 66) return;                       // (about 15 copies a second)
        this._last = now;
        this.mode = { width: d.width, height: d.height, depth: d.depth, stride: d.stride, outWidth: d.outWidth, outHeight: d.outHeight };
        this.frame = new Uint8Array(this.bus._memory.buffer, d.ptr, d.stride * d.height).slice();
        this.frames++;
    }
    /** RGBA for the 640x480 screen. */
    paint(px) {
        const [W, H] = DVI_SCREEN;
        px.fill(0);
        for (let i = 3; i < px.length; i += 4) px[i] = 255;
        const m = this.mode;
        if (!m || !this.frame) return;
        const view = new DataView(this.frame.buffer, this.frame.byteOffset, this.frame.byteLength);
        // The picture filling the screen's width, at its output's shape (640x480, or 720x400 letterboxed).
        const h = Math.round(W * m.outHeight / m.outWidth), top = Math.floor((H - h) / 2);
        for (let y = 0; y < h; y++) {
            const sy = Math.min(m.height - 1, Math.floor(y * m.height / h));
            for (let x = 0; x < W; x++) {
                const [r, g, b] = dviPixelOf(view, m.stride, m.depth, Math.min(m.width - 1, Math.floor(x * m.width / W)), sy);
                const o = ((top + y) * W + x) * 4;
                px[o] = r; px[o + 1] = g; px[o + 2] = b;
            }
        }
    }
}
