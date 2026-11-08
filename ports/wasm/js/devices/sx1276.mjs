// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/sx1276.mjs — the RFM95's SX1276 LoRa radio, at the level
// adafruit_rfm9x (and adafruit_rfm) drives it over SPI: the registers (an
// address byte, bit 7 set to write, then data, the address counting up except
// at the FIFO), the 256-byte FIFO and its pointers, the operating modes, the
// IRQ flags (written 1s clear them) and DIO0 (RxDone or TxDone, by
// RegDioMapping1), RSSI and SNR of the last packet.  Version 0x12.
//
// Packets go through a LoRaAir: when a transmission's time on air is over,
// every radio on the air listening (RX continuous or single) with the same
// frequency (within 25 kHz), spreading factor, bandwidth and sync word gets
// it in its FIFO.  The air sets the signal strength (RSSI, SNR) and how often
// packets are lost.  linkLoRaAir() joins the page's tabs (BroadcastChannel).

const REG = { FIFO: 0x00, OP_MODE: 0x01, FRF_MSB: 0x06, FRF_MID: 0x07, FRF_LSB: 0x08, FIFO_ADDR_PTR: 0x0D, FIFO_TX_BASE: 0x0E,
    FIFO_RX_BASE: 0x0F, FIFO_RX_CURRENT: 0x10, IRQ_FLAGS: 0x12, RX_NB_BYTES: 0x13, PKT_SNR: 0x19, PKT_RSSI: 0x1A, RSSI: 0x1B,
    MODEM_CONFIG1: 0x1D, MODEM_CONFIG2: 0x1E, PREAMBLE_MSB: 0x20, PREAMBLE_LSB: 0x21, PAYLOAD_LENGTH: 0x22, MODEM_CONFIG3: 0x26,
    SYNC_WORD: 0x39, DIO_MAPPING1: 0x40, VERSION: 0x42 };
const MODE = { SLEEP: 0, STANDBY: 1, FSTX: 2, TX: 3, FSRX: 4, RX_CONTINUOUS: 5, RX_SINGLE: 6, CAD: 7 };
const IRQ = { RX_TIMEOUT: 0x80, RX_DONE: 0x40, CRC_ERROR: 0x20, VALID_HEADER: 0x10, TX_DONE: 0x08 };
const BANDWIDTHS = [7.8e3, 10.4e3, 15.6e3, 20.8e3, 31.25e3, 41.7e3, 62.5e3, 125e3, 250e3, 500e3];

export class LoRaAir {
    constructor({ rssi = -60, snr = 9, loss = 0 } = {}) {
        Object.assign(this, { rssi, snr, loss });
        this.radios = new Set();
        this.links = [];
        this.log = [];
    }
    add(radio) { this.radios.add(radio); radio.air = this; return radio; }
    /** A transmission is over: give it to every other radio that can hear it, here and in linked tabs. */
    transmit(from, packet) {
        this.log.push({ at: Date.now(), from: from.name, bytes: packet.data.length, settings: packet.settings });
        if (this.log.length > 100) this.log.shift();
        for (const r of this.radios) if (r !== from) r.hear(packet, this);
        for (const l of this.links) l.post({ kind: 'packet', packet });
    }
}

/** Join this page's tabs into one LoRa air (BroadcastChannel). */
export function linkLoRaAir(air, { channel = 'cpwasm-lora' } = {}) {
    const bc = new BroadcastChannel(channel);
    const link = { post: (m) => bc.postMessage(m) };
    air.links.push(link);
    bc.onmessage = (e) => { if (e.data?.kind === 'packet') for (const r of air.radios) r.hear(e.data.packet, air); };
    return () => { bc.close(); air.links.splice(air.links.indexOf(link), 1); };
}

/** The process's air: radios made without one share it (tests, MCP). */
export const sharedLoRaAir = new LoRaAir();

let radioCount = 0;

export class SX1276 {
    constructor({ cs, reset = null, dio0 = null, clock = null, air = sharedLoRaAir, name = null } = {}) {
        this.csPin = cs;
        this.clockPin = clock ?? undefined;
        this.resetPin = reset;
        this.dio0Pin = dio0;
        this.name = name || `RFM95 #${++radioCount}`;
        this.sent = 0;
        this.received = 0;
        this.history = [];
        this.powerOn();
        air?.add(this);
    }

