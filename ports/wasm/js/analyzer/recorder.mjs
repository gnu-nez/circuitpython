// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/analyzer/recorder.mjs — the logic analyzer's recorder.
//
// The simulator never makes the edges of a bus's wires: C hands the bus (js/bus.mjs) whole
// operations (an I2C transaction with its address and bytes, an SPI transfer, NeoPixel data,
// a PWM setting, UART bytes), and pins change as the program sets them.  So the recorder keeps
// those events (through bus.tap, while it runs), and draws a pin's edges from them:
//
//   a plain pin     its real changes, at the times they happened (performance.now(), as C
//                   made them or a device model drove them)
//   I2C SCL/SDA     START, the address and R/W bit, ACK or NACK, the data bytes, a repeated
//                   START for a read after a write, STOP, at the bus's frequency (hw.i2c_bus)
//   SPI SCK/MOSI/MISO  each bit in the bus's mode (CPOL, CPHA) at its baud rate (hw.spi_bus)
//   UART TX/RX      start bit, 8 data bits LSB first, stop bit, at the baud rate
//   NeoPixel data   0.4 or 0.8 us high in each 1.25 us bit, then the reset (low)
//   PWM             a square wave at the frequency and duty cycle set, until the next setting
//
// What's exact: the content (every byte, address, ACK), the order, and when each operation
// started.  What's nominal: the timing inside an operation (the bit rate it was set up with),
// and each bus's operations are laid end to end, so one never overlaps the next.
//
// Only the time span asked for is computed, so a long display transfer is cheap to look at;
// toggling faster than asked to draw (maxEdges) comes back as a "dense" span.

import { PioMachine, fifoWords } from './pio-emu.mjs';

const NOW = () => performance.now();
const I2C_DEFAULT_HZ = 100000, SPI_DEFAULT_HZ = 1000000;
const PIXEL_BIT_MS = 1.25e-3, PIXEL_RESET_MS = 0.05;
const PIO_MAX_CYCLES = 4_000_000;        // a state machine's run, at most (32 ms at 125 MHz)
const MAX_PAYLOAD = 65536;              // bytes kept of one transfer (a display frame is more)

const hex2 = (b) => '0x' + b.toString(16).padStart(2, '0').toUpperCase();

export class LogicRecorder {
    /**
     * @param {import('../bus.mjs').HardwareBus} bus
     * @param {{ seconds?: number, names?: (pin: number) => string }} [o]
     *   seconds  how much to keep (older events are dropped)
     *   names    a pin's name for the text summary (board.D13, GPIO33 ...)
     */
    constructor(bus, { seconds = 10, names = (p) => `GPIO${p}`, maxEvents = 2_000_000 } = {}) {
        this.bus = bus;
        this.seconds = seconds;
        this.maxEvents = maxEvents;      // a tight loop toggling a pin can make many: the oldest go
        // (A memory guard, not a window: a pin change held here is about 114 bytes, measured, so 2,000,000 is about 220 MB
        // at most.  The window, seconds, is the user's setting; raising the cap with it would let a tight loop fill a tab.)
        this.dropped = 0;
        this._uncaptured = new Map();    // pin -> why it isn't captured
        this._pio = new Map();           // rp2pio state machine -> { program, cfg, t, initial, cache } (drawn by running it)
        this.names = names;
        this.events = [];
        this.running = false;
        this.t0 = this.t1 = 0;
        this.initial = new Map();        // pin -> level when recording started
        // When the latest drawn operation ends (any bus).  The program is single-threaded: nothing
        // it does after a bus call (a pin change, a mark, the next transaction) can come before the
        // call's drawn end, so every event is placed no earlier than this.
        this._end = 0;
        this._roles = new Map();         // pin -> role seen while recording (UART, pixels, PWM, analog)
    }

    // ── recording ──

    start() {
        this.events = [];
        this._end = 0;
        this._roles.clear();
        this._uncaptured.clear();
        this.dropped = 0;
        this.initial.clear();
        for (let p = 0; p < 64; p++) {
            const s = this.bus._slot?.(p);
            if (s) this.initial.set(p, s[2] ? 1 : 0);
        }
        this.t0 = NOW();
        this.t1 = this.t0;
        this.bus.tap = (e) => this._push(e);
        this.running = true;
    }

    stop() {
        if (this.running && this.bus.tap) this.bus.tap = null;
        this.running = false;
        this.t1 = this._at();
    }

    // Now, but not before the latest drawn operation ends (see _end).
    _at() { return Math.max(NOW(), this._end); }

    /** A new bus (a power cycle makes a fresh chip): the recording goes on from it. */
    rebind(bus) {
        if (bus === this.bus) return;
        if (this.running && this.bus.tap) this.bus.tap = null;
        this.bus = bus;
        if (this.running) this.bus.tap = (e) => this._push(e);
    }

    clear() { const was = this.running; this.stop(); if (was) this.start(); else { this.events = []; this.t0 = this.t1 = NOW(); } }

    /** The latest time recorded (now while running). */
    now() { return this.running ? this._at() : this.t1; }

    /** The recording window, the user's setting (1 s to 10 min); the event cap stays (a memory guard). */
    setLimits({ seconds } = {}) {
        if (Number.isFinite(seconds)) this.seconds = Math.max(1, Math.min(600, seconds));
        return { seconds: this.seconds, maxEvents: this.maxEvents };
    }

