// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/adt7410.mjs — an ADT7410 temperature sensor (I2C, 0x48 on the
// PyPortal), at register level for adafruit_adt7410: temperature (13-bit, or
// 16-bit when CONFIG asks), status, CONFIG, the ID register (0xCB).

export class ADT7410 {
    constructor({ celsius = 22 } = {}) { this.celsius = celsius; this.regs = new Uint8Array(0x30); this.regs[0x0B] = 0xCB; this.ptr = 0; }
    setTemperature(c) { this.celsius = c; }
    _temp() {
        const hires = this.regs[0x03] & 0x80;
        const v = hires ? Math.round(this.celsius * 128) : Math.round(this.celsius * 16) << 3;
        return v & 0xFFFF;
    }
    i2cTransfer(out, inLen) {
        if (out.length) { this.ptr = out[0]; for (let i = 1; i < out.length; i++) this.regs[(this.ptr + i - 1) & 0x2F] = out[i]; }
        if (!inLen) return new Uint8Array(0);
        const r = new Uint8Array(inLen);
        const t = this._temp();
        for (let i = 0; i < inLen; i++) {
            const reg = this.ptr + i;
            r[i] = reg === 0x00 ? t >> 8 : reg === 0x01 ? t & 0xFF : reg === 0x02 ? 0x00 : this.regs[reg & 0x2F];
        }
        return r;
    }
}
