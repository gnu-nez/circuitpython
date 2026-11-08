// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/rfm69.mjs — the RFM69's SX1231 FSK radio, at the level
// adafruit_rfm69 drives it over SPI: registers (as the SX1276's: an address
// byte, bit 7 to write, counting up except at the FIFO), the FIFO (a variable
// length packet: a length byte, then the payload), the modes (sleep,
// standby, FS, TX, RX), ModeReady always set, IRQ flags 2 (PacketSent,
// PayloadReady, CRC ok), DIO0 by RegDioMapping1, RSSI, AES (a packet only
// arrives with the same key, or with neither using one), version 0x24.
//
// It shares the LoRa air (js/devices/sx1276.mjs) but only hears other FSK
// radios with the same frequency (within 25 kHz), bitrate and sync word.

import { sharedLoRaAir } from './sx1276.mjs';

const REG = { FIFO: 0x00, OP_MODE: 0x01, BITRATE_MSB: 0x03, BITRATE_LSB: 0x04, FRF_MSB: 0x07, FRF_MID: 0x08, FRF_LSB: 0x09,
    VERSION: 0x10, RSSI_VALUE: 0x24, DIO_MAPPING1: 0x25, IRQ_FLAGS1: 0x27, IRQ_FLAGS2: 0x28, PREAMBLE_MSB: 0x2C, PREAMBLE_LSB: 0x2D,
    SYNC_CONFIG: 0x2E, SYNC_VALUE1: 0x2F, PACKET_CONFIG1: 0x37, PACKET_CONFIG2: 0x3D, AES_KEY1: 0x3E };
const MODE = { SLEEP: 0, STANDBY: 1, FS: 2, TX: 3, RX: 4 };
const IRQ2 = { PACKET_SENT: 0x08, PAYLOAD_READY: 0x04, CRC_OK: 0x02 };
let count = 0;

export class RFM69 {
    constructor({ cs, reset = null, dio0 = null, clock = null, air = sharedLoRaAir, name = null } = {}) {
        this.csPin = cs;
        this.clockPin = clock ?? undefined;
        this.resetPin = reset;
        this.dio0Pin = dio0;
        this.name = name || `RFM69 #${++count}`;
        this.sent = 0;
        this.received = 0;
        this.history = [];
        this.powerOn();
        air?.add(this);
    }

    powerOn() {
        this.regs = new Uint8Array(0x80);
        const r = this.regs;
        r[REG.OP_MODE] = 0x04;                          // standby
        r[REG.BITRATE_MSB] = 0x1A; r[REG.BITRATE_LSB] = 0x0B;   // 4.8 kbps
        r[REG.FRF_MSB] = 0xE4; r[REG.FRF_MID] = 0xC0; r[REG.FRF_LSB] = 0x00;    // 915 MHz
        r[REG.VERSION] = 0x24;
        r[REG.IRQ_FLAGS1] = 0x80;                       // ModeReady
        r[REG.PREAMBLE_LSB] = 0x03;
        r[REG.SYNC_CONFIG] = 0x98;
        r[REG.SYNC_VALUE1] = 0x01;
        r[REG.PACKET_CONFIG1] = 0x10;
        this.fifo = [];
        this.txEnd = null;
        this.addr = null;
        this._dio0();
    }

    attach(bus) { this._bus = bus; this._dio0(); }

    get mode() { return (this.regs[REG.OP_MODE] >> 2) & 7; }
    get frequency() { return ((this.regs[REG.FRF_MSB] << 16) | (this.regs[REG.FRF_MID] << 8) | this.regs[REG.FRF_LSB]) * 61.03515625; }
    get bitrate() { return 32e6 / (((this.regs[REG.BITRATE_MSB] << 8) | this.regs[REG.BITRATE_LSB]) || 1); }

    settings() {
        const syncOn = Boolean(this.regs[REG.SYNC_CONFIG] & 0x80), syncSize = ((this.regs[REG.SYNC_CONFIG] >> 3) & 7) + 1;
        const aes = Boolean(this.regs[REG.PACKET_CONFIG2] & 1);
        return { fsk: true, frequency: Math.round(this.frequency), bitrate: Math.round(this.bitrate),
            sync: syncOn ? [...this.regs.slice(REG.SYNC_VALUE1, REG.SYNC_VALUE1 + syncSize)].join(',') : '',
            key: aes ? [...this.regs.slice(REG.AES_KEY1, REG.AES_KEY1 + 16)].join(',') : '',
            preamble: (this.regs[REG.PREAMBLE_MSB] << 8) | this.regs[REG.PREAMBLE_LSB], syncSize: syncOn ? syncSize : 0 };
    }

    _log(t) { this.history.push(t); if (this.history.length > 50) this.history.shift(); }

