// USB devices on a board's simulated USB host port (usb_host, max3421e: port/usb_host_sim.c), as CircuitPython's
// usb.core sees them through the TinyUSB host functions: real descriptors (device, configuration with its
// interfaces and endpoints, strings) and HID reports.  A keyboard: a boot-protocol HID keyboard (interface class 3,
// subclass 1, protocol 1; interrupt IN endpoint 0x81, 8 bytes), its reports [modifiers, 0, key codes x 6] queued
// as keys are pressed and released; an IN transfer with none queued is NAKed (-1), as the endpoint is.  A mouse
// (UsbMouse), a microphone (UsbMicrophone, usb_host_audio's) and a bulk-streaming device (UsbBulkSource,
// usb_host_bulk's) below.
//
// in(ep, len, now): an IN poll of the endpoint at time now (ms, the bus's clock, the board's): its packet (an array
// of bytes), -1 for a NAK (nothing to send), or null for a STALL.
const u16 = (v) => [v & 255, v >> 8];
// The other characters of a US keyboard: [usage, modifiers] (Shift 2).
const US_KEYS = { ' ': [44, 0], '\n': [40, 0], '\t': [43, 0], '-': [45, 0], '=': [46, 0], '[': [47, 0], ']': [48, 0], '\\': [49, 0],
    ';': [51, 0], "'": [52, 0], '`': [53, 0], ',': [54, 0], '.': [55, 0], '/': [56, 0], '!': [30, 2], '@': [31, 2], '#': [32, 2],
    '$': [33, 2], '%': [34, 2], '^': [35, 2], '&': [36, 2], '*': [37, 2], '(': [38, 2], ')': [39, 2], '_': [45, 2], '+': [46, 2],
    '{': [47, 2], '}': [48, 2], '|': [49, 2], ':': [51, 2], '"': [52, 2], '~': [53, 2], '<': [54, 2], '>': [55, 2], '?': [56, 2] };
const str = (s) => { const b = [2 + s.length * 2, 3]; for (const ch of s) b.push(...u16(ch.charCodeAt(0))); return b; };

