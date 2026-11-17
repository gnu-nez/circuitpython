// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/sensors.mjs — external I2C sensors the Learning Guides use, at
// the level their Adafruit drivers read them:
//   SeesawSoilSensor  Adafruit STEMMA Soil Sensor (seesaw on a SAMD09) at 0x36:
//                     adafruit_seesaw's moisture_read() (capacitive touch
//                     channel 0, about 200 dry to 2000 in water) and get_temp()
//   MCP9600           thermocouple amplifier at 0x67 (0x60-0x67): adafruit_mcp9600's
//                     temperature (hot junction), ambient_temperature (cold
//                     junction) and delta_temperature, its device ID check (0x40),
//                     and the thermocouple type it's set to

import { SpiTft, SsdEpaper, TSC2007, MAX17048, STCC4, Si7021, SeesawGamepad } from './featherwings.mjs';
import { SX1276 } from './sx1276.mjs';

// seesaw: transfers are [module base, function register, data...]; a read
// returns that function's bytes (big-endian).
export class SeesawSoilSensor {
    constructor({ moisture = 500, celsius = 22 } = {}) {
        Object.assign(this, { moisture, celsius });
        this.base = 0; this.fn = 0;
    }
    setMoisture(v) { this.moisture = Math.max(0, Math.min(65534, Math.round(v))); }
    setTemperature(c) { this.celsius = c; }
    i2cTransfer(out, inLen) {
        if (out.length >= 2) { this.base = out[0]; this.fn = out[1]; }
        if (!inLen) return new Uint8Array(0);
        const r = new Uint8Array(inLen);
        const be = (v, n) => { for (let i = 0; i < Math.min(n, inLen); i++) r[i] = (v >>> (8 * (n - 1 - i))) & 0xFF; };
        if (this.base === 0x00 && this.fn === 0x01) be(0x55, 1);                        // HW_ID: SAMD09
        else if (this.base === 0x00 && this.fn === 0x02) be((4026 << 16) | 0x2B1A, 4);  // VERSION: product 4026
        else if (this.base === 0x00 && this.fn === 0x03) be(1 << 0x0F, 4);              // OPTIONS: has touch
        else if (this.base === 0x00 && this.fn === 0x04) be(Math.round(this.celsius * 65536) & 0x3FFFFFFF, 4);   // TEMP: 16.16
        else if (this.base === 0x0F && this.fn === 0x10) be(this.moisture, 2);          // TOUCH channel 0
        return r;
    }
}

// MCP9600: a register pointer, then 2-byte registers (temperatures in
// 1/16 °C, 13-bit two's complement as the driver reads them).
export class MCP9600 {
    constructor({ celsius = 22, ambient = 22 } = {}) {
        Object.assign(this, { celsius, ambient });
        this.ptr = 0; this.thermCfg = 0; this.devCfg = 0;
    }
    setTemperature(c) { this.celsius = c; }
    setAmbient(c) { this.ambient = c; }
    get type() { return 'KJTNSEBR'[(this.thermCfg >> 4) & 7]; }
    i2cTransfer(out, inLen) {
        if (out.length) {
            this.ptr = out[0];
            if (out.length > 1 && this.ptr === 0x05) this.thermCfg = out[1];
            if (out.length > 1 && this.ptr === 0x06) this.devCfg = out[1];
        }
        if (!inLen) return new Uint8Array(0);
        const t16 = (c) => Math.round(c * 16) & 0xFFFF;
        const reg = { 0x00: t16(this.celsius), 0x01: t16(this.celsius - this.ambient), 0x02: t16(this.ambient),
            0x04: 0x40, 0x20: 0x4014 }[this.ptr];                                       // status: burst complete; ID 0x40, rev 0x14
        const r = new Uint8Array(inLen);
        if (this.ptr === 0x05) r[0] = this.thermCfg;
        else if (this.ptr === 0x06) r[0] = this.devCfg;
        else if (reg !== undefined) { r[0] = reg >> 8; if (inLen > 1) r[1] = reg & 0xFF; }
        return r;
    }
}

