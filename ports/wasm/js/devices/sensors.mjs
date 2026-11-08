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
export const I2C_PARTS = {
    soil: { title: 'Adafruit STEMMA Soil Sensor (seesaw, 0x36)', address: 0x36, make: (o) => new SeesawSoilSensor(o) },
    mcp9600: { title: 'MCP9600 thermocouple amplifier (0x67)', address: 0x67, make: (o) => new MCP9600(o) },
};

/** Attach an external part to the board's I2C bus; returns the device. */
export function attachI2CPart(bus, name, { scl, address, ...options } = {}) {
    const part = I2C_PARTS[name];
    if (!part) throw new Error(`no part named ${name}: ${Object.keys(I2C_PARTS).join(', ')}`);
    const dev = part.make(options);
    bus.addI2C(address ?? part.address, dev, scl === undefined ? {} : { bus: scl });
    return dev;
}