    powerOn() {
        this.regs = new Uint8Array(0x80);
        this.fifo = new Uint8Array(256);
        const r = this.regs;
        r[REG.OP_MODE] = 0x09;                      // FSK, low-frequency registers, standby
        r[REG.FRF_MSB] = 0x6C; r[REG.FRF_MID] = 0x80; r[REG.FRF_LSB] = 0x00;    // 434 MHz
        r[REG.FIFO_TX_BASE] = 0x80;
        r[REG.MODEM_CONFIG1] = 0x72;                // 125 kHz, 4/5, explicit header
        r[REG.MODEM_CONFIG2] = 0x70;                // SF7
        r[REG.PREAMBLE_LSB] = 0x08;
        r[REG.PAYLOAD_LENGTH] = 0x01;
        r[REG.SYNC_WORD] = 0x12;
        r[REG.VERSION] = 0x12;
        this.txEnd = null;
        this.addr = null;
        this._dio0();
    }

    attach(bus) { this._bus = bus; this._dio0(); }

    get mode() { return this.regs[REG.OP_MODE] & 0x07; }
    get loRa() { return Boolean(this.regs[REG.OP_MODE] & 0x80); }
    get frequency() { return ((this.regs[REG.FRF_MSB] << 16) | (this.regs[REG.FRF_MID] << 8) | this.regs[REG.FRF_LSB]) * 32e6 / 524288; }

    /** What two radios must share to hear each other, and what sets the time on air. */
    settings() {
        const c1 = this.regs[REG.MODEM_CONFIG1], c2 = this.regs[REG.MODEM_CONFIG2];
        return {
            frequency: Math.round(this.frequency), bandwidth: BANDWIDTHS[c1 >> 4] || 125e3, codingRate: 4 + ((c1 >> 1) & 7),
            implicitHeader: Boolean(c1 & 1), spreadingFactor: c2 >> 4, crc: Boolean(c2 & 4),
            preamble: (this.regs[REG.PREAMBLE_MSB] << 8) | this.regs[REG.PREAMBLE_LSB],
            lowDataRate: Boolean(this.regs[REG.MODEM_CONFIG3] & 8), syncWord: this.regs[REG.SYNC_WORD],
        };
    }

    /** LoRa time on air, in ms (Semtech's formula). */
    static airtimeMs(s, payloadBytes) {
        const tsym = (2 ** s.spreadingFactor) / s.bandwidth * 1000;
        const de = s.lowDataRate ? 1 : 0, ih = s.implicitHeader ? 1 : 0;
        const n = 8 + Math.max(Math.ceil((8 * payloadBytes - 4 * s.spreadingFactor + 28 + 16 * (s.crc ? 1 : 0) - 20 * ih) / (4 * (s.spreadingFactor - 2 * de))) * s.codingRate, 0);
        return (s.preamble + 4.25) * tsym + n * tsym;
    }

    _log(t) { this.history.push(t); if (this.history.length > 50) this.history.shift(); this.onLog?.(t); }

    _dio0() {
        if (!this._bus || this.dio0Pin === null) return;
        const map = this.regs[REG.DIO_MAPPING1] >> 6, f = this.regs[REG.IRQ_FLAGS];
        this._bus.drivePin(this.dio0Pin, (map === 0 && (f & IRQ.RX_DONE)) || (map === 1 && (f & IRQ.TX_DONE)) ? 1 : 0);
    }