/** External parts any board can have on its I2C bus (STEMMA QT / Qw/ST), by name. */
/**
 * An AHT20 temperature and humidity sensor (I2C, 0x38), for adafruit_ahtx0: a soft reset (0xBA), a
 * calibration (0xBE 08 00, or the AHT10's 0xE1), a measurement (0xAC 33 00), and then six bytes
 * (seven with the AHT20's CRC): the status (0x08 calibrated; never busy here), 20 bits of humidity
 * (% x 2^20 / 100) and 20 of temperature ((C + 50) x 2^20 / 200).  A status read alone is the one byte.
 */
export class AHT20 {
    constructor({ celsius = 22, humidity = 45 } = {}) {
        this.celsius = celsius; this.humidity = humidity; this.calibrated = false; this.frame = null; this.measurements = 0;
    }
    _status() { return this.calibrated ? 0x1C : 0x10; }
    _measure() {
        const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
        const h = clamp(Math.round(clamp(this.humidity, 0, 100) / 100 * 0x100000), 0, 0xFFFFF);
        const t = clamp(Math.round((clamp(this.celsius, -50, 150) + 50) / 200 * 0x100000), 0, 0xFFFFF);
        const f = new Uint8Array([this._status(), h >> 12, (h >> 4) & 0xFF, ((h & 0xF) << 4) | (t >> 16), (t >> 8) & 0xFF, t & 0xFF, 0]);
        let crc = 0xFF;                                     // CRC-8, polynomial 0x31, over the first six
        for (let i = 0; i < 6; i++) { crc ^= f[i]; for (let b = 0; b < 8; b++) crc = crc & 0x80 ? ((crc << 1) ^ 0x31) & 0xFF : (crc << 1) & 0xFF; }
        f[6] = crc;
        this.measurements++;
        return f;
    }
    i2cTransfer(out, inLen) {
        if (out.length) {
            const c = out[0];
            if (c === 0xBA) { this.calibrated = false; this.frame = null; }
            else if (c === 0xBE || c === 0xE1) this.calibrated = true;
            else if (c === 0xAC) this.frame = this._measure();
        }
        if (!inLen) return new Uint8Array(0);
        const r = new Uint8Array(inLen);
        if (this.frame && inLen >= 6) { r.set(this.frame.subarray(0, Math.min(inLen, 7))); this.frame = null; }
        else r[0] = this._status();
        return r;
    }
}

/**
 * An MCP9808 temperature sensor (I2C, 0x18; 0x18-0x1F by its pins), for adafruit_mcp9808: 16-bit
 * registers, big-endian, a register pointer then reads: 0x05 the temperature (13 bits, 1/16 °C, the
 * sign in bit 12, the alert flags above), 0x06 the manufacturer (0x0054), 0x07 the device (0x04, rev 0),
 * 0x01 the configuration, 0x08 the resolution (one byte, 0x03: 1/16 °C); the limits 0x02-0x04 kept.
 */
export class MCP9808 {
    constructor({ celsius = 22.25 } = {}) { this.celsius = celsius; this.ptr = 0; this.regs = { 1: 0, 2: 0, 3: 0, 4: 0, 8: 3 }; }
    _temp() {
        const t = Math.round(Math.max(-40, Math.min(125, this.celsius)) * 16) & 0x1FFF;
        return t;
    }
    _read(reg) {
        if (reg === 5) return this._temp();
        if (reg === 6) return 0x0054;
        if (reg === 7) return 0x0400;
        return this.regs[reg] ?? 0;
    }
    i2cTransfer(out, inLen) {
        if (out.length) {
            this.ptr = out[0] & 0x0F;
            if (out.length >= 2) this.regs[this.ptr] = this.ptr === 8 ? out[1] : ((out[1] << 8) | (out[2] ?? 0));
        }
        const r = new Uint8Array(inLen);
        if (!inLen) return r;
        const v = this._read(this.ptr);
        if (this.ptr === 8) r[0] = v & 0xFF; else { r[0] = (v >> 8) & 0xFF; if (inLen > 1) r[1] = v & 0xFF; }
        return r;
    }
}

