// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/lis3dh.mjs — register-level model of an ST LIS3DH accelerometer
// (I2C), as on the Adafruit MagTag (address 0x19, INT1 to GPIO9).
// Ported from the desktop MagTag simulator's magtag_sim/lis3dh.py.
//
// Accurate enough for the unmodified adafruit_lis3dh driver and for raw
// register code such as ST's DT0008 4D-orientation setup:
//   * WHO_AM_I, control registers, auto-increment (bit 7 of the sub-address)
//   * acceleration output honoring full scale (CTRL_REG4) and the low-power,
//     normal or high-resolution data width
//   * the INT1 generator: OR/AND events, 6D/4D movement and position,
//     threshold, duration, latching (LIR_INT1, cleared by reading INT1_SRC),
//     routing to the INT1 pin (CTRL_REG3 I1_IA1) and pin polarity (CTRL_REG6)
//
// The sensor is "ideal": readings are exactly the simulated gravity vector.
// Not modeled: FIFO, click/tap, INT2, high-pass filter, ADC, temperature;
// those registers read and write as plain storage.

const WHO_AM_I = 0x0F, CTRL_REG0 = 0x1E, CTRL_REG1 = 0x20, CTRL_REG3 = 0x22,
    CTRL_REG4 = 0x23, CTRL_REG5 = 0x24, CTRL_REG6 = 0x25, STATUS_REG = 0x27,
    OUT_X_L = 0x28, FIFO_SRC = 0x2F, INT1_CFG = 0x30, INT1_SRC = 0x31,
    INT1_THS = 0x32, INT1_DURATION = 0x33, INT2_SRC = 0x35, CLICK_SRC = 0x39;

const READ_ONLY = new Set([0x07, 0x08, 0x09, 0x0A, 0x0B, 0x0C, 0x0D, WHO_AM_I, STATUS_REG,
    0x28, 0x29, 0x2A, 0x2B, 0x2C, 0x2D, FIFO_SRC, INT1_SRC, INT2_SRC, CLICK_SRC]);
const ODR_HZ = { 1: 1, 2: 10, 3: 25, 4: 50, 5: 100, 6: 200, 7: 400, 8: 1600, 9: 1344 };
// Counts per g in the 16-bit left-justified output, matching adafruit_lis3dh's
// dividers so the driver reports exactly the simulated acceleration.
const COUNTS_PER_G = [16380, 8190, 4096, 1365];
const FULL_SCALE_G = [2.0, 4.0, 8.0, 16.0];
const THS_LSB_G = [0.016, 0.032, 0.062, 0.186];   // INT1_THS LSB for each full scale

// Board orientations -> gravity in g.  The Y sign is established by the
// dishwasher guide (y > 0 is right side up); X/Z signs are assumptions.
export const ORIENTATIONS = {
    upright: [0, 1, 0],
    rotated_cw: [-1, 0, 0],
    upside_down: [0, -1, 0],
    rotated_ccw: [1, 0, 0],
    face_up: [0, 0, 1],
    face_down: [0, 0, -1],
};

export class LIS3DH {
    /** @param {object} [options] {int1Pin: GPIO the INT1 line drives} */
    constructor({ int1Pin = null } = {}) {
        this.int1Pin = int1Pin;
        this.regs = new Uint8Array(0x40);
        this.accelG = [0, 1, 0];
        this._bus = null;
        this.powerOnReset();
    }

    attach(bus) {
        this._bus = bus;
        this._driveInt1();
    }

    /** Register defaults after power-up (a board reset doesn't do this). */
    powerOnReset() {
        this.regs.fill(0);
        this.regs[WHO_AM_I] = 0x33;
        this.regs[CTRL_REG0] = 0x10;
        this.regs[CTRL_REG1] = 0x07;
        this._pointer = 0;
        this._autoIncrement = false;
        this._ia = false;          // INT1 "interrupt active"
        this._srcLatched = 0;      // INT1_SRC captured when a latched interrupt fired
        this._clickSrc = 0;        // the click detector's CLICK_SRC (tap())
        this._clickUntil = 0;
        this._liveFlags = 0;
        this._condSince = null;
        this._movePrev = 0;
        this._movePending = 0;
        this._moveSince = 0;
        this._pulseUntil = 0;
        this._driveInt1();
    }

    setAcceleration(x, y, z) {
        this.accelG = [x, y, z];
        this.update(this._nowS());
    }