export class UsbKeyboard {
    constructor({ vid = 0x239a, pid = 0x8100, manufacturer = 'Simulated', product = 'USB Keyboard', serial = '0001' } = {}) {
        this.device = [18, 1, ...u16(0x0200), 0, 0, 0, 8, ...u16(vid), ...u16(pid), ...u16(0x0100), 1, 2, 3, 1];
        const iface = [9, 4, 0, 0, 1, 3, 1, 1, 0], hid = [9, 0x21, ...u16(0x0111), 0, 1, 0x22, ...u16(63)], ep = [7, 5, 0x81, 3, ...u16(8), 10];
        const body = [...iface, ...hid, ...ep];
        this.config = [9, 2, ...u16(9 + body.length), 1, 1, 0, 0xa0, 50, ...body];
        this.strings = [[4, 3, 0x09, 0x04], str(manufacturer), str(product), str(serial)];
        this.reports = [];
        this.held = [];             // key codes held down (down/up), in the order pressed
        this.modifiers = 0;         // modifier bits held down
        this.configured = 0;
        this.protocol = 1;
    }
    descriptor(type, index) {
        if (type === 1) return this.device;
        if (type === 2) return this.config;
        if (type === 3) return this.strings[index] || null;
        return null;
    }
    /** setup: 8 bytes; returns the data stage's bytes (IN), [] (OUT or none), or null (stall). */
    control(setup, out) {
        const [bmRequestType, bRequest] = setup, wValue = setup[2] | (setup[3] << 8);
        if (bmRequestType === 0x80 && bRequest === 6) return this.descriptor(wValue >> 8, wValue & 255);
        if (bmRequestType === 0x00 && bRequest === 9) { this.configured = wValue; return []; }     // SET_CONFIGURATION
        if (bmRequestType === 0x21 && bRequest === 0x0b) { this.protocol = wValue; return []; }    // HID SET_PROTOCOL
        if (bmRequestType === 0x21 && (bRequest === 0x0a || bRequest === 0x09)) return [];        // SET_IDLE, SET_REPORT
        if (bmRequestType === 0x81 && bRequest === 6 && (wValue >> 8) === 0x22) return new Array(63).fill(0);   // (report descriptor)
        return null;
    }
    in(ep) { return ep === 0x81 && this.reports.length ? this.reports.shift() : -1; }
    out() { return 0; }
    /** A key pressed and released: HID usage code (a = 4), with modifiers (shift = 2). */
    tap(code, modifiers = 0) { this.reports.push([modifiers, 0, code, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0]); }
    /** Keys held: a key (HID usage code) or modifier bits pressed (down) or let go (up); each change sends the report
     *  of what's held, its first six keys (a seventh: ErrorRollOver, 1, in every slot), as a keyboard does. */
    down(code, modifiers = 0) {
        if (code && !this.held.includes(code)) this.held.push(code);
        this.modifiers |= modifiers;
        this._held();
    }
    up(code, modifiers = 0) {
        this.held = this.held.filter((c) => c !== code);
        this.modifiers &= ~modifiers;
        this._held();
    }
    /** Everything let go (the page lost the keyboard's focus). */
    releaseAll() {
        if (!this.held.length && !this.modifiers) return;
        this.held = [];
        this.modifiers = 0;
        this._held();
    }
    _held() {
        const keys = this.held.length > 6 ? [1, 1, 1, 1, 1, 1] : [...this.held, 0, 0, 0, 0, 0, 0].slice(0, 6);
        if (this.reports.length > 64) this.reports.splice(0, this.reports.length - 64);
        this.reports.push([this.modifiers, 0, ...keys]);
    }
    /** Text typed as on a US keyboard: each character's key, with Shift where it needs it (others are left out). */
    type(text) {
        for (const ch of text) {
            const c = ch.toLowerCase(), shift = ch !== c ? 2 : 0;
            if (c >= 'a' && c <= 'z') this.tap(4 + c.charCodeAt(0) - 97, shift);
            else if (c >= '1' && c <= '9') this.tap(30 + c.charCodeAt(0) - 49);
            else if (c === '0') this.tap(39);
            else if (US_KEYS[ch]) this.tap(US_KEYS[ch][0], US_KEYS[ch][1]);
        }
    }
}


// The HID usage of a key on the page's keyboard (a KeyboardEvent's code: the key's place, as a USB keyboard reports
// it, whatever the layout): { key } (a usage code) or { modifier } (its bit in the report's first byte), or null.
const HID_KEYS = { Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47,
    BracketRight: 48, Backslash: 49, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57,
    Insert: 73, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82 };
const HID_MODIFIERS = { ControlLeft: 1, ShiftLeft: 2, AltLeft: 4, MetaLeft: 8, ControlRight: 16, ShiftRight: 32, AltRight: 64, MetaRight: 128 };
export function hidOf(code) {
    if (HID_MODIFIERS[code]) return { modifier: HID_MODIFIERS[code] };
    if (HID_KEYS[code]) return { key: HID_KEYS[code] };
    let m = /^Key([A-Z])$/.exec(code);
    if (m) return { key: 4 + m[1].charCodeAt(0) - 65 };
    m = /^Digit([0-9])$/.exec(code);
    if (m) return { key: m[1] === '0' ? 39 : 29 + Number(m[1]) };
    m = /^F([0-9]{1,2})$/.exec(code);
    if (m && m[1] >= 1 && m[1] <= 12) return { key: 57 + Number(m[1]) };
    return null;
}