/**
 * A PCF8523 real-time clock (I2C, 0x68), for adafruit_pcf8523 (the PiCowbell Adalogger's, the Adalogger
 * FeatherWing's): 20 registers, a register pointer then reads or writes, auto-incrementing.  The time
 * (0x03-0x09, BCD: seconds with the oscillator-stop flag in bit 7, minutes, hours, days, weekdays,
 * months, years from 2000) runs on from what was written, by the computer's clock.  Until it's set it
 * says the oscillator stopped (lost power), as a new one does.
 */
export class PCF8523 {
    constructor() { this.regs = new Uint8Array(20); this.ptr = 0; this.base = Date.UTC(2000, 0, 1); this.setAt = Date.now(); this.regs[0x03] = 0x80; this.regs[0x02] = 0xE0; }
    _now() { return new Date(this.base + (Date.now() - this.setAt)); }
    _timeRegs() {
        const d = this._now(), bcd = (n) => ((Math.floor(n / 10) << 4) | (n % 10));
        return [(this.regs[0x03] & 0x80) | bcd(d.getUTCSeconds()), bcd(d.getUTCMinutes()), bcd(d.getUTCHours()), bcd(d.getUTCDate()),
            d.getUTCDay(), bcd(d.getUTCMonth() + 1), bcd(d.getUTCFullYear() - 2000)];
    }
    i2cTransfer(out, inLen) {
        if (out.length) {
            this.ptr = out[0] % 20;
            if (out.length > 1) {
                const t = this._timeRegs();
                for (let k = 0; k < 7; k++) this.regs[0x03 + k] = t[k];
                let wroteTime = false;
                for (let k = 1; k < out.length; k++) { const r = (this.ptr + k - 1) % 20; this.regs[r] = out[k]; if (r >= 0x03 && r <= 0x09) wroteTime = true; }
                if (wroteTime) {
                    const un = (b) => ((b >> 4) * 10) + (b & 0x0F), g = this.regs;
                    this.base = Date.UTC(2000 + un(g[0x09]), un(g[0x08] & 0x1F) - 1, un(g[0x06] & 0x3F), un(g[0x05] & 0x3F), un(g[0x04] & 0x7F), un(g[0x03] & 0x7F));
                    this.setAt = Date.now();
                }
            }
        }
        const r = new Uint8Array(inLen), t = this._timeRegs();
        for (let k = 0; k < inLen; k++) { const reg = (this.ptr + k) % 20; r[k] = reg >= 0x03 && reg <= 0x09 ? t[reg - 0x03] : this.regs[reg]; }
        return r;
    }
}

/**
 * An AW9523 GPIO expander and LED driver (I2C, 0x58-0x5B), for adafruit_aw9523: 16 pins (P0_0-7, P1_0-7)
 * whose registers come in pairs, port 0 then port 1 (the library reads and writes them as 16-bit,
 * little-endian): 0x00 inputs, 0x02 outputs, 0x04 directions (1: input), 0x06 interrupt enables,
 * 0x12 LED mode (0: constant-current LED, 1: GPIO); 0x10 the chip id (0x23, which the library checks),
 * 0x11 the general configuration, 0x20-0x2F each pin's LED current, 0x7F a soft reset.  An input reads
 * what's given to it (setInput: a button, high until pressed), else 1; an LED pin is lit by its current.
 */