    _push(e) {
        const t = this._at();
        if (e.write && e.write.length > MAX_PAYLOAD) { e.length = e.write.length; e.write = e.write.subarray(0, MAX_PAYLOAD); }
        if (e.read && e.read.length > MAX_PAYLOAD) e.read = e.read.subarray(0, MAX_PAYLOAD);
        if (e.bytes && e.bytes.length > MAX_PAYLOAD) { e.length = e.bytes.length; e.bytes = e.bytes.subarray(0, MAX_PAYLOAD); }
        const span = this._span(e);
        if (span) {
            // An operation starts when the last one (on any bus) ended, at the earliest; the next
            // event comes after its idle bit time.
            Object.assign(e, { t, t1: t + span.ms, bitMs: span.bitMs });
            this._end = e.t1 + span.bitMs;
        } else e.t = t;
        if (e.kind === 'uart') this._roles.set(e.pin, { kind: 'uart', baud: e.baud });
        if (e.kind === 'pixels') this._roles.set(e.pin, { kind: 'pixels' });
        if (e.kind === 'pwm') this._roles.set(e.pin, { kind: 'pwm' });
        if (e.kind === 'analog') this._roles.set(e.pin, { kind: 'analog' });
        if (e.kind === 'pulses') this._roles.set(e.pin, { kind: 'pulses' });
        if (e.kind === 'pio' && e.op === 0 && e.cfg && e.data) this._pioStart(e, t);
        this.events.push(e);
        if (this.events.length > this.maxEvents) {
            const n = this.events.length - Math.floor(this.maxEvents * 0.9);
            this.events.splice(0, n);
            this.dropped += n;
        }
        // Older than the window: dropped (in chunks, so a busy bus isn't slowed down).
        const cut = t - this.seconds * 1000;
        if (this.events.length > 4096 && this.events[1024].t < cut) {
            let i = 0;
            while (i < this.events.length && this.events[i].t < cut) i++;
            this.events.splice(0, i);
        }
    }

    // An rp2pio state machine starts: its program and configuration, kept to run it (pio-emu.mjs);
    // the pins it drives (out, set, side-set) are its.
    _pioStart(e, t) {
        const program = new Uint16Array(e.data.buffer.slice(e.data.byteOffset, e.data.byteOffset + (e.data.length & ~1)));
        const initial = new PioMachine(program, e.cfg).run(new Uint32Array(0), { maxCycles: 0 }).initialLevels;
        this._pio.set(e.sm, { program, cfg: e.cfg, t, initial, cache: new Map() });
        for (const group of ['out', 'set', 'sideset']) {
            const g = e.cfg.pins?.[group];
            if (!Array.isArray(g)) continue;
            for (let i = 0; i < g[1]; i++) { this._roles.set(g[0] + i, { kind: 'pio', sm: e.sm, line: `${group.toUpperCase()}${i}` }); this._uncaptured.delete(g[0] + i); }
        }
    }

    // A state machine's run on some words, cached (by the write, and for a loop by its buffer's contents).
    _pioRun(m, key, words) {
        if (!m.cache.has(key)) {
            if (m.cache.size > 64) m.cache.clear();
            m.cache.set(key, new PioMachine(m.program, m.cfg).run(words, { maxCycles: PIO_MAX_CYCLES }));
        }
        return m.cache.get(key);
    }