    _dio0() {
        if (!this._bus || this.dio0Pin === null) return;
        const map = this.regs[REG.DIO_MAPPING1] >> 6, f = this.regs[REG.IRQ_FLAGS2];
        const on = (this.mode === MODE.TX && map === 0 && (f & IRQ2.PACKET_SENT)) || (this.mode === MODE.RX && map === 1 && (f & IRQ2.PAYLOAD_READY));
        this._bus.drivePin(this.dio0Pin, on ? 1 : 0);
    }

    onPinChanged(pin, value) {
        if (pin === this.resetPin && value === 1) { this.powerOn(); return; }     // the RFM69's reset is active high
        if (pin === this.csPin && value === 0) this.addr = null;
    }

    spiTransfer(out, len, fill = 0) {
        const n = out ? out.length : len;
        const back = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
            const b = out ? out[i] : fill;
            if (this.addr === null) { this.addr = b & 0x7F; this.writing = Boolean(b & 0x80); continue; }
            if (this.writing) this._write(this.addr, b);
            else back[i] = this._read(this.addr);
            if (this.addr !== REG.FIFO) this.addr = (this.addr + 1) & 0x7F;
        }
        return back;
    }

    _read(a) {
        if (a === REG.FIFO) {
            const v = this.fifo.length ? this.fifo.shift() : 0;
            if (!this.fifo.length) { this.regs[REG.IRQ_FLAGS2] &= ~(IRQ2.PAYLOAD_READY | IRQ2.CRC_OK); this._dio0(); }
            return v;
        }
        if (a === REG.IRQ_FLAGS1) return this.regs[a] | 0x80;      // ModeReady
        return this.regs[a];
    }

    _write(a, v) {
        if (a === REG.FIFO) { if (this.fifo.length < 66) this.fifo.push(v); return; }
        if (a === REG.VERSION || a === REG.IRQ_FLAGS2 || a === REG.RSSI_VALUE) return;
        const before = this.mode;
        this.regs[a] = v;
        if (a === REG.OP_MODE && this.mode !== before) this._modeChanged(before);
        if (a === REG.DIO_MAPPING1) this._dio0();
    }

    _now() { return this._bus?.now?.() ?? performance.now(); }

    _modeChanged(before) {
        if (before === MODE.TX) this.regs[REG.IRQ_FLAGS2] &= ~IRQ2.PACKET_SENT;
        if (this.mode === MODE.TX && this.fifo.length) {
            const len = this.fifo[0];
            const data = this.fifo.slice(1, 1 + len);
            this.fifo = [];
            const s = this.settings();
            const bits = (s.preamble + s.syncSize + 1 + data.length + 2) * 8;
            this.txPacket = { data, settings: s, from: this.name };
            this.txEnd = this._now() + bits / s.bitrate * 1000;
        } else if (this.mode !== MODE.TX) this.txEnd = null;
        this._dio0();
    }

    tick() {
        if (this.txEnd !== null && this._now() >= this.txEnd) {
            this.txEnd = null;
            this.regs[REG.IRQ_FLAGS2] |= IRQ2.PACKET_SENT;
            this.sent++;
            this._log(`sent ${this.txPacket.data.length} bytes (${(this.txPacket.settings.frequency / 1e6).toFixed(1)} MHz, ${this.txPacket.settings.bitrate} bps)`);
            this.air?.transmit(this, this.txPacket);
            this._dio0();
        }
    }

    hear(packet, air) {
        const a = this.settings(), b = packet.settings;
        if (!b.fsk || this.mode !== MODE.RX) return;
        if (Math.abs(a.frequency - b.frequency) > 25e3 || Math.abs(a.bitrate - b.bitrate) > a.bitrate * 0.05 || a.sync !== b.sync || a.key !== b.key) return;
        if (air.loss && Math.random() < air.loss) { this._log(`lost a packet from ${packet.from}`); return; }
        this.fifo = [packet.data.length, ...packet.data];
        this.regs[REG.RSSI_VALUE] = Math.max(0, Math.min(255, Math.round(-air.rssi * 2)));
        this.regs[REG.IRQ_FLAGS2] |= IRQ2.PAYLOAD_READY | IRQ2.CRC_OK;
        this.received++;
        this._log(`received ${packet.data.length} bytes from ${packet.from} (RSSI ${air.rssi} dBm)`);
        this._dio0();
    }

    status() {
        const names = ['sleep', 'standby', 'fs', 'transmitting', 'listening'];
        const s = this.settings();
        return { name: this.name, mode: names[this.mode] || `mode ${this.mode}`, frequencyMHz: +(s.frequency / 1e6).toFixed(3),
            bitrate: s.bitrate, encrypted: Boolean(s.key), sent: this.sent, received: this.received, history: this.history.slice(-10) };
    }
}