    onPinChanged(pin, value) {
        if (pin === this.resetPin && value === 0) { this.powerOn(); return; }
        if (pin === this.csPin && value === 0) this.addr = null;        // a new transaction: an address byte first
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
            const p = this.regs[REG.FIFO_ADDR_PTR];
            this.regs[REG.FIFO_ADDR_PTR] = (p + 1) & 0xFF;
            return this.fifo[p];
        }
        if (a === REG.RSSI) return Math.max(0, Math.min(255, Math.round((this.air?.rssi ?? -100) + 157)));
        return this.regs[a];
    }

    _write(a, v) {
        if (a === REG.FIFO) {
            const p = this.regs[REG.FIFO_ADDR_PTR];
            this.fifo[p] = v;
            this.regs[REG.FIFO_ADDR_PTR] = (p + 1) & 0xFF;
            return;
        }
        if (a === REG.IRQ_FLAGS) { this.regs[a] &= ~v; this._dio0(); return; }
        if (a === REG.VERSION) return;
        const before = this.mode;
        if (a === REG.OP_MODE && (this.regs[a] & 0x07) !== MODE.SLEEP && ((v ^ this.regs[a]) & 0x80)) v = (v & 0x7F) | (this.regs[a] & 0x80);  // LoRa mode changes only in sleep
        this.regs[a] = v;
        if (a === REG.OP_MODE && this.mode !== before) this._modeChanged();
        if (a === REG.DIO_MAPPING1) this._dio0();
    }

    _modeChanged() {
        if (this.mode === MODE.TX && this.loRa) {
            const len = this.regs[REG.PAYLOAD_LENGTH], base = this.regs[REG.FIFO_TX_BASE];
            const data = [];
            for (let i = 0; i < len; i++) data.push(this.fifo[(base + i) & 0xFF]);
            const s = this.settings();
            this.txPacket = { data, settings: s, from: this.name };
            this.txEnd = this._now() + SX1276.airtimeMs(s, len);
        } else if (this.mode !== MODE.TX) {
            this.txEnd = null;
        }
    }

    _now() { return this._bus?.now?.() ?? performance.now(); }

    tick() {
        if (this.txEnd !== null && this._now() >= this.txEnd) {
            this.txEnd = null;
            this.regs[REG.OP_MODE] = (this.regs[REG.OP_MODE] & 0xF8) | MODE.STANDBY;   // back to standby, as the chip does
            this.regs[REG.IRQ_FLAGS] |= IRQ.TX_DONE;
            this.sent++;
            this._log(`sent ${this.txPacket.data.length} bytes (SF${this.txPacket.settings.spreadingFactor}, ${this.txPacket.settings.bandwidth / 1000} kHz, ${(this.txPacket.settings.frequency / 1e6).toFixed(1)} MHz)`);
            this.air?.transmit(this, this.txPacket);
            this._dio0();
        }
    }

    /** A packet on the air: take it if listening with the same settings. */
    hear(packet, air) {
        if (!this.loRa || (this.mode !== MODE.RX_CONTINUOUS && this.mode !== MODE.RX_SINGLE)) return;
        const a = this.settings(), b = packet.settings;
        if (b.fsk) return;                      // an RFM69's FSK packet
        if (Math.abs(a.frequency - b.frequency) > 25e3 || a.spreadingFactor !== b.spreadingFactor || a.bandwidth !== b.bandwidth || a.syncWord !== b.syncWord) return;
        if (air.loss && Math.random() < air.loss) { this._log(`lost a packet from ${packet.from}`); return; }
        const base = this.regs[REG.FIFO_RX_BASE];
        packet.data.forEach((v, i) => { this.fifo[(base + i) & 0xFF] = v; });
        this.regs[REG.FIFO_RX_CURRENT] = base;
        this.regs[REG.RX_NB_BYTES] = packet.data.length;
        this.regs[REG.PKT_RSSI] = Math.max(0, Math.min(255, Math.round(air.rssi + 157)));    // HF band: RSSI = value - 157
        this.regs[REG.PKT_SNR] = Math.round(air.snr * 4) & 0xFF;
        this.regs[REG.IRQ_FLAGS] |= IRQ.RX_DONE | IRQ.VALID_HEADER;
        if (this.mode === MODE.RX_SINGLE) this.regs[REG.OP_MODE] = (this.regs[REG.OP_MODE] & 0xF8) | MODE.STANDBY;
        this.received++;
        this._log(`received ${packet.data.length} bytes from ${packet.from} (RSSI ${air.rssi} dBm)`);
        this._dio0();
    }

    status() {
        const names = ['sleep', 'standby', 'fstx', 'transmitting', 'fsrx', 'listening', 'listening (single)', 'cad'];
        const s = this.settings();
        return { name: this.name, mode: this.loRa ? names[this.mode] : 'FSK', frequencyMHz: +(s.frequency / 1e6).toFixed(3),
            spreadingFactor: s.spreadingFactor, bandwidthKHz: s.bandwidth / 1000, codingRate: `4/${s.codingRate}`,
            sent: this.sent, received: this.received, history: this.history.slice(-10) };
    }
}