export class AW9523 {
    constructor() { this.reset(); this.external = new Array(16).fill(1); }
    reset() { this.regs = new Uint8Array(0x80); this.regs[0x04] = 0xFF; this.regs[0x05] = 0xFF; this.regs[0x12] = 0xFF; this.regs[0x13] = 0xFF; this.regs[0x10] = 0x23; this.ptr = 0; this.updates = 0; }
    setInput(pin, level) { this.external[pin] = level ? 1 : 0; }
    _dimReg(pin) { const port = pin >> 3, bit = pin & 7; return port === 0 ? 0x24 + bit : (bit < 4 ? 0x20 + bit : 0x2C + bit - 4); }
    /** Each pin as the board sees it: { input, level, led (0-255 current, LED mode) }. */
    pins() {
        return [...Array(16).keys()].map((p) => {
            const port = p >> 3, bit = 1 << (p & 7), input = Boolean(this.regs[0x04 + port] & bit), ledMode = !(this.regs[0x12 + port] & bit);
            return { input, level: input ? this.external[p] : (this.regs[0x02 + port] & bit ? 1 : 0), led: ledMode ? this.regs[this._dimReg(p)] : null };
        });
    }
    _read(reg) {
        if (reg === 0x00 || reg === 0x01) {
            let v = 0; const pins = this.pins();
            for (let b = 0; b < 8; b++) v |= pins[(reg & 1) * 8 + b].level << b;
            return v;
        }
        return this.regs[reg & 0x7F];
    }
    i2cTransfer(out, inLen) {
        if (out.length) {
            this.ptr = out[0] & 0x7F;
            for (let k = 1; k < out.length; k++) {
                const reg = (this.ptr + k - 1) & 0x7F;
                if (reg === 0x7F) { if (out[k] === 0x00) { const ext = this.external; this.reset(); this.external = ext; } continue; }
                if (reg !== 0x10 && reg > 0x01) this.regs[reg] = out[k];
            }
            if (out.length > 1) this.updates++;
        }
        const r = new Uint8Array(inLen);
        for (let k = 0; k < inLen; k++) r[k] = this._read((this.ptr + k) & 0x7F);
        return r;
    }
}

/**
 * An IS31FL3731 charlieplexed LED driver (I2C, 0x74-0x77), for adafruit_is31fl3731 (the 16x9 CharliePlex
 * matrices, Little Connection Machine): its registers in pages, chosen by writing the page to 0xFD;
 * pages 0-7 are frames (0x00-0x11 each LED's enable bit, 0x12-0x23 blink bits, 0x24-0xB3 each LED's
 * brightness), page 0x0B the configuration (0x00 the mode, 0x01 the frame shown in picture mode, 0x0A
 * shutdown: 0 is off).  A write sets from its first byte's register on, a read reads from there.  What's
 * seen: the shown frame's LEDs, each its brightness if enabled (LED x + 16 y on a 16x9 matrix).
 */
export class IS31FL3731 {
    constructor({ width = 16, height = 9 } = {}) {
        this.width = width; this.height = height;
        this.frames = [...Array(8)].map(() => new Uint8Array(0xB4)); this.config = new Uint8Array(0x0D);
        this.page = 0; this.ptr = 0; this.updates = 0;
    }
    _bank() { return this.page === 0x0B ? this.config : this.frames[this.page & 7]; }
    i2cTransfer(out, inLen) {
        if (out.length) {
            const reg = out[0];
            if (reg === 0xFD) { if (out.length > 1) this.page = out[1]; this.ptr = 0xFD; }
            else {
                this.ptr = reg;
                const bank = this._bank();
                for (let k = 1; k < out.length; k++) if (reg + k - 1 < bank.length) bank[reg + k - 1] = out[k];
                if (out.length > 1) this.updates++;
            }
        }
        const r = new Uint8Array(inLen);
        for (let k = 0; k < inLen; k++) r[k] = this.ptr === 0xFD ? this.page : (this._bank()[this.ptr + k] ?? 0);
        return r;
    }
    /** The brightness (0-255) the viewer sees for the LED at (x, y). */
    level(x, y) {
        if (!this.config[0x0A] || x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
        const f = this.frames[this.config[0x01] & 7], i = x + y * 16;
        return (f[i >> 3] >> (i & 7)) & 1 ? f[0x24 + i] : 0;
    }
    paint(rgba) {
        for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
            const o = (y * this.width + x) * 4, v = this.level(x, y), on = v ? 40 + Math.round(215 * v / 255) : 0;
            rgba[o] = on; rgba[o + 1] = Math.round(on * 0.85); rgba[o + 2] = Math.round(on * 0.6); rgba[o + 3] = 255;
        }
    }
}

