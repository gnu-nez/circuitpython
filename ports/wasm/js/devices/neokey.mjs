// The NeoKey 1x4 (Adafruit 4980): a seesaw board, an ATtiny817 (hardware ID 0x87) at I2C 0x30 (0x31-0x33 by its
// jumpers), its four keys on seesaw pins 4-7 (pulled up: low while pressed, read in bulk with 0xF0), its four NeoPixels
// on pin 3 (GRB), as the bundle's adafruit_neokey drives it.  The seesaw protocol as js/devices/crickit.mjs's: a
// transfer is [module, register, data...], a read the register's bytes after it.
const STATUS = 0x00, GPIO = 0x01, NEOPIXEL = 0x0E;
const KEY_PINS = [4, 5, 6, 7], PIXEL_PIN = 3;

export class NeoKey1x4 {
    constructor({ address = 0x30 } = {}) { this.address = address; this.keys = [false, false, false, false]; this.reset(); }
    reset() { this.dir = 0; this.out = 0; this.pull = 0; this.pixelPin = PIXEL_PIN; this.buf = new Uint8Array(12); this.shown = new Uint8Array(12); this.shows = 0; this.last = [0, 0]; }
    press(i) { this.keys[i] = true; }
    release(i) { this.keys[i] = false; }
    /** Key i's NeoPixel as [r, g, b], as last shown. */
    pixel(i) { const b = this.shown; return [b[i * 3 + 1], b[i * 3], b[i * 3 + 2]]; }
    _level(pin) {
        const bit = 1 << pin, k = KEY_PINS.indexOf(pin);
        if (this.dir & bit) return (this.out & bit) ? 1 : 0;
        if (k >= 0 && this.keys[k]) return 0;                    // (a pressed key pulls its pin low)
        return (this.pull & bit) && (this.out & bit) ? 1 : 0;    // (the output register picks pull-up or -down)
    }
    i2cTransfer(out, inLen) {
        if (out.length >= 2) { this.last = [out[0], out[1]]; this._write(out[0], out[1], out.subarray(2)); }
        return inLen ? this._read(this.last[0], this.last[1], inLen) : new Uint8Array(0);
    }
    _write(base, reg, d) {
        const mask = d.length >= 4 ? ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0 : 0;
        if (base === STATUS && reg === 0x7F) this.reset();
        else if (base === GPIO) {
            if (reg === 0x02) this.dir |= mask; else if (reg === 0x03) this.dir &= ~mask;
            else if (reg === 0x05) this.out |= mask; else if (reg === 0x06) this.out &= ~mask; else if (reg === 0x07) this.out ^= mask;
            else if (reg === 0x0B) this.pull |= mask; else if (reg === 0x0C) this.pull &= ~mask;
        } else if (base === NEOPIXEL) {
            if (reg === 0x01) this.pixelPin = d[0];
            else if (reg === 0x03) this.buf = new Uint8Array((d[0] << 8) | d[1]);
            else if (reg === 0x04) { const off = (d[0] << 8) | d[1]; for (let i = 2; i < d.length && off + i - 2 < this.buf.length; i++) this.buf[off + i - 2] = d[i]; }
            else if (reg === 0x05) { this.shown = this.buf.slice(); this.shows++; }
        }
    }
    _read(base, reg, n) {
        const out = new Uint8Array(n);
        const put32 = (v) => { for (let i = 0; i < Math.min(4, n); i++) out[i] = (v >>> (24 - 8 * i)) & 0xFF; };
        if (base === STATUS) {
            if (reg === 0x01) out[0] = 0x87;                          // ATtiny817
            else if (reg === 0x02) put32(((4980 << 16) | 0x0001) >>> 0);   // product 4980 (NeoKey 1x4)
        } else if (base === GPIO && reg === 0x04) {
            let v = 0; for (let p = 0; p < 32; p++) if (this._level(p)) v |= (1 << p);
            put32(v >>> 0);
        }
        return out;
    }
}
