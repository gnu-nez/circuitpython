// Test devices for t18_hw_bus.py.

// I2C at 0x42: a register file with LIS3DH-style addressing (bit 7 of the
// sub-address enables auto-increment).
class Regs {
    constructor() { this.regs = new Uint8Array(128); this.ptr = 0; this.inc = false; }
    i2cTransfer(out, inLen) {
        if (out.length) {
            this.ptr = out[0] & 0x7f;
            this.inc = (out[0] & 0x80) !== 0;
            for (let i = 1; i < out.length; i++) this.regs[(this.ptr + i - 1) & 0x7f] = out[i];
        }
        const data = new Uint8Array(inLen);
        for (let i = 0; i < inLen; i++) data[i] = this.regs[(this.ptr + (this.inc ? i : 0)) & 0x7f];
        return data;
    }
}

// SPI selected by D5 (GPIO5): answers each byte + 1.
const spiDev = { csPin: 5, spiTransfer: (out, len) => Uint8Array.from(out || new Uint8Array(len), (b) => (b + 1) & 0xff) };

// Wire from D6 (GPIO6, MCU output) to D7 (GPIO7, MCU input).
const wire = { onPinChanged(pin, value, bus) { if (pin === 6) bus.drivePin(7, value); } };

export function setup(bus) {
    bus.addI2C(0x42, new Regs());
    bus.addSPI(spiDev);
    bus.addPinDevice(wire);
}
