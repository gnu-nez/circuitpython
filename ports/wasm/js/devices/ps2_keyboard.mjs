// A PS/2 keyboard on two of the board's pins, for ps2io: typed text becomes scan-code set 2 (a key's make code,
// F0 and the code when it's let go, Shift around capitals and shifted symbols), and commands from the board get a
// keyboard's replies (reset: FA then AA, its self-test passed; identify: FA then AB 83; echo: EE; the rest: FA).
const CODES = {
    a: 0x1C, b: 0x32, c: 0x21, d: 0x23, e: 0x24, f: 0x2B, g: 0x34, h: 0x33, i: 0x43, j: 0x3B, k: 0x42, l: 0x4B, m: 0x3A,
    n: 0x31, o: 0x44, p: 0x4D, q: 0x15, r: 0x2D, s: 0x1B, t: 0x2C, u: 0x3C, v: 0x2A, w: 0x1D, x: 0x22, y: 0x35, z: 0x1A,
    1: 0x16, 2: 0x1E, 3: 0x26, 4: 0x25, 5: 0x2E, 6: 0x36, 7: 0x3D, 8: 0x3E, 9: 0x46, 0: 0x45,
    ' ': 0x29, '\n': 0x5A, '-': 0x4E, '=': 0x55, ',': 0x41, '.': 0x49, '/': 0x4A, ';': 0x4C, "'": 0x52,
};
const SHIFTED = { '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
    _: '-', '+': '=', '<': ',', '>': '.', '?': '/', ':': ';', '"': "'" };
const SHIFT = 0x12;

export class PS2Keyboard {
    constructor(data, clock) { this.data = data; this.clock = clock; this.received = []; this.leds = 0; this._next = null; }
    attach(bus) { this.bus = bus; (bus.ps2Devices ||= []).push(this); }
    /** Type text: each key's make and break codes, as the board's port receives them. */
    type(text) {
        for (const ch of String(text)) {
            const shifted = SHIFTED[ch] ?? (/[A-Z]/.test(ch) ? ch.toLowerCase() : null);
            const code = CODES[shifted ?? ch];
            if (code === undefined) continue;
            if (shifted !== null) this.received.push(SHIFT);
            this.received.push(code, 0xF0, code);
            if (shifted !== null) this.received.push(0xF0, SHIFT);
        }
    }
    command(byte) {
        if (this._next === 'leds') { this.leds = byte; this._next = null; return 0xFA; }
        switch (byte) {
            case 0xFF: this.received.length = 0; this.received.push(0xAA); return 0xFA;   // reset: its self-test passed
            case 0xF2: this.received.push(0xAB, 0x83); return 0xFA;                        // identify: a keyboard
            case 0xEE: return 0xEE;                                                        // echo
            case 0xED: this._next = 'leds'; return 0xFA;                                   // set the LEDs: its byte next
            default: return 0xFA;
        }
    }
}
