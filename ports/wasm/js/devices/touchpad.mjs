// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/touchpad.mjs — a capacitive touch pad, as CircuitPython's
// software touchio measures one (shared-module/touchio/TouchIn.c): the MCU
// drives the pad high, makes it an input, and counts reads until it falls.
// A touched pad (more capacitance) stays high for more reads.  The pad's
// charge holds the pin high once the MCU lets go of it, until it has run out
// through the pad's 1 MΩ pull-down, which then holds the pin low.

export class TouchPad {
    constructor(pin, { untouchedReads = 20, touchedReads = 80 } = {}) {
        this.pin = pin;
        this.untouchedReads = untouchedReads;
        this.touchedReads = touchedReads;
        this.touched = false;
        this._left = 0;
    }

    attach(bus) { this._bus = bus; }

    touch(on = true) { this.touched = Boolean(on); }

    // The MCU charges the pad by driving it high (or empties it, driving it low); let go of, the
    // pad holds the pin high while charged.  (The pin used to keep the level the MCU drove, which
    // this relied on: review finding R44.)
    onPinChanged(pin, value, bus, released = false) {
        if (pin !== this.pin) return;
        if (released) {
            if (this._left > 0) bus.drivePin(this.pin, 1);
        } else {
            this._left = value === 1 ? (this.touched ? this.touchedReads : this.untouchedReads) : 0;
        }
    }

    onPinRead(pin, bus) {
        if (pin !== this.pin || this._left <= 0) return;
        if (--this._left === 0) bus.drivePin(this.pin, 0);   // discharged through the 1 MΩ pull-down
    }
}