    setOrientation(name) {
        const g = ORIENTATIONS[name];
        if (!g) throw new Error(`unknown orientation ${name}`);
        this.orientation = name;
        this.setAcceleration(...g);
    }

    _nowS() {
        return (this._bus ? this._bus.now() : performance.now()) / 1000;
    }

    tick(nowMs) {
        this.update(nowMs / 1000);
    }

    // ── I2C (HardwareBus device interface) ──

    i2cTransfer(out, inLen) {
        const now = this._nowS();
        if (out.length) this._i2cWrite(out, now);
        const result = inLen ? this._i2cRead(inLen, now) : new Uint8Array(0);
        this._driveInt1();
        return result;
    }

    _i2cWrite(data, now) {
        this.update(now);
        this._pointer = data[0] & 0x7F;
        this._autoIncrement = (data[0] & 0x80) !== 0;
        for (let i = 1; i < data.length; i++) {
            this._writeRegister(this._pointer, data[i]);
            if (this._autoIncrement) this._pointer = (this._pointer + 1) & 0x7F;
        }
        this.update(now);
    }

    _i2cRead(length, now) {
        this.update(now);
        const sample = this._outputRegisters();   // one coherent sample per transaction
        const out = new Uint8Array(length);
        for (let i = 0; i < length; i++) {
            out[i] = this._readRegister(this._pointer, sample);
            if (this._autoIncrement) this._pointer = (this._pointer + 1) & 0x7F;
        }
        this.update(now);
        return out;
    }

    /** Electrical level of the INT1 pin. */
    /** A tap (or a double tap) on the board: what the click detector (CLICK_CFG, 0x38)
     *  reports if it's set to see it: CLICK_SRC's IA, SClick or DClick, the axis
     *  (Z: the board lying flat, tapped from above), and INT1 when I1_CLICK routes it. */
    tap({ double = false, axis = 'z' } = {}) {
        const cfg = this.regs[0x38];
        const i = { x: 0, y: 1, z: 2 }[axis] ?? 2;
        const enabled = double ? cfg & (0x02 << (2 * i)) : cfg & (0x01 << (2 * i));
        if (!enabled) return false;
        this._clickSrc = 0x40 | (double ? 0x20 : 0x10) | (0x01 << i);
        this._clickUntil = performance.now() + 50;
        this._driveInt1();
        return true;
    }

    get int1Level() {
        const routed = (this.regs[CTRL_REG3] & 0x40) !== 0;   // I1_IA1
        const click = (this.regs[CTRL_REG3] & 0x80) !== 0 && (this._clickSrc & 0x40) !== 0;   // I1_CLICK
        const active = (this._ia && routed) || click;
        return (this.regs[CTRL_REG6] & 0x02) ? !active : active;   // INT_POLARITY
    }

    _driveInt1() {
        if (this._bus && this.int1Pin !== null) this._bus.drivePin(this.int1Pin, this.int1Level ? 1 : 0);
    }

    // ── registers ──

    _writeRegister(reg, value) {
        if (reg >= 0x40 || READ_ONLY.has(reg)) return;
        if (reg === CTRL_REG5) value &= 0x7F;   // BOOT self-clears
        this.regs[reg] = value & 0xFF;
        if (reg === INT1_CFG || reg === INT1_THS || reg === CTRL_REG4 || reg === CTRL_REG5) {
            // Reconfigured: movement recognition starts from the current
            // position, so a newly enabled direction already held doesn't fire.
            const cfg = this.regs[INT1_CFG];
            this._movePrev = this._eventFlags((cfg & 0x40) !== 0) & (cfg & 0x3F);
            this._movePending = 0;
            this._condSince = null;
        }
    }

    _readRegister(reg, sample) {
        if (sample.has(reg)) return sample.get(reg);
        if (reg === STATUS_REG) return this._odrHz() ? 0x0F : 0x00;
        if (reg === INT1_SRC) {
            const latched = (this.regs[CTRL_REG5] & 0x08) !== 0;
            if (latched && this._ia) {
                const value = this._srcLatched;
                this._ia = false;          // reading INT1_SRC clears a latched interrupt
                this._srcLatched = 0;
                return value;
            }
            return (this._ia ? 0x40 : 0x00) | this._liveFlags;
        }
        if (reg === CLICK_SRC) {
            // The click detector's result: latched (CLICK_THS bit 7, LIR_Click)
            // until this read, else it lasts until the next sample.
            const v = this._clickSrc;
            if (this.regs[0x3A] & 0x80 || !this._clickUntil || performance.now() >= this._clickUntil) { this._clickSrc = 0; this._clickUntil = 0; this._driveInt1(); }
            return v;
        }
        if (reg === INT2_SRC) return 0x00;
        return reg < 0x40 ? this.regs[reg] : 0x00;
    }