// A USB microphone: USB Audio Class 1.0, mono 16-bit PCM at 16 or 48 kHz (its streaming interface's alternate setting
// 1, SET_CUR of the endpoint's sampling frequency picks the rate), on isochronous IN endpoint 0x81: while streaming,
// each 1 ms frame's packet holds that millisecond's samples, of a tone (frequency, level) the page or a test sets;
// alternate setting 0 stops it, and the host then gets no answer.  The host asks once per frame (port/usb_host_sim.c,
// as PIO USB polls an isochronous endpoint).
export class UsbMicrophone {
    constructor({ vid = 0x239a, pid = 0x8101, manufacturer = 'Simulated', product = 'USB Microphone', serial = '0002', tone = 440, level = 0.5 } = {}) {
        this.device = [18, 1, ...u16(0x0200), 0, 0, 0, 64, ...u16(vid), ...u16(pid), ...u16(0x0100), 1, 2, 3, 1];
        const rates = [16000, 48000], u24 = (v) => [v & 255, (v >> 8) & 255, v >> 16];
        const acHeader = [9, 0x24, 1, ...u16(0x0100), ...u16(30), 1, 1];
        const inTerminal = [12, 0x24, 2, 1, ...u16(0x0201), 0, 1, ...u16(0), 0, 0];      // a microphone, one channel
        const outTerminal = [9, 0x24, 3, 2, ...u16(0x0101), 0, 1, 0];                    // to USB streaming, from terminal 1
        const ac = [9, 4, 0, 0, 0, 1, 1, 0, 0, ...acHeader, ...inTerminal, ...outTerminal];
        const as0 = [9, 4, 1, 0, 0, 1, 2, 0, 0];
        const as1 = [9, 4, 1, 1, 1, 1, 2, 0, 0, 7, 0x24, 1, 2, 1, ...u16(1),
            8 + 3 * rates.length, 0x24, 2, 1, 1, 2, 16, rates.length, ...rates.flatMap(u24),
            9, 5, 0x81, 0x05, ...u16(96), 1, 0, 0,                                       // isochronous, asynchronous, 96 bytes (48 kHz)
            7, 0x25, 1, 1, 0, ...u16(0)];                                                 // its sampling frequency control
        const body = [...ac, ...as0, ...as1];
        this.config = [9, 2, ...u16(9 + body.length), 2, 1, 0, 0x80, 50, ...body];
        this.strings = [[4, 3, 0x09, 0x04], str(manufacturer), str(product), str(serial)];
        this.rates = rates;
        this.rate = 48000;
        this.altSetting = 0;
        this.configured = 0;
        this.tone = tone;
        this.level = level;
        this.phase = 0;
        this.packets = 0;
    }
    get streaming() { return this.configured !== 0 && this.altSetting === 1; }
    descriptor(type, index) {
        if (type === 1) return this.device;
        if (type === 2) return this.config;
        if (type === 3) return this.strings[index] || null;
        return null;
    }
    control(setup, out) {
        const [bmRequestType, bRequest] = setup, wValue = setup[2] | (setup[3] << 8), wIndex = setup[4] | (setup[5] << 8);
        if (bmRequestType === 0x80 && bRequest === 6) return this.descriptor(wValue >> 8, wValue & 255);
        if (bmRequestType === 0x00 && bRequest === 9) { this.configured = wValue; this.altSetting = 0; return []; }        // SET_CONFIGURATION
        if (bmRequestType === 0x01 && bRequest === 11) {                                                                    // SET_INTERFACE
            if (wIndex === 1 && wValue <= 1) { this.altSetting = wValue; return []; }
            return wIndex === 0 && wValue === 0 ? [] : null;
        }
        if (bmRequestType === 0x81 && bRequest === 10) return [wIndex === 1 ? this.altSetting : 0];                         // GET_INTERFACE
        // The endpoint's sampling frequency (UAC1: SET_CUR / GET_CUR, control 1, to endpoint 0x81): 3 bytes.
        if (bmRequestType === 0x22 && bRequest === 0x01 && (wValue >> 8) === 1 && (wIndex & 255) === 0x81 && out?.length >= 3) {
            const hz = out[0] | (out[1] << 8) | (out[2] << 16);
            if (!this.rates.includes(hz)) return null;
            this.rate = hz;
            return [];
        }
        if (bmRequestType === 0xa2 && bRequest === 0x81 && (wValue >> 8) === 1 && (wIndex & 255) === 0x81) return [this.rate & 255, (this.rate >> 8) & 255, this.rate >> 16];
        return null;
    }
    /** One frame's packet: rate / 1000 samples of the tone, or -1 (no answer) when not streaming. */
    in(ep) {
        if (ep !== 0x81 || !this.streaming) return -1;
        const n = Math.round(this.rate / 1000), out = new Array(n * 2), step = (2 * Math.PI * this.tone) / this.rate;
        for (let i = 0; i < n; i++) {
            const v = Math.round(Math.sin(this.phase) * this.level * 32767);
            this.phase += step;
            out[i * 2] = v & 255; out[i * 2 + 1] = (v >> 8) & 255;
        }
        if (this.phase > 2 * Math.PI * 1e6) this.phase %= 2 * Math.PI;
        this.packets++;
        return out;
    }
    out() { return 0; }
}

