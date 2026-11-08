// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/crickit.mjs — the Adafruit Crickit's seesaw chip (a SAMD09 with
// Adafruit's seesaw firmware, I2C 0x49), at register level, enough for the
// adafruit_seesaw and adafruit_crickit libraries:
//
//   STATUS  hardware ID 0x55 (SAMD09), version (product 9999 = Crickit), reset, temperature
//   GPIO    direction, levels, pulls on the 8 signal pins (and the rest)
//   TIMER   PWM duty and frequency: servos 1-4, motors 1-2 (A/B), drives 1-4
//   ADC     the 8 signal pins as analog inputs
//   TOUCH   the 4 capacitive touch pads
//   NEOPIXEL the NeoPixel terminal (and the onboard pixel)
//
// What the program drives is readable as outputs(): servo pulse widths and
// angles, motor throttles, drive levels, NeoPixel colors.

const STATUS = 0x00, GPIO = 0x01, TIMER = 0x08, ADC = 0x09, NEOPIXEL = 0x0E, TOUCH = 0x0F;
const CRICKIT_PID = 9999;
// The order of the seesaw firmware's PWM channels on the Crickit (adafruit_seesaw.crickit).
const PWM_NAMES = ['servo4', 'servo3', 'servo2', 'servo1', 'motor2b', 'motor2a', 'motor1a', 'motor1b', 'drive4', 'drive3', 'drive2', 'drive1'];
const SIGNAL_PINS = [2, 3, 40, 41, 11, 10, 9, 8];          // signals 1-8 (also ADC channels 0-7)

export class SeesawCrickit {
    constructor() { this.reset(); this.touched = [false, false, false, false]; this.signalIn = new Map(); this.steppers = { motor: new StepperTracker(), drive: new StepperTracker() }; }

    reset() {
        this.pwm = new Array(12).fill(0);
        this.freq = new Array(12).fill(0);
        this.dir = 0n; this.out = 0n; this.pull = 0n;
        this.pixels = new Map();          // seesaw pin -> Uint8Array buffer
        this.pixelPin = 20;
        this.last = [0, 0];
    }

    /** An external level on a signal pin (1-8), as a switch or sensor would give; null to let it float. */
    setSignal(n, level) { if (level === null) this.signalIn.delete(SIGNAL_PINS[n - 1]); else this.signalIn.set(SIGNAL_PINS[n - 1], level ? 1 : 0); }
    /** An analog voltage (0..3.3 V) on a signal pin, for analog reads. */
    setSignalVolts(n, volts) { (this.analogIn ||= new Map()).set(n - 1, volts); }
    touch(n, on = true) { this.touched[n - 1] = Boolean(on); }

    i2cTransfer(out, inLen) {
        if (out.length >= 2) {
            this.last = [out[0], out[1]];
            this._write(out[0], out[1], out.subarray(2));
        }
        return inLen ? this._read(this.last[0], this.last[1], inLen) : new Uint8Array(0);
    }

    _level(pin) {
        const bit = 1n << BigInt(pin);
        if (this.dir & bit) return (this.out & bit) ? 1 : 0;
        if (this.signalIn.has(pin)) return this.signalIn.get(pin);
        if (this.pull & bit) return (this.out & bit) ? 1 : 0;    // the output register picks pull-up or -down
        return 0;
    }

