// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/analog.mjs — things that put a voltage on an MCU analog input.
// The MCU reads 0..65535 for 0..vref volts (analogio.AnalogIn.value).

export class AnalogSource {
    /** @param {number} pin   @param {number} volts  @param {object} [o] {vref} */
    constructor(pin, volts = 0, { vref = 3.3 } = {}) {
        this.pin = pin;
        this.vref = vref;
        this.volts = volts;
        this._bus = null;
    }

    attach(bus) { this._bus = bus; this._drive(); }

    set(volts) { this.volts = volts; this._drive(); }

    tick() { this._drive(); }

    _drive() { if (this._bus) this._bus.driveAnalog(this.pin, (this.volts / this.vref) * 65535); }
}

/** A light sensor whose output scales with brightness (0 dark .. 1 bright). */
export class LightSensor extends AnalogSource {
    constructor(pin, brightness = 0.5, options) { super(pin, 0, options); this.setBrightness(brightness); }
    setBrightness(b) { this.brightness = Math.max(0, Math.min(1, b)); this.set(this.brightness * this.vref); }
}

/** A battery seen through a voltage divider (the MagTag divides by 2). */
export class BatteryMonitor extends AnalogSource {
    constructor(pin, batteryVolts = 4.0, { divider = 2, ...options } = {}) {
        super(pin, 0, options);
        this.divider = divider;
        this.setBattery(batteryVolts);
    }
    setBattery(v) { this.batteryVolts = v; this.set(v / this.divider); }
}