    // A pin an rp2pio state machine drives: its program run on each write from when it was written (from
    // the machine's starting state), and a looping write as one pass of its buffer, repeated until it
    // stops; only what's in view is drawn, a band where there's too much.
    _pioEdges(pin, role, ta, tb, put, maxEdges, dense) {
        const m = this._pio.get(role.sm);
        if (!m) return;
        const cycleMs = 1000 / (m.cfg.frequency || 125000000);
        put(m.t, m.initial.get(pin) ?? 0);
        const evs = this.events.filter((e) => e.kind === 'pio' && e.sm === role.sm && e.t >= m.t && e.op > 0);
        let budget = maxEdges;
        const each = (list, base, from, to) => {
            // The edges in [from, to] (and the one before, for the level there), from a sorted list.
            let lo = 0, hi = list.length;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (base + list[mid][0] * cycleMs < from) lo = mid + 1; else hi = mid; }
            if (lo > 0) put(base + list[lo - 1][0] * cycleMs, list[lo - 1][1]);
            let n = 0;
            for (let i = lo; i < list.length; i++) { const t = base + list[i][0] * cycleMs; if (t > to) break; put(t, list[i][1]); n++; }
            return n;
        };
        // From its start, with nothing written yet: a program that waits for data shows its idle levels;
        // one that runs on its own (a clock, a square wave) for its first PIO_MAX_CYCLES, then a band
        // until the next operation (too much to run for ever).
        {
            const r = this._pioRun(m, 'start', new Uint32Array(0));
            const until = Math.min(evs[0]?.t ?? this.now(), tb);
            const list = r.edges.get(pin) || [];
            if (list.length) budget -= each(list, m.t, ta, until);
            const ranTo = m.t + r.cycles * cycleMs;
            if (r.ended === 'limit' && until > Math.max(ranTo, ta)) dense.push([Math.max(ranTo, ta), until]);
            if (budget < 0) { dense.push([Math.max(m.t, ta), until]); return; }
        }
        for (let i = 0; i < evs.length; i++) {
            const e = evs[i];
            if (e.op === 1 && e.data) {
                const r = this._pioRun(m, e, fifoWords(e.data, e.itemsize));
                const list = r.edges.get(pin) || [];
                if (e.t > tb || !list.length) continue;
                budget -= each(list, e.t, ta, tb);
                if (budget < 0) { dense.push([Math.max(e.t, ta), Math.min(e.t + r.cycles * cycleMs, tb)]); return; }
            } else if (e.op === 2 && e.len) {
                const end = evs.slice(i + 1).find((x) => x.op >= 2)?.t ?? this.now();
                const bytes = this.bus._bytes ? this.bus._bytes(e.ptr, e.len).slice() : null;
                if (!bytes) continue;
                let sum = 0; for (let k = 0; k < bytes.length; k += 7) sum = (sum * 31 + bytes[k]) >>> 0;
                const r = this._pioRun(m, `${e.t}:${bytes.length}:${sum}`, fifoWords(bytes, e.itemsize));
                const list = r.edges.get(pin) || [], passMs = r.cycles * cycleMs;
                const from = Math.max(e.t, ta), to = Math.min(end, tb);
                if (!passMs || !list.length || to <= from) continue;
                const k0 = Math.floor((from - e.t) / passMs), k1 = Math.floor((to - e.t) / passMs);
                if ((k1 - k0 + 1) * list.length > budget * 4) { put(from, 1); dense.push([from, to]); return; }
                for (let k = k0; k <= k1; k++) budget -= each(list, e.t + k * passMs, from, to);
                if (budget < 0) { dense.push([from, to]); return; }
            }
        }
    }

    // How long an operation takes on its wires (ms), and its bit time.
    _span(e) {
        if (e.kind === 'pulses') return { key: 'ir' + e.pin, bitMs: 0.001, ms: e.pulses.reduce((a, b) => a + b, 0) / 1000 };
        if (e.kind === 'parallel') {
            // One write-strobe period a byte (paralleldisplaybus's frequency, 30 MHz unless set).
            const hz = this.bus.parallelBuses?.get(e.data0)?.frequency || 30000000, bitMs = 1000 / hz;
            return { key: 'par' + e.data0, bitMs, ms: e.length * bitMs };
        }
        if (e.kind === 'i2c') {
            const hz = this.bus.i2cBuses?.get(e.scl)?.frequency || I2C_DEFAULT_HZ, bitMs = 1000 / hz;
            return { key: 'i2c' + e.scl, bitMs, ms: i2cCells(e).length * bitMs };
        }
        if (e.kind === 'spi') {
            const hz = this.bus.spiBuses?.get(e.clock)?.baudrate || SPI_DEFAULT_HZ, bitMs = 1000 / hz;
            return { key: 'spi' + e.clock, bitMs, ms: (e.length || e.write.length) * 8 * bitMs };
        }
        if (e.kind === 'uart') { const bitMs = 1000 / (e.baud || 9600); return { key: 'uart' + e.pin, bitMs, ms: (e.length || e.bytes.length) * 10 * bitMs }; }
        if (e.kind === 'pixels') return { key: 'px' + e.pin, bitMs: PIXEL_BIT_MS, ms: (e.length || e.bytes.length) * 8 * PIXEL_BIT_MS + PIXEL_RESET_MS };
        return null;
    }

    // ── what a pin is ──

    /**
     * A pin's role: { kind: 'i2c', line: 'SDA' | 'SCL', scl, sda, frequency } | { kind: 'spi', line:
     * 'SCK' | 'MOSI' | 'MISO', clock, mosi, miso, baudrate, polarity, phase } | { kind: 'uart', baud }
     * | { kind: 'pixels' } | { kind: 'pwm' } | { kind: 'analog' } | { kind: 'digital' }.
     */
    role(pin) {
        for (const [scl, b] of this.bus.i2cBuses || []) {
            if (pin === scl || pin === b.sda) return { kind: 'i2c', line: pin === scl ? 'SCL' : 'SDA', scl, sda: b.sda, frequency: b.frequency };
        }
        for (const [clock, b] of this.bus.spiBuses || []) {
            const line = pin === clock ? 'SCK' : pin === b.mosi ? 'MOSI' : pin === b.miso ? 'MISO' : null;
            if (line) return { kind: 'spi', line, clock, ...b };
        }
        for (const [data0, b] of this.bus.parallelBuses || []) {
            const line = pin >= data0 && pin < data0 + 8 ? `D${pin - data0}` : pin === b.write ? 'WR' : pin === b.command ? 'DC' : pin === b.cs ? 'CS' : pin === b.read ? 'RD' : null;
            if (line) return { kind: 'parallel', line, data0, ...b };
        }
        for (const u of this.bus.uarts?.values() || []) {
            if (pin === u.tx || pin === u.rx) return { kind: 'uart', line: pin === u.tx ? 'TX' : 'RX', baud: u.baud };
        }
        const u = this._uncaptured.get(pin);
        if (u) return { ...u, captured: false };
        return this._roles.get(pin) || { kind: 'digital' };
    }

    /**
     * What the trace of a pin can and can't be trusted for: short notes for the analyzer's window
     * (and MCP), so a drawn waveform isn't taken for more than it is.
     */
    notes(pin) {
        const r = this.role(pin), out = [];
        const khz = (hz) => (hz >= 1e6 ? `${hz / 1e6} MHz` : `${hz / 1000} kHz`);
        if (r.kind === 'i2c') out.push(`Drawn from the I2C transactions at ${khz(r.frequency || I2C_DEFAULT_HZ)}: every address, byte and ACK is exact, and when each transaction started; the timing inside one is the nominal bit rate (clock stretching, glitches and rise times aren't modelled).`);
        else if (r.kind === 'spi') out.push(`Drawn from the SPI transfers at ${khz(r.baudrate || SPI_DEFAULT_HZ)} (mode ${(r.polarity ? 2 : 0) + (r.phase ? 1 : 0)}): every byte is exact, and when each transfer started; the timing inside one is the nominal bit rate.`);
        else if (r.kind === 'uart') out.push(`Drawn from the UART bytes at ${r.baud} baud: every byte is exact; the timing inside a write is the nominal baud rate.`);
        else if (r.kind === 'pixels') out.push('Drawn from the NeoPixel data at 800 kHz: every byte is exact; the pulse widths are the nominal ones.');
        else if (r.kind === 'pwm') out.push('Drawn from the PWM settings: exact while a setting holds (a real PWM finishes its period before a change).');
        else if (r.kind === 'pulses') out.push('IR pulses: each mark and space is exact, and each mark is drawn as the carrier PulseOut was given (its frequency and duty cycle, an ideal square wave); zoomed out, a band.');
        else if (r.kind === 'parallel') out.push(`Parallel display bus ${r.line}: drawn from each transfer (every byte exact) at the bus's write frequency, a WR strobe a byte; data past a transfer's first 65,536 bytes is a band.`);
        else if (r.kind === 'pio') out.push(`rp2pio state machine ${r.sm} (${r.line}): drawn by running its program (js/analyzer/pio-emu.mjs) on the words written, at its clock; each write starts from the machine's starting state, a looping write is one pass of its buffer repeated; WAITs on pins or IRQs pass at once, and IRQs aren't modelled.`);
        else if (r.kind === 'analog') out.push('An analog input: the level as the device model sets it.');
        else {
            out.push('Real changes, timed as the simulator makes them: sleeps are real time, but code between two changes runs at the simulator\'s speed, not the chip\'s.');
            // In a browser the clock's precision depends on the page: cross-origin isolated (tools/serve.py serves it so) about
            // 5 us, else coarsened to about 0.1 ms.  (Not said where there's no such page: Node, the MCP server, the tests.)
            const iso = globalThis.crossOriginIsolated;
            if (iso === true) out.push('The browser\'s clock is precise here (the page is cross-origin isolated): about 5 µs.');
            else if (iso === false) out.push('The browser\'s clock is coarsened here to about 0.1 ms: changes closer than that blur.  Served by tools/serve.py, the page is cross-origin isolated and the clock precise to about 5 µs.');
        }
        if (this.dropped) out.push(`The recording was full: its ${this.dropped} oldest events were dropped.`);
        return out;
    }

    /** The reference clock to show beside a data line (I2C SDA -> SCL, SPI MOSI/MISO -> SCK), or null. */
    clockFor(pin) {
        const r = this.role(pin);
        if (r.kind === 'i2c' && r.line === 'SDA') return r.scl;
        if (r.kind === 'spi' && r.line !== 'SCK') return r.clock;
        return null;
    }

    // ── a pin's edges ──

    /**
     * The pin's level over [ta, tb]: { level (at ta), edges: [[t, level], ...] in (ta, tb],
     * dense: [[t0, t1], ...] (toggling too fast for maxEdges) }.
     */
    edges(pin, ta, tb, { maxEdges = 20000 } = {}) {
        const role = this.role(pin);
        // Every candidate change (a bus's operations can be laid after later pin changes, so the
        // events aren't in time order), then sorted.
        const raw = [], dense = [];
        const put = (t, v) => { if (t <= tb) raw.push([t, v]); };
        for (const e of this.events) {
            if ((e.kind === 'out' || e.kind === 'in') && e.pin === pin) put(e.t, e.level);
            else if (e.t1 !== undefined && e.t1 >= ta && e.t <= tb) {
                if (e.kind === 'i2c' && role.kind === 'i2c' && e.scl === role.scl) this._i2cEdges(e, role.line, ta, tb, put);
                else if (e.kind === 'spi' && role.kind === 'spi' && e.clock === role.clock) this._spiEdges(e, role, ta, tb, put);
                else if (e.kind === 'parallel' && role.kind === 'parallel' && e.data0 === role.data0) this._parallelEdges(e, role, ta, tb, put, maxEdges, dense);
                else if (e.kind === 'uart' && e.pin === pin) this._uartEdges(e, ta, tb, put);
                else if (e.kind === 'pixels' && e.pin === pin) this._pixelEdges(e, ta, tb, put);
                else if (e.kind === 'pulses' && e.pin === pin) {
                    // Each mark: the carrier PulseOut was given (a square wave at its frequency and duty,
                    // from the mark's start), drawn only where it's in view; a space: low.
                    let t = e.t;
                    e.pulses.forEach((us, k) => {
                        const end = t + us / 1000;
                        if (k % 2) put(t, 0);
                        else if (e.frequency > 0 && e.duty > 0 && e.duty < 65535) { this._pwmEdges({ t, frequency: e.frequency, duty: e.duty }, end, ta, tb, put, maxEdges, dense); put(end, 0); }
                        else put(t, 1);
                        t = end;
                    });
                    put(t, 0);
                }
            }
        }
        // PWM: a square wave from each setting to the next.
        if (role.kind === 'pio') this._pioEdges(pin, role, ta, tb, put, maxEdges, dense);
        const pwm = this.events.filter((e) => e.kind === 'pwm' && e.pin === pin);
        pwm.forEach((e, i) => this._pwmEdges(e, pwm[i + 1] ? pwm[i + 1].t : this.now(), ta, tb, put, maxEdges, dense));
        raw.sort((x, y) => x[0] - y[0]);
        let level = this._idle(pin, role);
        const edges = [];
        for (const [t, v] of raw) {
            if (t <= ta) { level = v; continue; }
            const last = edges.length ? edges[edges.length - 1][1] : level;
            if (v === last) continue;
            if (edges.length >= maxEdges) {
                const d = dense[dense.length - 1];
                if (d && d[1] >= t - 1e-9) d[1] = t; else dense.push([t, t]);
                continue;
            }
            edges.push([t, v]);
        }
        return { level, edges, dense };
    }

    _idle(pin, role) {
        if (role.kind === 'i2c' || role.kind === 'uart') return 1;
        if (role.kind === 'spi' && role.line === 'SCK') return role.polarity ? 1 : 0;
        if (role.kind === 'pixels') return 0;
        if (role.kind === 'parallel' && role.line !== 'DC' && !role.line.startsWith('D')) return 1;   // WR, CS, RD rest high
        if (role.kind === 'parallel' && role.line === 'DC') return 1;
        return this.initial.get(pin) ?? 0;
    }

    // An 8-bit parallel bus transfer: CS low throughout, DC low for a command, a WR strobe a byte
    // (low, then high: the display latches the byte on the rising edge), D0-D7 each byte's bits.
    // Bytes past the first 65,536 of a transfer weren't kept: their data lines are a band.
    _parallelEdges(e, role, ta, tb, put, maxEdges, dense) {
        const T = e.bitMs, from = Math.max(e.t, ta), to = Math.min(e.t1, tb);
        if (role.line === 'CS') { put(e.t, 0); put(e.t1, 1); return; }
        if (role.line === 'DC') { put(e.t, e.command ? 0 : 1); return; }
        if (role.line === 'RD') return;
        if (to <= from) return;
        const a = Math.max(0, Math.floor((from - e.t) / T)), b = Math.min(e.length - 1, Math.floor((to - e.t) / T));
        if ((b - a + 1) * 2 > maxEdges) { put(from, 1); dense.push([from, to]); return; }
        const bit = role.line === 'WR' ? -1 : Number(role.line.slice(1));
        const kept = e.bytes ? e.bytes.length : 0;
        for (let i = a; i <= b; i++) {
            const t = e.t + i * T;
            if (bit < 0) { put(t, 0); put(t + T / 2, 1); continue; }
            if (i >= kept) { dense.push([t, Math.min(to, e.t1)]); break; }
            put(t, (e.bytes[i] >> bit) & 1);
        }
    }

    _cellsIn(e, ta, tb) {
        const first = Math.max(0, Math.floor((ta - e.t) / e.bitMs));
        const last = Math.floor((Math.min(tb, e.t1) - e.t) / e.bitMs);
        return [first, last];
    }

    _i2cEdges(e, line, ta, tb, put) {
        const cells = i2cCells(e), T = e.bitMs, [a, b] = this._cellsIn(e, ta, tb);
        for (let i = Math.max(0, a - 1); i <= Math.min(b, cells.length - 1); i++) {
            const t = e.t + i * T, c = cells[i];
            // Each cell: SCL low then high (a bit: SDA set while SCL is low); START, Sr and STOP
            // move SDA while SCL is high.
            if (c.type === 'start') {
                if (line === 'SCL') put(t, 1); else { put(t, 1); put(t + T / 2, 0); }
            } else if (c.type === 'sr' || c.type === 'stop') {
                const first = c.type === 'sr' ? 1 : 0, then = c.type === 'sr' ? 0 : 1;
                if (line === 'SCL') { put(t, 0); put(t + T / 4, 1); } else { put(t, first); put(t + 3 * T / 4, then); }
            } else if (line === 'SCL') { put(t, 0); put(t + T / 2, 1); } else put(t, c.v);
        }
        if (line === 'SCL' && b >= cells.length - 1) put(e.t1, 1);
    }

    _spiEdges(e, role, ta, tb, put) {
        const T = e.bitMs, n = (e.length || e.write.length) * 8, [a, b] = this._cellsIn(e, ta, tb);
        const idle = role.polarity ? 1 : 0;
        const data = role.line === 'MISO' ? e.read : e.write;
        for (let i = Math.max(0, a); i <= Math.min(b, n - 1); i++) {
            const t = e.t + i * T;
            if (role.line === 'SCK') {
                // CPHA 0: the first (leading) edge in the middle of the bit; CPHA 1: at its start.
                if (role.phase) { put(t, 1 - idle); put(t + T / 2, idle); } else { put(t, idle); put(t + T / 2, 1 - idle); }
            } else {
                const byte = data ? data[i >> 3] : undefined;
                put(t, byte === undefined ? 1 : (byte >> (7 - (i & 7))) & 1);
            }
        }
        if (b >= n - 1) put(e.t1, role.line === 'SCK' ? idle : 1);
    }

    _uartEdges(e, ta, tb, put) {
        const T = e.bitMs, n = e.bytes.length * 10, [a, b] = this._cellsIn(e, ta, tb);
        for (let i = Math.max(0, a); i <= Math.min(b, n - 1); i++) {
            const k = i % 10, byte = e.bytes[(i / 10) | 0];
            put(e.t + i * T, k === 0 ? 0 : k === 9 ? 1 : (byte >> (k - 1)) & 1);
        }
        if (b >= n - 1) put(e.t1, 1);
    }

    _pixelEdges(e, ta, tb, put) {
        const T = e.bitMs, n = e.bytes.length * 8, [a, b] = this._cellsIn(e, ta, tb);
        for (let i = Math.max(0, a); i <= Math.min(b, n - 1); i++) {
            const t = e.t + i * T, bit = (e.bytes[i >> 3] >> (7 - (i & 7))) & 1;
            put(t, 1); put(t + (bit ? 0.8e-3 : 0.4e-3), 0);
        }
    }

    _pwmEdges(e, until, ta, tb, put, maxEdges, dense) {
        const from = Math.max(e.t, ta), to = Math.min(until, tb);
        if (to <= from) { if (e.t <= ta) put(e.t, e.duty > 32767 ? 1 : 0); return; }
        if (!e.frequency || e.duty <= 0 || e.duty >= 65535) { put(e.t, e.duty >= 65535 ? 1 : 0); return; }
        const P = 1000 / e.frequency, hi = P * e.duty / 65535;
        if ((to - from) / P * 2 > maxEdges) { put(from, 1); dense.push([from, to]); return; }
        let k = Math.floor((from - e.t) / P);
        for (let t = e.t + k * P; t <= to; t += P) { put(t, 1); put(t + hi, 0); }
    }

    /**
     * When a trigger condition first holds after `since`: { kind: 'rise' | 'fall', pin } (an edge,
     * on any kind of pin, drawn ones included), { kind: 'i2c', address } (a transaction with it), or
     * { kind: 'filter', filter } (a transaction the filter matches: see matches()).  The time, or null.
     */
    findTrigger(cond, since = this.t0) {
        if (cond.kind === 'filter') return this.events.find((e) => e.t1 !== undefined && e.t >= since && this.matches(e, cond.filter))?.t ?? null;
        // At or after `since`: events placed at the latest drawn operation's end can share a time,
        // the very time a caller last asked about (a strictly-after test would skip them forever).
        if (cond.kind === 'i2c') return this.events.find((e) => e.kind === 'i2c' && e.address === cond.address && e.t >= since)?.t ?? null;
        const want = cond.kind === 'rise' ? 1 : 0;
        const sig = this.edges(cond.pin, since - 1e-9, this.now(), { maxEdges: 1e6 });
        return sig.edges.find(([, v]) => v === want)?.[0] ?? null;
    }

    // ── marks (directives: # logic: mark ...) ──

    /** A labelled marker at this moment (with the program line it came from). */
    mark(label, line = null, path = null) {
        this.events.push({ kind: 'mark', t: this._at(), label: label || '', line, path });
    }

    marks(ta, tb) {
        return this.events.filter((e) => e.kind === 'mark' && e.t >= ta && e.t <= tb).map((e) => ({ t: e.t, label: e.label, line: e.line }));
    }

    // ── filters: one device's transactions ──

    /** A device's name from the bus's models (the class name, or its own name), or null. */
    deviceName(e) {
        let d = null;
        if (e.kind === 'i2c') d = this.bus.i2cDevices?.get(`${e.scl}:${e.address}`) || this.bus.i2cDevices?.get(e.address);
        else if (e.kind === 'spi') d = this.bus.spiDevices?.find((x) => x.csPin === e.cs);
        if (!d) return null;
        const n = d.name || d.constructor?.name;
        return n && n !== 'Object' ? n : null;
    }

    /** Does a transaction match a filter: { kind: 'i2c', address, rw?: 'r' | 'w', register? } | { kind: 'spi', cs } | { kind: 'uart', pin }. */
    matches(e, f) {
        if (!f || e.kind !== f.kind) return false;
        if (f.kind === 'i2c') {
            if (e.address !== f.address) return false;
            if (f.rw === 'w' && !e.write.length) return false;
            if (f.rw === 'r' && !e.readLen) return false;
            if (f.register !== null && f.register !== undefined && e.write[0] !== f.register) return false;
            return true;
        }
        if (f.kind === 'spi') return e.cs === f.cs;
        if (f.kind === 'uart') return e.pin === f.pin;
        return false;
    }

    /** The devices seen in the recording: [{ filter, label, count }], for a filter's choices. */
    devices() {
        const seen = new Map();
        for (const e of this.events) {
            let key, filter, label;
            if (e.kind === 'i2c') {
                key = `i2c:${e.address}`; filter = { kind: 'i2c', address: e.address, rw: null, register: null };
                const n = this.deviceName(e); label = `I2C 0x${e.address.toString(16).padStart(2, '0')}${n ? ` (${n})` : ''}`;
            } else if (e.kind === 'spi' && e.cs !== null && e.cs !== undefined) {
                key = `spi:${e.cs}`; filter = { kind: 'spi', cs: e.cs };
                const n = this.deviceName(e); label = `SPI, CS ${this.names(e.cs)}${n ? ` (${n})` : ''}`;
            } else if (e.kind === 'uart') {
                key = `uart:${e.pin}`; filter = { kind: 'uart', pin: e.pin }; label = `UART ${this.names(e.pin)}`;
            } else continue;
            const s = seen.get(key) || { filter, label, count: 0 };
            s.count++;
            seen.set(key, s);
        }
        return [...seen.values()];
    }

    /** The transactions matching a filter, in time order: [{ t0, t1 }]. */
    matching(f) {
        return f ? this.events.filter((e) => e.t1 !== undefined && this.matches(e, f)).map((e) => ({ t0: e.t, t1: e.t1 })).sort((a, b) => a.t0 - b.t0) : [];
    }

    /** The next (dir 1) or previous (dir -1) match from time t: { t0, t1, index, count } or null. */
    nextMatch(f, t, dir = 1) {
        const all = this.matching(f);
        if (!all.length) return null;
        let i = dir > 0 ? all.findIndex((m) => m.t0 > t + 1e-9) : (() => { for (let k = all.length - 1; k >= 0; k--) if (all[k].t0 < t - 1e-9) return k; return -1; })();
        if (i < 0) return null;
        return { ...all[i], index: i + 1, count: all.length };
    }

    /** One row per transaction (those matching a filter, or all on the buses), newest last: for a list. */
    transactions(f = null, { limit = 500 } = {}) {
        const rows = [];
        for (const e of this.events) {
            if (!['i2c', 'spi', 'uart'].includes(e.kind) || (f && !this.matches(e, f))) continue;
            const hex = (b) => b.toString(16).padStart(2, '0').toUpperCase();
            const row = { t0: e.t, t1: e.t1, kind: e.kind, device: '', rw: '', register: '', bytes: '' };
            if (e.kind === 'i2c') {
                const n = this.deviceName(e);
                Object.assign(row, { device: `0x${hex(e.address)}${n ? ` ${n}` : ''}`, rw: !e.ack ? 'NACK' : e.readLen ? (e.write.length ? 'W+R' : 'R') : 'W',
                    register: e.write.length ? `0x${hex(e.write[0])}` : '', bytes: [...e.write.subarray(1), ...(e.read || [])].slice(0, 12).map(hex).join(' ') });
            } else if (e.kind === 'spi') {
                Object.assign(row, { device: e.cs !== null && e.cs !== undefined ? `CS ${this.names(e.cs)}` : 'SPI', rw: 'out', bytes: [...e.write.subarray(0, 12)].map(hex).join(' ') + ((e.length || e.write.length) > 12 ? ' …' : '') });
            } else Object.assign(row, { device: `UART ${this.names(e.pin)}`, rw: 'tx', bytes: JSON.stringify(new TextDecoder().decode(e.bytes)).slice(0, 40) });
            rows.push(row);
        }
        return rows.slice(-limit);
    }

    // ── what the analyzer window draws ──

    /**
     * For each pin, over [ta, tb] drawn `width` pixels wide: its role and notes, its level and edges
     * (or, where they're too many for the width, dense spans: "zoom in"), its decoded spans, and
     * for an analog pin its levels.
     */
    view(pins, ta, tb, width = 1000, { filter = null } = {}) {
        const marks = this.marks(ta, tb);
        return pins.map((pin) => {
            const role = this.role(pin), notes = this.notes(pin);
            const sig = this.edges(pin, ta, tb, { maxEdges: Math.max(200, width * 4) });
            if (sig.dense.length) notes.unshift('Too many edges to draw at this zoom: zoom in to see each one (the recording has them all).');
            const decode = this.decode(pin, ta, tb).slice(0, width * 2);
            const analog = role.kind === 'analog' ? this.events.filter((e) => e.kind === 'analog' && e.pin === pin && e.t <= tb).map((e) => [e.t, e.value]) : null;
            // A filter: on the lines of its bus, its device's transactions (match) and the others (dim).
            let bands = null;
            if (filter) {
                const onBus = (e) => (e.kind === 'i2c' && role.kind === 'i2c' && e.scl === role.scl) || (e.kind === 'spi' && role.kind === 'spi' && e.clock === role.clock)
                    || (e.kind === 'uart' && e.pin === pin);
                if (['i2c', 'spi', 'uart'].includes(role.kind)) {
                    bands = { match: [], dim: [] };
                    for (const e of this.events) {
                        if (e.t1 === undefined || e.t1 < ta || e.t > tb || !onBus(e)) continue;
                        (this.matches(e, filter) ? bands.match : bands.dim).push([e.t, e.t1]);
                    }
                }
            }
            return { pin, role, notes, level: sig.level, edges: sig.edges, dense: sig.dense, decode, analog, marks, bands };
        });
    }

    // ── decoding ──

    /** Labelled spans on the pin's line: [{ t0, t1, text, kind }] (kind: start, address, data, ack, nack, stop, char, pixel). */
    decode(pin, ta, tb) {
        const role = this.role(pin), out = [];
        for (const e of this.events) {
            if (e.t > tb) break;
            if (e.t1 === undefined || e.t1 < ta) continue;
            if (e.kind === 'i2c' && role.kind === 'i2c' && e.scl === role.scl) {
                const cells = i2cCells(e);
                let i = 0;
                while (i < cells.length) {
                    const c = cells[i], t = e.t + i * e.bitMs;
                    if (c.type === 'start' || c.type === 'sr' || c.type === 'stop') {
                        out.push({ t0: t, t1: t + e.bitMs, text: c.type === 'start' ? 'S' : c.type === 'sr' ? 'Sr' : 'P', kind: c.type === 'stop' ? 'stop' : 'start' });
                        i++;
                    } else {
                        const label = c.label, t1 = t + 8 * e.bitMs;
                        out.push({ t0: t, t1, text: label, kind: c.addr ? 'address' : 'data' });
                        const ack = cells[i + 8];
                        if (ack) out.push({ t0: t1, t1: t1 + e.bitMs, text: ack.v ? 'N' : 'A', kind: ack.v ? 'nack' : 'ack' });
                        i += 9;
                    }
                }
            } else if (e.kind === 'spi' && role.kind === 'spi' && e.clock === role.clock && role.line !== 'SCK') {
                const data = role.line === 'MISO' ? e.read : e.write;
                if (!data) continue;
                const B = 8 * e.bitMs, a = Math.max(0, Math.floor((ta - e.t) / B)), b = Math.min(data.length - 1, Math.floor((tb - e.t) / B));
                for (let k = a; k <= b; k++) out.push({ t0: e.t + k * B, t1: e.t + (k + 1) * B, text: hex2(data[k]), kind: 'data' });
            } else if (e.kind === 'uart' && e.pin === pin) {
                const B = 10 * e.bitMs;
                e.bytes.forEach((c, k) => out.push({ t0: e.t + k * B, t1: e.t + (k + 1) * B, kind: 'char',
                    text: c >= 32 && c < 127 ? `'${String.fromCharCode(c)}'` : c === 10 ? '\\n' : c === 13 ? '\\r' : hex2(c) }));
            } else if (e.kind === 'pixels' && e.pin === pin) {
                const B = 24 * e.bitMs;
                for (let k = 0; k + 2 < e.bytes.length; k += 3) {
                    const [g, r, b] = [e.bytes[k], e.bytes[k + 1], e.bytes[k + 2]];
                    out.push({ t0: e.t + (k / 3) * B, t1: e.t + (k / 3 + 1) * B, kind: 'pixel', text: '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('') });
                }
            }
        }
        return out.filter((d) => d.t1 >= ta && d.t0 <= tb);
    }

    /** One line per operation over [ta, tb] (ms from the start of the recording), for MCP and logs. */
    summary(ta = this.t0, tb = this.now(), { pins = null, filter = null } = {}) {
        const lines = [];
        const ms = (t) => ((t - this.t0)).toFixed(3).padStart(10) + ' ms';
        const n = this.names;
        for (const e of this.events) {
            if (e.t < ta || e.t > tb) continue;
            if (e.kind === 'mark') { lines.push(`${ms(e.t)}  — mark${e.label ? `: ${e.label}` : ''}${e.line ? ` (${(e.path || 'code.py').replace(/^\/+/, '')}:${e.line})` : ''}`); continue; }
            if (filter && !this.matches(e, filter)) continue;
            if (pins && !pins.some((p) => this._touches(e, p))) continue;
            if (e.kind === 'out' || e.kind === 'in') lines.push(`${ms(e.t)}  ${n(e.pin)} ${e.level ? 'high' : 'low'}${e.kind === 'in' ? ' (driven by a device)' : ''}`);
            else if (e.kind === 'i2c') {
                const parts = [`I2C ${n(e.scl)}: ${hex2(e.address)}`];
                if (!e.ack) parts.push('NACK (no device)');
                else {
                    if (e.write.length) parts.push(`write [${[...e.write].map(hex2).join(' ')}]`);
                    if (e.readLen) parts.push(`read [${[...(e.read || [])].map(hex2).join(' ')}]`);
                    if (!e.write.length && !e.readLen) parts.push('ACK (probe)');
                }
                lines.push(`${ms(e.t)}  ${parts.join(' ')}`);
            } else if (e.kind === 'spi') {
                const w = [...e.write.subarray(0, 16)].map(hex2).join(' ') + ((e.length || e.write.length) > 16 ? ` ... (${e.length || e.write.length} bytes)` : '');
                lines.push(`${ms(e.t)}  SPI ${n(e.clock)}${e.cs != null ? `, CS ${n(e.cs)}` : ''}: out [${w}]${e.read ? ` in [${[...e.read.subarray(0, 16)].map(hex2).join(' ')}${e.read.length > 16 ? ' ...' : ''}]` : ''}`);
            } else if (e.kind === 'uart') lines.push(`${ms(e.t)}  UART ${n(e.pin)} at ${e.baud}: ${JSON.stringify(new TextDecoder().decode(e.bytes))}`);
            else if (e.kind === 'pixels') lines.push(`${ms(e.t)}  NeoPixels ${n(e.pin)}: ${(e.length || e.bytes.length) / 3} pixels`);
            else if (e.kind === 'pwm') lines.push(`${ms(e.t)}  PWM ${n(e.pin)}: ${e.frequency} Hz, duty ${(e.duty / 655.35).toFixed(1)}%`);
            else if (e.kind === 'analog') lines.push(`${ms(e.t)}  analog ${n(e.pin)}: ${(e.value * 3.3 / 65535).toFixed(3)} V`);
        }
        return lines;
    }

    _touches(e, pin) {
        if (e.pin === pin) return true;
        const r = this.role(pin);
        return (e.kind === 'i2c' && r.kind === 'i2c' && e.scl === r.scl) || (e.kind === 'spi' && r.kind === 'spi' && e.clock === r.clock);
    }
}

// The cells of an I2C transaction, one bit time each: start, the address byte (7 bits and R/W),
// ACK/NACK, data bytes with their ACKs, a repeated start and the address again for a read after a
// write, the read bytes (the last one NACKed by the master), stop.
function i2cCells(e) {
    if (e._cells) return e._cells;
    const cells = [{ type: 'start' }];
    const byte = (v, label, addr = false) => { for (let k = 7; k >= 0; k--) cells.push({ type: 'bit', v: (v >> k) & 1, label: k === 7 ? label : undefined, addr }); };
    const ack = (v) => cells.push({ type: 'bit', v });
    const write = e.write || new Uint8Array(0);
    const readBytes = () => {
        const read = e.read || new Uint8Array(e.readLen).fill(0xFF);
        read.forEach((b, k) => { byte(b, hex2(b)); ack(k === read.length - 1 ? 1 : 0); });   // the master NACKs the last
    };
    if (write.length || !e.readLen) {
        byte(e.address << 1, `${hex2(e.address)} W`, true);
        ack(e.ack ? 0 : 1);
        if (e.ack) for (const b of write) { byte(b, hex2(b)); ack(0); }
        if (e.ack && e.readLen) {            // a read after the write: a repeated start
            cells.push({ type: 'sr' });
            byte((e.address << 1) | 1, `${hex2(e.address)} R`, true);
            ack(0);
            readBytes();
        }
    } else {                                 // a read on its own
        byte((e.address << 1) | 1, `${hex2(e.address)} R`, true);
        ack(e.ack ? 0 : 1);
        if (e.ack) readBytes();
    }
    cells.push({ type: 'stop' });
    e._cells = cells;
    return cells;
}
