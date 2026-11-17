// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/mcp2515.mjs — an MCP2515 CAN controller on SPI (the PiCowbell CAN Bus's, the CAN Bus
// FeatherWing's), for adafruit_mcp2515.  Each chip-select is one command:
//
//   0xC0 reset; 0x03 read (address, then bytes); 0x02 write (address, then bytes); 0x05 bit modify
//   (address, mask, data); 0x40/0x42/0x44 load a transmit buffer from its ID (0x41/0x43/0x45 from its
//   data); 0x81-0x87 request to send; 0xA0 read status; 0xB0 receive status; 0x90/0x92 and 0x94/0x96
//   read a receive buffer from its ID or its data (its full flag cleared when the chip-select rises).
//
// The mode asked for in CANCTRL (0x0F) is the mode at once, and CANSTAT (0x0E) says so (the library
// waits for that).  Loopback (0x40): a message sent comes back to the receive buffers, as the chip does
// it alone: buffer 0 if free and its filters take it, else buffer 1 (rollover, or its own filters), its
// flag set in CANINTF; the transmit buffer's request cleared and its flag set.  Normal mode with no
// other node on the bus: nothing acknowledges a message, so it stays pending (TXREQ), as on a lone chip.

const CANSTAT = 0x0E, CANCTRL = 0x0F, CANINTF = 0x2C, TXREQ = 0x08;

export class MCP2515 {
    constructor({ cs, clock } = {}) {
        this.csPin = cs; if (clock !== undefined) this.clockPin = clock;
        this.reset();
        this.sent = []; this.updates = 0;
    }
    reset() {
        this.regs = new Uint8Array(128);
        this.mode = 0x80;                                   // configuration, after a reset
        this.regs[CANCTRL] = 0x87; this.regs[CANSTAT] = 0x80;
        this.cmd = null;
    }
    // The bus: the chip-select's edges frame a command.
    onPinChanged(pin, value) {
        if (pin !== this.csPin) return;
        if (value === 0) { this.cmd = null; this.addr = null; this.mask = null; }
        else if (this.cmd === 0x90 || this.cmd === 0x92) this.regs[CANINTF] &= ~0x01;
        else if (this.cmd === 0x94 || this.cmd === 0x96) this.regs[CANINTF] &= ~0x02;
    }
    spiTransfer(out, len, fill = 0) {
        const r = new Uint8Array(len);
        for (let k = 0; k < len; k++) r[k] = this._byte(out ? out[k] : fill);
        return r;
    }

    _byte(b) {
        if (this.cmd === null) {
            this.cmd = b;
            if (b === 0xC0) this.reset();
            else if (b >= 0x40 && b <= 0x45) this.ptr = [0x31, 0x36, 0x41, 0x46, 0x51, 0x56][b - 0x40];
            else if (b >= 0x80 && b <= 0x87) { for (let n = 0; n < 3; n++) if (b & (1 << n)) this._request(n); }
            else if (b === 0x90 || b === 0x92 || b === 0x94 || b === 0x96) this.ptr = { 0x90: 0x61, 0x92: 0x66, 0x94: 0x71, 0x96: 0x76 }[b];
            return 0;
        }
        const c = this.cmd;
        if (c === 0x03) { if (this.addr === null) { this.addr = b & 0x7F; return 0; } return this._read(this.addr++ & 0x7F); }
        if (c === 0x02) { if (this.addr === null) { this.addr = b & 0x7F; return 0; } this._write(this.addr++ & 0x7F, b); return 0; }
        if (c === 0x05) {
            if (this.addr === null) { this.addr = b & 0x7F; return 0; }
            if (this.mask === null) { this.mask = b; return 0; }
            this._write(this.addr, (this.regs[this.addr] & ~this.mask) | (b & this.mask)); this.mask = 0; return 0;
        }
        if (c >= 0x40 && c <= 0x45) { this.regs[this.ptr++ & 0x7F] = b; return 0; }
        if (c === 0xA0) return this._status();
        if (c === 0xB0) { const f = this.regs[CANINTF] & 3; return (f << 6) | 0; }
        if (c === 0x90 || c === 0x92 || c === 0x94 || c === 0x96) return this.regs[this.ptr++ & 0x7F];
        return 0;
    }
    _read(a) { return a === CANSTAT ? (this.regs[CANSTAT] & 0x1F) | this.mode : this.regs[a]; }
    _write(a, v) {
        this.regs[a] = v; this.updates++;
        if (a === CANCTRL) { this.mode = v & 0xE0; this.regs[CANSTAT] = (this.regs[CANSTAT] & 0x1F) | this.mode; }
        for (let n = 0; n < 3; n++) if (a === 0x30 + 0x10 * n && (v & TXREQ)) this._request(n);
    }
    _status() {
        const f = this.regs[CANINTF], t = (n) => (this.regs[0x30 + 0x10 * n] & TXREQ ? 1 : 0);
        return (f & 1) | ((f >> 1 & 1) << 1) | (t(0) << 2) | ((f >> 2 & 1) << 3) | (t(1) << 4) | ((f >> 3 & 1) << 5) | (t(2) << 6) | ((f >> 4 & 1) << 7);
    }
    // A message's identifier from its four registers (standard 11 bits, or extended 29).
    static _id(r, at) {
        const sidh = r[at], sidl = r[at + 1], ext = Boolean(sidl & 0x08);
        const sid = (sidh << 3) | (sidl >> 5);
        return ext ? { ext, id: (sid << 18) | ((sidl & 3) << 16) | (r[at + 2] << 8) | r[at + 3] } : { ext, id: sid };
    }
    _accepts(buf, msg) {
        const ctrl = this.regs[0x60 + 0x10 * buf];
        if ((ctrl & 0x60) === 0x60) return true;            // masks and filters off: any message
        const mask = MCP2515._id(this.regs, buf ? 0x24 : 0x20);
        const filters = buf ? [0x08, 0x10, 0x14, 0x18] : [0x00, 0x04];
        // A mask of 0 compares nothing: the buffer takes every message, standard or extended (as the chip
        // does: the PiCowbell CAN guide's extended message, with no filters set, is received on a board).
        if (!mask.id) return true;
        return filters.some((fa) => {
            const f = MCP2515._id(this.regs, fa);
            return f.ext === msg.ext && ((f.id ^ msg.id) & mask.id) === 0;
        });
    }
    _request(n) {
        const base = 0x30 + 0x10 * n;
        this.regs[base] |= TXREQ;
        if (this.mode !== 0x40) return;                     // (normal: no other node acknowledges it)
        const frame = this.regs.slice(base + 1, base + 14);
        const msg = MCP2515._id(this.regs, base + 1);
        const rx0Free = !(this.regs[CANINTF] & 1), rx1Free = !(this.regs[CANINTF] & 2);
        let to = null;
        if (rx0Free && this._accepts(0, msg)) to = 0;
        else if (rx1Free && (this._accepts(1, msg) || (!rx0Free && (this.regs[0x60] & 0x04) && this._accepts(0, msg)))) to = 1;
        if (to !== null) { this.regs.set(frame, 0x61 + 0x10 * to); this.regs[CANINTF] |= 1 << to; }
        this.regs[base] &= ~TXREQ;
        this.regs[CANINTF] |= 0x04 << n;
        this.sent.push({ ...msg, dlc: frame[4] & 0x0F, data: [...frame.slice(5, 5 + (frame[4] & 0x0F))] });
    }
}
