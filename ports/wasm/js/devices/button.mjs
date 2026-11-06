// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/button.mjs — a push button between a GPIO and ground (active
// low, as on the MagTag: the pin reads high through a pull-up when released)
// or to 3.3 V (activeLow: false).

export class Button {
    constructor(pin, { activeLow = true } = {}) {
        this.pin = pin;
        this.activeLow = activeLow;
        this.pressed = false;
        this._bus = null;
    }

    attach(bus) {
        this._bus = bus;
        this._drive();
    }

    press() { this.pressed = true; this._drive(); }

    release() { this.pressed = false; this._drive(); }

    level() { return (this.pressed !== this.activeLow) ? 1 : 0; }

    // Re-assert the level every frame (a pin reset in C must not lose it).
    tick() { this._drive(); }

    _drive() { if (this._bus) this._bus.drivePin(this.pin, this.level()); }
}
