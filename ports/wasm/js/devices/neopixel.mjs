// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/neopixel.mjs — a strip of WS2812-style RGB pixels on a data pin,
// optionally behind a power switch (the MagTag powers its four NeoPixels
// through NEOPIXEL_POWER, active low).  Unpowered pixels are dark and ignore
// data; when power is cut they forget their colors.

export class NeoPixelStrip {
    constructor(dataPin, count, { order = 'GRB', powerPin = null, powerActiveLow = true } = {}) {
        this.dataPin = dataPin;
        this.count = count;
        this.order = order;
        this.powerPin = powerPin;
        this.powerActiveLow = powerActiveLow;
        this.colors = Array.from({ length: count }, () => [0, 0, 0]);
        this.powered = powerPin === null;
        this.ignoredWhileUnpowered = 0;
    }

    attach(bus) {
        if (this.powerPin !== null) this.powered = this._isPowered(bus.readPin(this.powerPin));
    }

    _isPowered(level) { return this.powerActiveLow ? level === 0 : level === 1; }

    onPinChanged(pin, value) {
        if (pin !== this.powerPin) return;
        this.powered = this._isPowered(value);
        if (!this.powered) {
            // Unpowered NeoPixels forget their colours (kept here for reports: what they showed last).
            if (this.colors.some((c) => c.some(Boolean))) this.lastShownBeforePowerOff = this.colors.map((c) => [...c]);
            this.colors = this.colors.map(() => [0, 0, 0]);
        }
    }

    pixelData(bytes) {
        if (!this.powered) { this.ignoredWhileUnpowered++; return; }
        const bpp = this.order.length;
        for (let i = 0; i < this.count && (i + 1) * bpp <= bytes.length; i++) {
            const px = {};
            for (let k = 0; k < bpp; k++) px[this.order[k]] = bytes[i * bpp + k];
            this.colors[i] = [px.R, px.G, px.B];
        }
    }

    /** What a viewer sees: each pixel's [r, g, b], dark when unpowered. */
    shown() {
        return this.colors.map((c) => (this.powered ? c.slice() : [0, 0, 0]));
    }
}
