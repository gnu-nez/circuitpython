// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/realpins/mirror.mjs — the simulated board's output pins, mirrored onto a real CircuitPython
// board's pins through its raw REPL (js/realpins/raw-repl.mjs): a simulated LED's blink lights a
// real LED.  A device on the simulated bus (bus.addPinDevice): it's told of every pin the program
// drives and releases.
//
//   * Only the pins given (pins: { simulated gpio number: the real board's pin name }) are mirrored:
//     a real pin is driven only when asked for, as one wired to something could be harmed.
//   * Changes are gathered and sent at most every intervalMs, each pin at its latest level, as one
//     command; while one is on its way, the next changes wait and go together when it's answered,
//     so the real pins lag by about one round trip however busy the program is (sent one by one,
//     they queued up behind each other).  A pin the program stops driving becomes an input there too.
//   * start() puts two small helpers on the board (_o: drive, _r: release); stop() releases every
//     pin it drove and leaves the raw REPL.
//
// Stage 1 of "real pins over USB" (FUTURE-WORK): outputs.  Inputs and the MCP2221A come next.

const SETUP = [
    'import board, digitalio',
    '_rp = {}',
    'def _o(n, v):',
    '    p = _rp.get(n)',
    '    if p is None:',
    '        p = _rp[n] = digitalio.DigitalInOut(getattr(board, n))',
    '        p.switch_to_output(value=bool(v))',
    '    else:',
    '        if p.direction != digitalio.Direction.OUTPUT:',
    '            p.switch_to_output(value=bool(v))',
    '        p.value = bool(v)',
    'def _r(n):',
    '    p = _rp.get(n)',
    '    if p is not None:',
    '        p.switch_to_input()',
    'def _done():',
    '    for p in _rp.values():',
    '        p.deinit()',
    '    _rp.clear()',
].join('\n');

export class PinMirror {
    constructor(repl, { pins = {}, intervalMs = 30, log = null } = {}) {
        this.repl = repl;
        this.pins = new Map(Object.entries(pins).map(([gpio, name]) => [Number(gpio), String(name)]));
        this.intervalMs = intervalMs;
        this.log = log;
        this.pending = new Map();        // gpio -> { level, released }
        this.timer = null;
        this.sent = 0;                   // commands sent
        this.errors = [];
        this.running = false;
        this.inFlight = null;            // the command on its way, if one is
    }

    async start() {
        await this.repl.enter();
        const r = await this.repl.exec(SETUP);
        if (r.err) throw new Error(`real pins: the board refused the set-up: ${r.err.trim().split('\n').pop()}`);
        this.running = true;
        this.log?.(`[realpins] mirroring ${[...this.pins].map(([g, n]) => `GPIO${g} -> ${n}`).join(', ') || 'no pins'}`);
    }

    // The bus's pin-device calls.
    onPinChanged(pin, value, bus, released = false) {
        if (!this.running || !this.pins.has(pin)) return;
        this.pending.set(pin, { level: value ? 1 : 0, released });
        if (!this.timer) this.timer = setTimeout(() => this.flush(), this.intervalMs);
    }

    /** Send what's gathered now (one command). */
    async flush() {
        this.timer = null;
        if (this.inFlight) { await this.inFlight; if (this.pending.size && !this.timer) return this.flush(); return; }
        if (!this.pending.size) return;
        const lines = [...this.pending].map(([pin, c]) => (c.released ? `_r(${JSON.stringify(this.pins.get(pin))})` : `_o(${JSON.stringify(this.pins.get(pin))}, ${c.level})`));
        this.pending.clear();
        this.sent++;
        this.inFlight = this.repl.exec(lines.join('\n')).catch((e) => ({ err: e.message }));
        const r = await this.inFlight;
        this.inFlight = null;
        if (r.err) { this.errors.push(r.err.trim()); this.log?.(`[realpins] the board said: ${r.err.trim().split('\n').pop()}`); }
        if (this.pending.size && !this.timer) this.timer = setTimeout(() => this.flush(), 0);     // what came meanwhile
    }

    async stop() {
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        await this.flush();
        this.running = false;
        await this.repl.exec('_done()').catch(() => {});
        await this.repl.exit();
    }
}
