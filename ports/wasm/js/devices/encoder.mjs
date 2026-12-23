// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/encoder.mjs — a rotary encoder (quadrature, 4 steps per detent,
// both pins pulled up and reading high at a detent) on two GPIOs.  Turning
// it queues quarter steps; one is applied each time the program reads the A
// pin, so a program polling the pins (the rotaryio stand-in) sees every
// step, however fast the dial was turned.  An optional push switch on a
// third pin reads low while pressed (pulled up otherwise).

// One quarter step clockwise from each AB state (the order rotaryio counts up).
const CW = { 0: 1, 1: 3, 3: 2, 2: 0 };
const CCW = { 1: 0, 3: 1, 2: 3, 0: 2 };

export class RotaryEncoder {
    constructor(pinA, pinB, { detentsPerTurn = 20, switchPin = null } = {}) {
        this.switchPin = switchPin;
        this.pressed = false;
        this.pinA = pinA;
        this.pinB = pinB;
        this.detentsPerTurn = detentsPerTurn;
        this.state = 3;              // at a detent: A and B high
        this.queue = [];
        this.turned = 0;             // detents applied so far (clockwise positive)
        this._bus = null;
    }

    attach(bus) { this._bus = bus; this._drive(); }

    /** Turn by whole detents (positive: clockwise). */
    turn(detents) {
        const step = detents > 0 ? 1 : -1;
        for (let i = 0; i < Math.abs(detents) * 4; i++) this.queue.push(step);
    }

    onPinRead(pin) {
        if (pin !== this.pinA || !this.queue.length) return;
        const step = this.queue.shift();
        this.state = step > 0 ? CW[this.state] : CCW[this.state];
        if (this.state === 3) this.turned += step;
        this._drive();
    }

    /** Press (or release) the encoder's push switch. */
    press(on = true) { this.pressed = Boolean(on); this._drive(); }

    tick() { this._drive(); }

    _drive() {
        if (!this._bus) return;
        this._bus.drivePin(this.pinA, (this.state >> 1) & 1);
        this._bus.drivePin(this.pinB, this.state & 1);
        if (this.switchPin !== null) this._bus.drivePin(this.switchPin, this.pressed ? 0 : 1);
    }
}
