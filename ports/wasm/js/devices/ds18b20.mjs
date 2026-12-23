// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/ds18b20.mjs — a DS18B20 temperature sensor on a OneWire line (js/bus.mjs addOneWire), at
// the level of the bus's slots, so adafruit_onewire (its ROM search, its CRC checks) and
// adafruit_ds18x20 run unchanged:
//
//   * reset: present (it answers every reset), then a ROM command, least significant bit first:
//     0xF0 search (each ROM bit, then its complement, then the master's choice: a different one
//     drops this device out until the next reset), 0x33 read ROM, 0x55 match ROM, 0xCC skip ROM.
//   * then a function command: 0x44 convert (done at once: a read slot answers 1), 0xBE read the
//     scratchpad (9 bytes, the last a Dallas CRC-8), 0x4E write it (TH, TL, configuration: the
//     resolution, 9 to 12 bits), 0x48 copy and 0xB8 recall (kept as they are), 0xB4 read the power
//     supply (1: powered, not parasitic).
//   * Its ROM: family 0x28, a serial from the seed, the CRC.  Before its first conversion it reads
//     85 °C, as the real one does (its power-on value).

export function crc8(bytes) {                     // Dallas/Maxim CRC-8 (x^8 + x^5 + x^4 + 1, reflected)
    let crc = 0;
    for (let b of bytes) {
        for (let i = 0; i < 8; i++) { const mix = (crc ^ b) & 1; crc >>= 1; if (mix) crc ^= 0x8C; b >>= 1; }
    }
    return crc;
}

export class DS18B20 {
    constructor({ celsius = 22.5, serial = 1 } = {}) {
        this.celsius = celsius;
        const s = [serial & 0xFF, (serial >> 8) & 0xFF, 0x5B, 0xA9, 0x04, 0x00];
        this.rom = [0x28, ...s];
        this.rom.push(crc8(this.rom));
        this.th = 0x4B; this.tl = 0x46; this.config = 0x7F;
        this.raw = 0x0550;                               // 85 °C until the first conversion
        this.conversions = 0;
        this.state = 'off';                              // until the first reset
    }

    // The bus's three calls.
    reset() { this.state = 'rom-cmd'; this.bits = []; return true; }

    writeBit(b) {
        switch (this.state) {
        case 'rom-cmd': this._collect(b, 8, (cmd) => this._romCommand(cmd)); break;
        case 'match': this._collect(b, 64, (_, bits) => { this.state = bits.every((x, i) => x === this._romBit(i)) ? 'fn-cmd' : 'out'; this.bits = []; }); break;
        case 'search': if (this.step === 2) { if (b !== this._romBit(this.index)) this.state = 'out'; else if (++this.index === 64) { this.state = 'fn-cmd'; this.bits = []; } this.step = 0; } break;
        case 'fn-cmd': this._collect(b, 8, (cmd) => this._function(cmd)); break;
        case 'recv': this._collect(b, this.recvBits, (_, bits) => this._received(bits)); break;
        default: break;                                  // sending, dropped out, or before a reset
        }
    }

    readBit() {
        if (this.state === 'search') {
            const bit = this._romBit(this.index);
            if (this.step === 0) { this.step = 1; return bit; }
            if (this.step === 1) { this.step = 2; return bit ^ 1; }
            return 1;
        }
        if (this.state === 'send') {
            const bit = this.out[this.outPos++];
            if (this.outPos >= this.out.length) this.state = this.afterSend;
            return bit;
        }
        return 1;                                        // released: the pull-up (a finished conversion reads 1)
    }

    // ── inside ──

    _romBit(i) { return (this.rom[i >> 3] >> (i & 7)) & 1; }

    _collect(b, n, done) {
        this.bits.push(b);
        if (this.bits.length < n) return;
        const bits = this.bits; this.bits = [];
        let v = 0;
        for (let i = 0; i < Math.min(n, 8); i++) v |= bits[i] << i;
        done(v, bits);
    }

    _send(bytes, after = 'idle') {
        this.out = [];
        for (const byte of bytes) for (let i = 0; i < 8; i++) this.out.push((byte >> i) & 1);
        this.outPos = 0; this.afterSend = after; this.state = 'send';
    }

    _romCommand(cmd) {
        if (cmd === 0xF0) { this.state = 'search'; this.index = 0; this.step = 0; }
        else if (cmd === 0x33) this._send(this.rom, 'fn-cmd');
        else if (cmd === 0x55) { this.state = 'match'; this.bits = []; }
        else if (cmd === 0xCC) { this.state = 'fn-cmd'; this.bits = []; }
        else this.state = 'out';                         // (alarm search 0xEC: no alarm here)
    }

    _scratchpad() {
        const p = [this.raw & 0xFF, (this.raw >> 8) & 0xFF, this.th, this.tl, this.config, 0xFF, 0x0C, 0x10];
        return [...p, crc8(p)];
    }

    _function(cmd) {
        if (cmd === 0x44) {                              // convert, at the configured resolution
            const drop = 3 - ((this.config >> 5) & 3);   // 9 bits drop 3 of the 4 fraction bits
            this.raw = (Math.round(this.celsius * 16) & ~((1 << drop) - 1)) & 0xFFFF;
            this.conversions++;
            this.state = 'idle';
        } else if (cmd === 0xBE) this._send(this._scratchpad());
        else if (cmd === 0x4E) { this.state = 'recv'; this.recvBits = 24; this.bits = []; }
        else if (cmd === 0xB4) this._send([0x01]);       // (one bit is read; the rest are 1s anyway)
        else this.state = 'idle';                        // 0x48 copy, 0xB8 recall: kept as they are
    }

    _received(bits) {
        const byte = (k) => bits.slice(k * 8, k * 8 + 8).reduce((v, b, i) => v | (b << i), 0);
        this.th = byte(0); this.tl = byte(1); this.config = (byte(2) & 0x60) | 0x1F;
        this.state = 'idle';
    }
}