    _write(base, reg, d) {
        const word = (i) => BigInt(((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0);
        const mask = () => (d.length >= 8 ? (word(4) << 32n) | word(0) : d.length >= 4 ? word(0) : 0n);
        if (base === STATUS && reg === 0x7F) this.reset();
        else if (base === GPIO) {
            const m = mask();
            if (reg === 0x02) this.dir |= m;
            else if (reg === 0x03) this.dir &= ~m;
            else if (reg === 0x05) this.out |= m;
            else if (reg === 0x06) this.out &= ~m;
            else if (reg === 0x07) this.out ^= m;
            else if (reg === 0x0B) this.pull |= m;
            else if (reg === 0x0C) this.pull &= ~m;
        } else if (base === TIMER && d.length >= 3 && d[0] < 12) {
            const v = (d[1] << 8) | d[2];
            if (reg === 0x01) { this.pwm[d[0]] = v; this._trackSteppers(); }
            else if (reg === 0x02) this.freq[d[0]] = v;
        } else if (base === NEOPIXEL) {
            if (reg === 0x01) this.pixelPin = d[0];
            else if (reg === 0x03) this.pixels.set(this.pixelPin, new Uint8Array((d[0] << 8) | d[1]));
            else if (reg === 0x04) {
                const buf = this.pixels.get(this.pixelPin) || new Uint8Array(0);
                const off = (d[0] << 8) | d[1];
                for (let i = 2; i < d.length && off + i - 2 < buf.length; i++) buf[off + i - 2] = d[i];
            }
        }
    }

    _read(base, reg, n) {
        const out = new Uint8Array(n);
        const put32 = (v) => { for (let i = 0; i < Math.min(4, n); i++) out[i] = Number((BigInt(v) >> BigInt(24 - 8 * i)) & 0xFFn); };
        const put16 = (v) => { out[0] = (v >> 8) & 0xFF; if (n > 1) out[1] = v & 0xFF; };
        if (base === STATUS) {
            if (reg === 0x01) out[0] = 0x55;                                  // SAMD09
            else if (reg === 0x02) put32((CRICKIT_PID * 65536 + 0x0716) >>> 0);
            else if (reg === 0x04) put32(Math.round(25 / 0.00001525878));      // 25 °C
        } else if (base === GPIO && reg === 0x04) {
            let lo = 0, hi = 0;
            for (let p = 0; p < 64; p++) if (this._level(p)) { if (p < 32) lo |= (1 << p); else hi |= (1 << (p - 32)); }
            const words = [lo >>> 0, hi >>> 0];
            for (let i = 0; i < n; i++) out[i] = (words[i >> 2] >>> (24 - 8 * (i & 3))) & 0xFF;
        } else if (base === ADC && reg >= 0x07 && reg < 0x07 + 8) {
            const ch = reg - 0x07;
            const volts = this.analogIn?.get(ch) ?? (this._level(SIGNAL_PINS[ch]) ? 3.3 : 0);
            put16(Math.round((volts / 3.3) * 1023));
        } else if (base === TOUCH && reg >= 0x10 && reg < 0x14) {
            put16(this.touched[reg - 0x10] ? 900 : 280);
        }
        return out;
    }

    // A stepper on the motor terminals (coils motor1 a/b, motor2 a/b, as
    // adafruit_crickit's stepper_motor) or on the drives (drive 1, 3, 2, 4, as
    // drive_stepper_motor): the coils' currents give an electrical angle, and
    // its changes, a quarter turn per full step, give the position.
    _trackSteppers() {
        const d = (name) => this.pwm[PWM_NAMES.indexOf(name)] / 65535;
        this.steppers.motor.update([d('motor1a'), d('motor1b'), d('motor2a'), d('motor2b')]);
        this.steppers.drive.update([d('drive1'), d('drive3'), d('drive2'), d('drive4')]);
    }

    /** What the program is driving, by name. */
    outputs() {
        const duty = (name) => this.pwm[PWM_NAMES.indexOf(name)] / 65535;
        const servo = (k) => {
            const f = this.freq[PWM_NAMES.indexOf(`servo${k}`)] || 50;
            const us = Math.round((duty(`servo${k}`) * 1e6) / f);
            // adafruit_crickit's servos: 750-2250 µs for 0-180° (adafruit_motor's defaults)
            return { pulse_us: us, angle: us ? Math.round(Math.max(0, Math.min(180, ((us - 750) / 1500) * 180))) : null };
        };
        const motor = (k) => +(duty(`motor${k}a`) - duty(`motor${k}b`)).toFixed(2);
        const px = (pin) => { const b = this.pixels.get(pin); if (!b) return []; const c = []; for (let i = 0; i + 2 < b.length; i += 3) c.push([b[i + 1], b[i], b[i + 2]]); return c; };
        return {
            servos: [1, 2, 3, 4].map(servo),
            motors: [1, 2].map(motor),
            drives: [1, 2, 3, 4].map((k) => +duty(`drive${k}`).toFixed(2)),
            signals: SIGNAL_PINS.map((p) => this._level(p)),
            neopixels: px(20),
            steppers: { motor: this.steppers.motor.steps(), drive: this.steppers.drive.steps() },
        };
    }
}

/** Follows a 4-coil stepper (adafruit_motor's coil order: A+, A-, B+, B-) from its coil currents. */
export class StepperTracker {
    constructor() { this.angle = null; this.total = 0; }
    update([a1, a2, b1, b2]) {
        if (!(a1 || a2 || b1 || b2)) return;                  // nothing energized (between writes, or released)
        const angle = Math.atan2(b1 - b2, a1 - a2) * 180 / Math.PI;
        if (this.angle !== null) {
            let delta = angle - this.angle;
            if (delta > 180) delta -= 360;
            if (delta <= -180) delta += 360;
            this.total += delta;
        }
        this.angle = angle;
    }
    /** Full steps from the start (adafruit_motor's FORWARD counts up), to a tenth for microsteps. */
    steps() { return Math.round((-this.total / 90) * 10) / 10; }
}
