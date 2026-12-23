// USB devices on a board's simulated USB host port (usb_host, max3421e: port/usb_host_sim.c), as CircuitPython's
// usb.core sees them through the TinyUSB host functions: real descriptors (device, configuration with its
// interfaces and endpoints, strings) and HID reports.  A keyboard: a boot-protocol HID keyboard (interface class 3,
// subclass 1, protocol 1; interrupt IN endpoint 0x81, 8 bytes), its reports [modifiers, 0, key codes x 6] queued
// as keys are pressed and released; an IN transfer with none queued is NAKed (-1), as the endpoint is.
const u16 = (v) => [v & 255, v >> 8];
const str = (s) => { const b = [2 + s.length * 2, 3]; for (const ch of s) b.push(...u16(ch.charCodeAt(0))); return b; };

export class UsbKeyboard {
    constructor({ vid = 0x239a, pid = 0x8100, manufacturer = 'Simulated', product = 'USB Keyboard', serial = '0001' } = {}) {
        this.device = [18, 1, ...u16(0x0200), 0, 0, 0, 8, ...u16(vid), ...u16(pid), ...u16(0x0100), 1, 2, 3, 1];
        const iface = [9, 4, 0, 0, 1, 3, 1, 1, 0], hid = [9, 0x21, ...u16(0x0111), 0, 1, 0x22, ...u16(63)], ep = [7, 5, 0x81, 3, ...u16(8), 10];
        const body = [...iface, ...hid, ...ep];
        this.config = [9, 2, ...u16(9 + body.length), 1, 1, 0, 0xa0, 50, ...body];
        this.strings = [[4, 3, 0x09, 0x04], str(manufacturer), str(product), str(serial)];
        this.reports = [];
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
    type(text) {
        for (const ch of text) {
            const c = ch.toLowerCase(), shift = ch !== c ? 2 : 0;
            if (c >= 'a' && c <= 'z') this.tap(4 + c.charCodeAt(0) - 97, shift);
            else if (c >= '1' && c <= '9') this.tap(30 + c.charCodeAt(0) - 49);
            else if (c === '0') this.tap(39);
            else if (c === ' ') this.tap(44);
            else if (c === '\n') this.tap(40);
        }
    }
}
