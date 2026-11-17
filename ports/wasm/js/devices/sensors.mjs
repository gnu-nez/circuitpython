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

export const I2C_PARTS = {
    soil: { title: 'Adafruit STEMMA Soil Sensor (seesaw, 0x36)', address: 0x36, make: (o) => new SeesawSoilSensor(o) },
    mcp9600: { title: 'MCP9600 thermocouple amplifier (0x67)', address: 0x67, make: (o) => new MCP9600(o) },
    si7021: { title: 'Si7021 humidity and temperature (0x40)', address: 0x40, make: (o) => new Si7021(o) },
    aht20: { title: 'AHT20 temperature and humidity (0x38)', address: 0x38, make: (o) => new AHT20(o) },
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