// A device that streams on a full-speed bulk IN endpoint (0x81, 64-byte packets), as an SDR dongle does: a vendor
// interface whose stream starts with a vendor request (bRequest 1, wValue 1: start; 0: stop) and makes bytes at
// bytesPerMs, a counting pattern (byte n of the stream is n & 255) so a reader can see whether any was lost, sent in
// whole packets.  With no whole packet ready a poll is NAKed (-1); halted (halt()), it STALLs (null).
export class UsbBulkSource {
    constructor({ vid = 0x239a, pid = 0x8102, manufacturer = 'Simulated', product = 'USB Bulk Source', serial = '0003', bytesPerMs = 256 } = {}) {
        this.device = [18, 1, ...u16(0x0200), 0xff, 0, 0, 64, ...u16(vid), ...u16(pid), ...u16(0x0100), 1, 2, 3, 1];
        const body = [9, 4, 0, 0, 1, 0xff, 0, 0, 0, 7, 5, 0x81, 2, ...u16(64), 0];
        this.config = [9, 2, ...u16(9 + body.length), 1, 1, 0, 0x80, 100, ...body];
        this.strings = [[4, 3, 0x09, 0x04], str(manufacturer), str(product), str(serial)];
        this.bytesPerMs = bytesPerMs;
        this.configured = 0;
        this.running = false;
        this.halted = false;
        this.sent = 0;              // bytes of the stream given so far (the pattern's position)
        this.ready = 0;             // bytes the stream has made that no poll has taken yet
        this.last = null;
    }
    descriptor(type, index) {
        if (type === 1) return this.device;
        if (type === 2) return this.config;
        if (type === 3) return this.strings[index] || null;
        return null;
    }
    control(setup) {
        const [bmRequestType, bRequest] = setup, wValue = setup[2] | (setup[3] << 8);
        if (bmRequestType === 0x80 && bRequest === 6) return this.descriptor(wValue >> 8, wValue & 255);
        if (bmRequestType === 0x00 && bRequest === 9) { this.configured = wValue; this.running = false; return []; }
        if (bmRequestType === 0x40 && bRequest === 1) { this.running = wValue === 1; this.last = null; this.ready = 0; return []; }
        if (bmRequestType === 0x02 && bRequest === 1) { this.halted = false; return []; }                             // CLEAR_FEATURE(ENDPOINT_HALT)
        return null;
    }
    /** A bulk IN poll at time now (ms): a packet of the bytes made by then, -1 (NAK) with too few, null (STALL) halted. */
    in(ep, len = 64, now = 0) {
        if (ep !== 0x81) return -1;
        if (this.halted) return null;
        if (!this.running) return -1;
        if (this.last === null) this.last = now;
        this.ready = Math.min(this.ready + (now - this.last) * this.bytesPerMs, 1 << 20);
        this.last = now;
        const n = Math.min(64, len);
        if (this.ready < n) return -1;
        this.ready -= n;
        const out = new Array(n);
        for (let i = 0; i < n; i++) out[i] = (this.sent + i) & 255;
        this.sent += n;
        return out;
    }
    out() { return 0; }
    halt() { this.halted = true; }
}

