// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/switch.mjs — a slide switch between a GPIO and ground in one
// position (open in the other, so the pin reads its pull-up).  The Circuit
// Playground's switch reads True to the left.

export class SlideSwitch {
    constructor(pin, { closedPosition = 'right', position = 'left' } = {}) {
        this.pin = pin;
        this.closedPosition = closedPosition;
        this.position = position;
    }

    attach(bus) { this._bus = bus; this._drive(); }

    set(position) { this.position = position; this._drive(); }

    toggle() { this.set(this.position === 'left' ? 'right' : 'left'); }

    tick() { this._drive(); }

    _drive() { if (this._bus) this._bus.drivePin(this.pin, this.position === this.closedPosition ? 0 : 1); }
}
