// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/touchpad.mjs — a capacitive touch pad, as CircuitPython's
// software touchio measures one (shared-module/touchio/TouchIn.c): the MCU
// drives the pad high, makes it an input, and counts reads until it falls.
// A touched pad (more capacitance) stays high for more reads.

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

    // The MCU charged the pad: it stays high for a while after.
    onPinChanged(pin, value) {
        if (pin === this.pin && value === 1) this._left = this.touched ? this.touchedReads : this.untouchedReads;
    }

    onPinRead(pin, bus) {
        if (pin !== this.pin || this._left <= 0) return;
        if (--this._left === 0) bus.drivePin(this.pin, 0);   // discharged through the 1 MΩ pull-down
    }
}