// A mouse: a boot-protocol HID mouse (interface class 3, subclass 1, protocol 2; interrupt IN endpoint 0x81, 4
// bytes: buttons, X, Y, wheel, signed), as adafruit_usb_host_mouse finds and reads one.  The movement and wheel turns
// made since the last report are sent in the next (at most 127 a report, the rest after), the buttons held with them;
// with nothing new the endpoint NAKs (-1).
const MOUSE_BUTTONS = { left: 1, right: 2, middle: 4 };
export class UsbMouse {
    constructor({ vid = 0x239a, pid = 0x8103, manufacturer = 'Simulated', product = 'USB Mouse', serial = '0004' } = {}) {
        this.device = [18, 1, ...u16(0x0200), 0, 0, 0, 8, ...u16(vid), ...u16(pid), ...u16(0x0100), 1, 2, 3, 1];
        // Its report descriptor: the HID specification's boot mouse (Appendix E.10), with a wheel.
        this.reportDescriptor = [0x05, 0x01, 0x09, 0x02, 0xa1, 0x01, 0x09, 0x01, 0xa1, 0x00, 0x05, 0x09, 0x19, 0x01, 0x29, 0x03,
            0x15, 0x00, 0x25, 0x01, 0x95, 0x03, 0x75, 0x01, 0x81, 0x02, 0x95, 0x01, 0x75, 0x05, 0x81, 0x01, 0x05, 0x01, 0x09, 0x30,
            0x09, 0x31, 0x09, 0x38, 0x15, 0x81, 0x25, 0x7f, 0x75, 0x08, 0x95, 0x03, 0x81, 0x06, 0xc0, 0xc0];
        const iface = [9, 4, 0, 0, 1, 3, 1, 2, 0], hid = [9, 0x21, ...u16(0x0111), 0, 1, 0x22, ...u16(this.reportDescriptor.length)],
            ep = [7, 5, 0x81, 3, ...u16(4), 10];
        const body = [...iface, ...hid, ...ep];
        this.config = [9, 2, ...u16(9 + body.length), 1, 1, 0, 0xa0, 50, ...body];
        this.strings = [[4, 3, 0x09, 0x04], str(manufacturer), str(product), str(serial)];
        this.configured = 0;
        this.protocol = 1;
        this.buttons = 0;
        this.dx = 0; this.dy = 0; this.dw = 0;
        this.changed = false;
        this.reports = 0;           // reports sent
    }
    descriptor(type, index) {
        if (type === 1) return this.device;
        if (type === 2) return this.config;
        if (type === 3) return this.strings[index] || null;
        return null;
    }
    control(setup) {
        const [bmRequestType, bRequest] = setup, wValue = setup[2] | (setup[3] << 8);
        if (bmRequestType === 0x80 && bRequest === 6) return this.descriptor(wValue >> 8, wValue & 255);
        if (bmRequestType === 0x00 && bRequest === 9) { this.configured = wValue; return []; }     // SET_CONFIGURATION
        if (bmRequestType === 0x21 && bRequest === 0x0b) { this.protocol = wValue; return []; }    // HID SET_PROTOCOL
        if (bmRequestType === 0x21 && (bRequest === 0x0a || bRequest === 0x09)) return [];        // SET_IDLE, SET_REPORT
        if (bmRequestType === 0x81 && bRequest === 6 && (wValue >> 8) === 0x22) return this.reportDescriptor;
        return null;
    }
    /** Moved by (dx, dy) counts (right and down positive). */
    move(dx, dy) { this.dx += Math.round(dx); this.dy += Math.round(dy); this.changed = true; }
    /** The wheel turned (away from the user positive). */
    wheel(n) { this.dw += Math.round(n); this.changed = true; }
    /** A button ('left', 'right', 'middle') pressed or let go. */
    press(button) { this.buttons |= MOUSE_BUTTONS[button] || 0; this.changed = true; }
    release(button) { this.buttons &= ~(MOUSE_BUTTONS[button] || 0); this.changed = true; }
    releaseAll() { if (this.buttons) { this.buttons = 0; this.changed = true; } }
    in(ep) {
        if (ep !== 0x81 || !this.changed) return -1;
        const take = (v) => Math.max(-127, Math.min(127, v));
        const x = take(this.dx), y = take(this.dy), w = take(this.dw);
        this.dx -= x; this.dy -= y; this.dw -= w;
        this.changed = this.dx !== 0 || this.dy !== 0 || this.dw !== 0;
        this.reports++;
        return [this.buttons, x & 255, y & 255, w & 255];
    }
    out() { return 0; }
}