export const I2C_PARTS = {
    soil: { title: 'Adafruit STEMMA Soil Sensor (seesaw, 0x36)', address: 0x36, make: (o) => new SeesawSoilSensor(o) },
    mcp9600: { title: 'MCP9600 thermocouple amplifier (0x67)', address: 0x67, make: (o) => new MCP9600(o) },
    si7021: { title: 'Si7021 humidity and temperature (0x40)', address: 0x40, make: (o) => new Si7021(o) },
    aht20: { title: 'AHT20 temperature and humidity (0x38)', address: 0x38, make: (o) => new AHT20(o) },
    mcp9808: { title: 'MCP9808 temperature (0x18)', address: 0x18, make: (o) => new MCP9808(o) },
    pcf8523: { title: 'PCF8523 real-time clock (0x68)', address: 0x68, make: () => new PCF8523() },
    aw9523: { title: 'AW9523 GPIO expander and LED driver (0x58)', address: 0x58, make: () => new AW9523() },
    is31fl3731: { title: 'IS31FL3731 16x9 CharliePlex LED matrix (0x74)', address: 0x74, addresses: [0x74, 0x75, 0x76, 0x77], make: () => new IS31FL3731() },
    max17048: { title: 'MAX17048 LiPo fuel gauge (0x36)', address: 0x36, make: (o) => new MAX17048(o) },
    stcc4: { title: 'Sensirion STCC4 CO2 sensor (0x64)', address: 0x64, make: (o) => new STCC4(o) },
    tsc2007: { title: 'TSC2007 resistive touch controller (0x48)', address: 0x48, make: (o) => new TSC2007(o) },
    gamepad: { title: 'Adafruit Mini I2C Gamepad (seesaw, 0x50)', address: 0x50, make: (o) => new SeesawGamepad(o) },
};

/** FeatherWings on SPI (with their chip select and D/C pins), plus any I2C chip they carry. */
export const WINGS = {
    tft35: { title: 'Adafruit 3.5" TFT FeatherWing V2 (HX8357 480x320, TSC2007 touch)', make: ({ cs, dc, clock }) => new SpiTft({ cs, dc, clock, width: 480, height: 320 }), i2c: 'tsc2007' },
    lorawing: { title: 'Adafruit LoRa Radio FeatherWing (RFM95W) on its CS, IRQ and RST jumpers', make: ({ cs, dc, busy = null, clock }) => new SX1276({ cs, dio0: dc, reset: busy, clock }) },
    tft_gizmo: { title: 'Adafruit TFT Gizmo (ST7789 240x240) on a Circuit Playground', make: ({ cs, dc, clock }) => new SpiTft({ cs, dc, clock, width: 240, height: 240 }) },
    eink42: { title: 'Adafruit 4.2" e-ink (SSD1683 400x300, black/white/red) on an eInk Feather Friend', make: ({ cs, dc, busy = null, clock }) => new SsdEpaper({ cs, dc, busy, clock, width: 400, height: 300 }) },
};

/** Attach a FeatherWing to a board (cs, dc: its pins on this board); returns { display, touch? }. */
export function attachWing(bus, name, { cs, dc, busy = null, clock, scl } = {}) {
    const w = WINGS[name];
    if (!w) throw new Error(`no FeatherWing named ${name}: ${Object.keys(WINGS).join(', ')}`);
    const display = bus.addSPI(bus.addPinDevice(w.make({ cs, dc, busy, clock })));
    const out = { display };
    if (w.i2c) out.touch = attachI2CPart(bus, w.i2c, { scl });
    return out;
}

/** Attach an external part to the board's I2C bus; returns the device. */
export function attachI2CPart(bus, name, { scl, address, ...options } = {}) {
    const part = I2C_PARTS[name];
    if (!part) throw new Error(`no part named ${name}: ${Object.keys(I2C_PARTS).join(', ')}`);
    const dev = part.make(options);
    bus.addI2C(address ?? part.address, dev, scl === undefined ? {} : { bus: scl });
    return dev;
}
