// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/touchscreen.mjs — a 4-wire resistive touchscreen, answering the
// way adafruit_touchscreen measures it: drive XR low and YD high and read XL
// and YU for the pressure; drive YU high and YD low and read XR for X; drive
// XR high and XL low and read YU for Y.  Untouched, the plates don't meet:
// the pressure reads 0.  Raw readings span the PyPortal's usual calibration
// ((5200, 59000), (5800, 57000)), so guides' screen coordinates come out right.

export class ResistiveTouchscreen {
    constructor({ xl, xr, yd, yu, calibration = [[5200, 59000], [5800, 57000]] } = {}) {
        Object.assign(this, { xl, xr, yd, yu, calibration });
        this.point = null;          // {x, y} as fractions of the width and height, or null
        this.out = {};
    }

    attach(bus) { this._bus = bus; }

    /** Touch at fx, fy (0..1 across and down the screen), or null to let go. */
    touch(fx, fy) { this.point = fx === null || fx === undefined ? null : { x: Math.max(0, Math.min(1, fx)), y: Math.max(0, Math.min(1, fy)) }; }

    onPinChanged(pin, value) { if ([this.xl, this.xr, this.yd, this.yu].includes(pin)) this.out[pin] = value; }

    onPinRead(pin, bus) {
        const p = this.point, [cx, cy] = this.calibration;
        let v = null;
        if (pin === this.xl) v = p ? 20000 : 0;                                    // pressure: z1
        else if (pin === this.yu) {
            if (this.out[this.xr] === 1) v = p ? cy[0] + p.y * (cy[1] - cy[0]) : 0;  // Y
            else v = p ? 30000 : 65535;                                              // pressure: z2
        } else if (pin === this.xr) v = p ? cx[0] + p.x * (cx[1] - cx[0]) : 0;    // X
        if (v !== null) bus.driveAnalog(pin, v);
    }
}
