// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/sd_spi.mjs — the board's SD card slot answering in SD's SPI mode, for drivers that speak it
// over busio.SPI (adafruit_sdcard, the pure-Python one older guides use, and the Fruit Jam library's with
// settings.toml's CIRCUITPY_SDCARD_USB = false).  The card is the same one sdcardio's stand-in, sdioio and the
// automount reach (port/sim_card.c): the host's /.sdcard folder (or /.sdcard.img) as a FAT image, its blocks
// read and written in the instance's memory (wasm_card_spi_blocks, wasm_card_spi_block), so what's written goes
// back to the folder when the program ends, as through the other ways in.
//
// An SDHC card (block addresses, CSD version 2) as the SD Physical Layer Simplified Specification's SPI mode has
// it: CMD0 (idle), CMD8 (its R7 echoing the check pattern), CMD55 + ACMD41 (ready), CMD58 (the OCR, its CCS bit
// set), CMD9 (the CSD with C_SIZE), CMD16, CMD13, CMD17/18 (a data token, 512 bytes, a CRC; CMD12 ends a multiple
// read) and CMD24/25 (a start token, 512 bytes and a CRC from the controller; a data response and busy back; the
// stop token ends a multiple write).  Each byte clocked in clocks one out (the response a byte behind, as on the
// wire); idle, the card sends 0xFF.  With no card (none at the host, or the slot's switch saying none) it never
// answers, and drivers say "no SD card".

const R1_IDLE = 0x01, R1_ILLEGAL = 0x04;
const TOKEN_DATA = 0xFE, TOKEN_MULTI = 0xFC, TOKEN_STOP = 0xFD;

export class SdSpiCard {
    /** @param {{ cs: number, clock?: number }} o  the slot's chip select, and its bus's clock pin */
    constructor({ cs, clock } = {}) {
        this.csPin = cs;
        if (clock !== undefined) this.clockPin = clock;
        this.reset();
    }

    reset() {
        this._out = [];             // bytes to clock out next
        this._cmd = null;           // a command's bytes as they come
        this._idle = true;
        this._app = false;          // the last command was CMD55
        this._blocks = 0;           // the card's blocks, once CMD0 found one
        this._readNext = -1;        // a multiple read's next block
        this._write = null;         // { block, multi, data: number[] | null, crcLeft }
    }

    spiTransfer(out, len, fill, bus) {
        const ret = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            if (!this._out.length && this._readNext >= 0) this._queueBlock(bus, this._readNext++);
            ret[i] = this._out.length ? this._out.shift() : 0xFF;
            this._take(out ? out[i] : (fill & 0xFF), bus);
        }
        return ret;
    }

    _take(b, bus) {
        const w = this._write;
        if (w && w.data) {                          // a block coming from the controller
            if (w.data.length < 512) { w.data.push(b); return; }
            if (--w.crcLeft > 0) return;
            const ok = this._writeBlock(bus, w.block++, w.data);
            w.data = null;
            this._out.push(ok ? 0x05 : 0x0D, 0x00, 0x00, 0xFF);   // accepted (or a write error), then busy
            if (!w.multi) this._write = null;
            return;
        }
        if (this._cmd) {
            this._cmd.push(b);
            if (this._cmd.length === 6) { const c = this._cmd; this._cmd = null; this._command(c, bus); }
            return;
        }
        if ((b & 0xC0) === 0x40) { this._cmd = [b]; return; }
        if (w && w.multi && b === TOKEN_STOP) { this._write = null; this._out = [0xFF, 0x00, 0x00, 0xFF]; return; }
        if (w && (b === TOKEN_DATA || (w.multi && b === TOKEN_MULTI))) { w.data = []; w.crcLeft = 2; }
    }

    _command(c, bus) {
        const cmd = c[0] & 0x3F, arg = ((c[1] << 24) | (c[2] << 16) | (c[3] << 8) | c[4]) >>> 0;
        const app = this._app;
        this._app = false;
        if (cmd === 0) {
            this.reset();
            this._blocks = bus._exports?.wasm_card_spi_blocks?.() >>> 0;
        }
        if (!this._blocks) return;                  // no card: nothing answers
        this._readNext = -1;
        const r1 = this._idle ? R1_IDLE : 0;
        const reply = (...bytes) => { this._out = [0xFF, ...bytes]; };
        switch (cmd) {
        case 0: reply(R1_IDLE); break;
        case 8: reply(r1, 0x00, 0x00, (arg >> 8) & 0x0F, arg & 0xFF); break;
        case 55: this._app = true; reply(r1); break;
        case 41:
            if (!app) { reply(r1 | R1_ILLEGAL); break; }
            this._idle = false;
            reply(0x00);
            break;
        case 58: reply(r1, this._idle ? 0x00 : 0xC0, 0xFF, 0x80, 0x00); break;
        case 9: reply(r1, 0xFF, TOKEN_DATA, ...this._csd(), 0x00, 0x00); break;
        case 16: reply(arg === 512 ? r1 : r1 | 0x40); break;   // only 512-byte blocks (a parameter error otherwise)
        case 13: reply(r1, 0x00); break;
        case 12: reply(0xFF, 0x00); break;          // a stuff byte, then R1
        case 17:
            if (arg >= this._blocks) { reply(r1 | 0x40); break; }
            reply(r1);
            this._queueBlock(bus, arg);
            break;
        case 18:
            if (arg >= this._blocks) { reply(r1 | 0x40); break; }
            reply(r1);
            this._readNext = arg;
            break;
        case 24: case 25:
            if (arg >= this._blocks) { reply(r1 | 0x40); break; }
            this._write = { block: arg, multi: cmd === 25, data: null, crcLeft: 0 };
            reply(r1);
            break;
        default: reply(r1 | R1_ILLEGAL);
        }
    }

    // The CSD, version 2: C_SIZE = blocks / 1024 - 1 (whole 512 KB units), 512-byte blocks, 25 MHz.
    _csd() {
        const cSize = Math.max(1, Math.floor(this._blocks / 1024)) - 1;
        return [0x40, 0x0E, 0x00, 0x32, 0x5B, 0x59, 0x00, (cSize >> 16) & 0x3F, (cSize >> 8) & 0xFF, cSize & 0xFF,
            0x7F, 0x80, 0x0A, 0x40, 0x00, 0x01];
    }

    _blockBytes(bus, block, writing) {
        const ptr = bus._exports?.wasm_card_spi_block?.(block, writing ? 1 : 0) >>> 0;
        return ptr ? bus._bytes(ptr, 512) : null;
    }

    _queueBlock(bus, block) {
        const data = this._blockBytes(bus, block, false);
        if (!data) { this._readNext = -1; this._out.push(0x09); return; }   // a data error token: out of range
        this._out.push(0xFF, TOKEN_DATA, ...data, 0x00, 0x00);
    }

    _writeBlock(bus, block, data) {
        const dst = this._blockBytes(bus, block, true);
        if (!dst) return false;
        dst.set(data);
        return true;
    }
}