    _fullScaleIndex() { return (this.regs[CTRL_REG4] >> 4) & 0x03; }

    _odrHz() { return ODR_HZ[this.regs[CTRL_REG1] >> 4] || 0; }

    _clampedAccel() {
        const limit = FULL_SCALE_G[this._fullScaleIndex()];
        return this.accelG.map((g) => Math.max(-limit, Math.min(limit, g)));
    }

    _outputRegisters() {
        const fs = this._fullScaleIndex();
        let bits;
        if (this.regs[CTRL_REG1] & 0x08) bits = 8;        // LPen: low power
        else if (this.regs[CTRL_REG4] & 0x08) bits = 12;  // HR: high resolution
        else bits = 10;
        const step = 1 << (16 - bits);
        const out = new Map();
        this._clampedAccel().forEach((g, axis) => {
            let counts = Math.round((g * COUNTS_PER_G[fs]) / step) * step;
            counts = Math.max(-32768, Math.min(32767 - (step - 1), counts));
            const raw = counts & 0xFFFF;
            out.set(OUT_X_L + 2 * axis, raw & 0xFF);
            out.set(OUT_X_L + 2 * axis + 1, raw >> 8);
        });
        return out;
    }

    // ── interrupts ──

    /** INT1_SRC flag bits for the current acceleration: XL=0 XH=1 YL=2 YH=3 ZL=4 ZH=5. */
    _eventFlags(sixD) {
        const threshold = (this.regs[INT1_THS] & 0x7F) * THS_LSB_G[this._fullScaleIndex()];
        const [x, y, z] = this._clampedAccel();
        const fourD = sixD && (this.regs[CTRL_REG5] & 0x04) !== 0;   // D4D_INT1 ignores Z
        const axes = fourD ? [x, y] : [x, y, z];
        let flags = 0;
        axes.forEach((value, i) => {
            if (sixD) {
                // A direction is recognized when its axis is past the threshold
                // and the other axes are inside it.
                const othersInside = axes.every((o, j) => j === i || Math.abs(o) <= threshold);
                if (othersInside && value > threshold) flags |= 1 << (2 * i + 1);
                else if (othersInside && value < -threshold) flags |= 1 << (2 * i);
            } else if (Math.abs(value) > threshold) {
                flags |= 1 << (2 * i + 1);
            } else {
                flags |= 1 << (2 * i);
            }
        });
        return flags;
    }

    /** Advance the interrupt generator to time `now` (seconds). */
    update(now) {
        const odr = this._odrHz();
        // Power-down: no samples, the interrupt state holds, and INT1 keeps
        // driving its level (a pin reset with a pull-up mustn't change it).
        if (!odr) { this._driveInt1(); return; }
        const cfg = this.regs[INT1_CFG];
        const mask = cfg & 0x3F;
        const aoi = (cfg & 0x80) !== 0;
        const sixD = (cfg & 0x40) !== 0;
        const latched = (this.regs[CTRL_REG5] & 0x08) !== 0;
        const duration = (this.regs[INT1_DURATION] & 0x7F) / odr;

        const flags = this._eventFlags(sixD);
        this._liveFlags = flags;
        const masked = flags & mask;

        if (sixD && !aoi) {
            // 6D movement: an event when the device moves into an enabled direction.
            if (masked !== this._movePrev) {
                this._movePrev = masked;
                this._movePending = masked;
                this._moveSince = now;
            }
            if (this._movePending && now - this._moveSince >= duration) {
                this._movePending = 0;
                if (!this._ia) this._srcLatched = 0x40 | flags;
                this._ia = true;
                this._pulseUntil = now + 1 / odr;
            }
            if (!latched && this._ia && now >= this._pulseUntil) this._ia = false;
            this._driveInt1();
            return;
        }

        let active;
        if (!mask) active = false;
        else if (aoi && !sixD) active = masked === mask;   // AND of the enabled events
        else active = masked !== 0;                         // OR, or 6D position
        if (active) {
            if (this._condSince === null) this._condSince = now;
            active = now - this._condSince >= duration;
        } else {
            this._condSince = null;
        }

        if (latched) {
            if (active && !this._ia) {
                this._ia = true;
                this._srcLatched = 0x40 | flags;
            }
        } else {
            this._ia = active;
        }
        this._driveInt1();
    }
}
