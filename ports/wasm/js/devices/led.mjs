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

    // (At attach nothing drives the pin yet: an active-low LED starts dark, not lit by the low a floating pin reads.)
    attach(bus) { this.on = !this.activeLow && bus.readPin(this.pin) === 1; }

    // Lit while the MCU drives its pin to the LED's on level; dark when the pin isn't driven (an
    // input, or reset), whatever it reads then (review finding R44: it stayed lit).
    onPinChanged(pin, value, bus, released = false) {
        if (pin !== this.pin) return;
        const on = !released && (value === 1) !== this.activeLow;
        if (on !== this.on) { this.on = on; this.changes++; }
    }
}

/** A display backlight: lit while its pin is driven high or runs PWM (busdisplay drives it
 *  with pwmio at the display's brightness), dark when driven low or released. */
export class Backlight {
    constructor(pin) { this.pin = pin; this.on = false; }
    attach(bus) { this._bus = bus; }
    tick() {
        const s = this._bus?._slot?.(this.pin);
        if (!s) return;
        const ROLE = 4, VALUE = 2, ROLE_PWM = 0x05, ROLE_DIGITAL_OUT = 0x02;
        this.on = s[ROLE] === ROLE_PWM || (s[ROLE] === ROLE_DIGITAL_OUT && s[VALUE] === 1);
    }
}
