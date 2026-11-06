// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/led.mjs — an LED on a GPIO (lit when the pin is high, or low
// with activeLow).  Counts changes, so blinking is visible in tests.

export class LED {
    constructor(pin, { activeLow = false } = {}) {
        this.pin = pin;
        this.activeLow = activeLow;
        this.on = false;
        this.changes = 0;
    }

    attach(bus) { this.on = (bus.readPin(this.pin) === 1) !== this.activeLow; }

    onPinChanged(pin, value) {
        if (pin !== this.pin) return;
        const on = (value === 1) !== this.activeLow;
        if (on !== this.on) { this.on = on; this.changes++; }
    }
}
