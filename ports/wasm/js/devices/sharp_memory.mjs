// A Sharp Memory LCD (the 1.3" 144x168 and 168x144, the 2.7" 400x240 breakouts), as CircuitPython's own sharpdisplay
// drives it (shared-module/sharpdisplay): its chip select is active HIGH; while it's high come a command byte (write,
// with the VCOM bit toggling each refresh), each changed row as one transfer of [line address (bit-reversed y+1),
// the row's pixels, a zero trailer], and a final zero.  A 1 bit is white (the panel reflects), 0 black.
const bitrev = (n) => { let r = 0; for (let i = 0; i < 8; i++) if (n & (1 << i)) r |= 0x80 >> i; return r; };

export class SharpMemoryDisplay {
    constructor({ cs, width = 144, height = 168 } = {}) {
        this.csPin = cs; this.csActiveHigh = true;
        this.width = width; this.height = height;
        this.pixels = new Uint8Array(width * height).fill(1);      // (white: the panel's blank)
        this.updates = 0; this.rowsWritten = 0; this.vcom = null; this._state = 'idle';
    }
    pixel(x, y) { return this.pixels[y * this.width + x]; }
    spiTransfer(out, len) {
        if (!out) return null;
        const stride = this.width / 8 + 2;
        if (this._state === 'idle' && len === 1) {
            const cmd = out[0];
            this.vcom = (cmd & 0x40) !== 0;
            if (cmd & 0x20) { this.pixels.fill(1); this.updates++; }      // (clear: all white)
            this._state = (cmd & 0x80) ? 'rows' : 'trailer';
        } else if (this._state === 'rows' && len === stride) {
            const y = bitrev(out[0]) - 1;
            if (y >= 0 && y < this.height) {
                // (The first pixel of each byte is its most significant bit: the wire showed a square at x 10-29 as 3f ff fc.)
                for (let x = 0; x < this.width; x++) this.pixels[y * this.width + x] = (out[1 + (x >> 3)] >> (7 - (x & 7))) & 1;
                this.rowsWritten++;
            }
        } else if ((this._state === 'rows' || this._state === 'trailer') && len <= 2 && out.every((b) => b === 0)) {
            this._state = 'idle'; this.updates++;
        }
        return null;
    }
}
