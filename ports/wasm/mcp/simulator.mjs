// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// mcp/simulator.mjs — a simulated board running in Node.js, with no browser:
// the CircuitPython WASM build (WASI), the hardware bus and the board's
// device models, the board's pose (orientation and movement), the serial
// console, the REPL, and power cycling.  The MCP server (server.mjs) drives
// one of these.  The drive (CIRCUITPY) is a folder on the host, seen as "/".

import { readFile, mkdir, writeFile, access, rm } from 'node:fs/promises';
import { openSync } from 'node:fs';
import { WASI } from 'node:wasi';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HardwareBus } from '../js/bus.mjs';
import { BOARDS as REGISTRY } from '../js/boards/index.mjs';
import { BoardPose } from '../js/ui/pose.mjs';
import { NetworkBridge, nodeBackend, offlineBackend } from '../js/net/bridge.mjs';
import { relayBackend } from '../js/net/relay-client.mjs';
import { fetchBackend } from '../js/net/fetch-http.mjs';
import { AudioSink } from '../js/audio/sink.mjs';

export const PORT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Boards the server can run come from the shared registry (js/boards/index.mjs,
// DECISIONS.md D12): where to find each build, and the module that attaches
// its devices.
export const BOARDS = {};
for (const entry of REGISTRY) {
    const mod = entry.module ? await import(pathToFileURL(path.join(PORT_DIR, entry.module)).href) : null;
    BOARDS[entry.id] = {
        title: `${entry.name} (${entry.chip}): ${entry.summary}`,
        wasm: entry.nodeWasm || entry.wasm,
        // entry.attach: fixed settings for this board's parts (the Titano's screen size);
        // options: the choices a user can make (the MagTag's panel).
        attach: mod ? (bus, options) => mod.attachBoard(bus, { ...(entry.attach || {}), ...options }) : () => ({}),
        pins: mod?.PINS || null,
        parts: mod?.PARTS || null,
        attachPart: mod?.attachPart || null,
        options: entry.options || {},
    };
}

const CP_EXEC_FILE = 1;
const EXEC_FILE = '.mcp-exec.py';     // where exec puts its snippet on the drive
const PHASE_NAMES = ['uninit', 'init', 'idle', 'boot', 'code', 'repl', 'safe_mode', 'shutdown'];
const SUB_DEEP_SLEEP = 4;
const MAX_LOG = 1 << 20;

async function exists(p) { try { await access(p); return true; } catch { return false; } }

export async function findBuild(board, buildDir = process.env.CPWASM_BUILD_DIR || PORT_DIR) {
    for (const rel of BOARDS[board].wasm) {
        const p = path.resolve(buildDir, rel);
        if (await exists(p)) return p;
    }
    return null;
}

export class Simulator {
    /**
     * @param {object} o {board, drive (folder used as CIRCUITPY), wasmPath (optional)}
     */
    constructor({ board = 'adafruit_magtag_2.9_grayscale', drive, wasmPath = null, boardOptions = {}, network = null }) {
        if (!BOARDS[board]) throw new Error(`unknown board ${board}; known: ${Object.keys(BOARDS).join(', ')}`);
        this.board = board;
        this.drive = path.resolve(drive);
        this.wasmPath = wasmPath;
        this.boardOptions = boardOptions;   // e.g. MagTag {panel: 'il0373'}
        this.missingFiles = [];             // paths the program failed to open (ENOENT)
        // network: null (off, the default) or {allow: [...], deny: [...], caCerts} (D14)
        this.networkOptions = network;
        this.pose = new BoardPose();
        this.log = '';
        this._readPos = 0;
        this._timer = null;
        this._ex = null;
        this.devices = {};
        this.started = 0;
        this.pose.onChange(() => this._applyPose());
    }

    // ── lifecycle ──

    async start() {
        await mkdir(this.drive, { recursive: true });
        if (!this.wasmPath) this.wasmPath = await findBuild(this.board);
        if (!this.wasmPath) throw new Error(`no build found for ${this.board}: build it first (see ports/wasm/README) or pass wasm=`);
        this._module = await WebAssembly.compile(await readFile(this.wasmPath));
        await this._boot();
        this._loop();
        return this;
    }

    async _boot(keep = null) {
        const bus = new HardwareBus();
        // The network bridge (D14): off unless this run was launched with it on.
        const n = this.networkOptions;
        this.network = bus.attachNetwork(new NetworkBridge({
            enabled: Boolean(n),
            allow: n?.allow || [], deny: n?.deny || [],
            // backend: 'node' (default), 'relay' (n.relayUrl, as a browser page would), 'fetch' (HTTP only)
            backend: !n ? offlineBackend() : n.backend === 'relay' ? relayBackend(n.relayUrl) : n.backend === 'fetch' ? fetchBackend()
                : await nodeBackend({ caCerts: n.caCerts || null }),
            log: (line) => this._write(line + '\n'),
        }));
        if (!keep) this._write(n ? `[net] network on (allow: ${(n.allow || []).join(', ') || 'any public host'}${(n.deny || []).length ? '; deny: ' + n.deny.join(', ') : ''})\n` : '');
        const regions = [];
        // stdin/stdout belong to the MCP transport: give WASI a null input and
        // send anything it writes to stderr.
        const devNull = openSync(process.platform === 'win32' ? 'NUL' : '/dev/null', 'r');
        const wasi = new WASI({ version: 'preview1', preopens: { '/': this.drive }, returnOnExit: true,
            stdin: devNull, stdout: 2, stderr: 2 });
        // Files the program tried to open that don't exist (missingFiles), so a
        // test harness can tell which asset was missing.
        const wasiImports = wasi.getImportObject();
        const preview1 = wasiImports.wasi_snapshot_preview1;
        if (preview1?.path_open) {
            const realOpen = preview1.path_open;
            preview1.path_open = (fd, dirflags, pathPtr, pathLen, ...rest) => {
                const r = realOpen(fd, dirflags, pathPtr, pathLen, ...rest);
                if (r === 44 && this._ex) {
                    const p = new TextDecoder().decode(new Uint8Array(this._ex.memory.buffer, pathPtr, pathLen));
                    if (!this.missingFiles.includes(p)) this.missingFiles.push(p);
                }
                return r;
            };
        }
        const imports = {
            ...wasiImports,
            ffi: { request_frame: () => {}, notify: (t, pin, arg, data) => bus.notify(t, pin, arg, data) },
            hw: bus.imports(),
            port: {
                getCpuTemperature: () => 25000, getCpuVoltage: () => 3300,
                getMonotonicMs: () => Math.floor(performance.now()),
                registerPinListener: () => {}, unregisterPinListener: () => {},
            },
            memfs: { register: (pathPtr, pathLen, dataPtr, dataSize) => regions.push({ pathPtr, pathLen, dataPtr, dataSize }) },
            jsffi: new Proxy({}, { get: () => () => 0 }),
        };
        const instance = await WebAssembly.instantiate(this._module, imports);
        this._ex = instance.exports;
        try { wasi.initialize(instance); } catch { /* reactor without _initialize */ }
        this._ex.chassis_init();
        bus.setMemory(this._ex.memory);
        this._statePtr = 0;
        for (const r of regions) {
            const name = new TextDecoder().decode(new Uint8Array(this._ex.memory.buffer, r.pathPtr, r.pathLen));
            bus.attachRegion(name, r.dataPtr, r.dataSize);
            if (name === '/port/state') this._statePtr = r.dataPtr;
        }
        this.bus = bus;
        this.audio = bus.attachAudio(new AudioSink());      // no speaker: recorded (with a pitch estimate) for MCP
        bus.onAnnounce = (t) => this._write(t + '\n');
        this.devices = BOARDS[this.board].attach(bus, this.boardOptions) || {};
        if (keep?.panel && this.devices.panel) {          // e-paper keeps its image without power
            this.devices.panel.glass = keep.panel.glass;
            this.devices.panel.history = keep.panel.history;
            this.devices.panel.refreshCount = keep.panel.refreshCount;
        }
        this._txAddr = this._ex.cp_serial_tx_addr();
        this.started = performance.now();
        this._applyPose();
        this._frame();
        if (this._clockFromHost) this.setClockFromHost();   // a power cycle loses the time; set it again
    }

    /** Set the board's clock (rtc) from the computer's local time. */
    setClockFromHost() {
        const now = new Date();
        const localSeconds = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 1000);
        this._ex.wasm_rtc_set_unix?.(localSeconds);
        this._clockFromHost = true;
    }

    /** Power off and on: a fresh chip; device models restart, the e-paper image stays. */
    async powerCycle() {
        const keep = { panel: this.devices.panel };
        this._write('\n[sim] power cycle\n');
        await this._boot(keep);
    }

    /** The debugger, in a DEBUGGER=1 build (port/debugger.c): null otherwise. */
    get debug() {
        const ex = this._ex;
        if (!ex?.dbg_state) return null;
        const mem = () => ex.memory.buffer;
        const text = (n) => new TextDecoder().decode(new Uint8Array(mem(), ex.dbg_buf_addr(), n));
        const call = (f, s) => {
            // Pass a string through the input buffer area at the end of dbg_buf's neighbour: use a
            // fresh allocation in linear memory the port exposes for input (cp_input_buf_addr).
            const bytes = new TextEncoder().encode(s);
            const at = ex.cp_input_buf_addr();
            new Uint8Array(mem(), at, bytes.length).set(bytes);
            return f(at, bytes.length);
        };
        return {
            /** [{ file: '/code.py', line: 5 }, ...] */
            setBreakpoints: (list) => call(ex.dbg_set_breakpoints, list.map((b) => `${b.file}:${b.line}`).join('\n')),
            resume: (how = 'continue') => ex.dbg_resume({ continue: 0, over: 1, in: 2, out: 3 }[how] ?? 0),
            pause: () => ex.dbg_pause(),
            stopped: () => ex.dbg_stopped() === 1,
            state: () => JSON.parse(text(ex.dbg_state())),
            eval: (expr) => JSON.parse(text(call(ex.dbg_eval, expr))),
        };
    }

    close() {
        clearTimeout(this._timer);
        this._timer = null;
    }

    _loop() {
        this._frame();
        this._timer = setTimeout(() => this._loop(), 1);
    }

    _frame() {
        const now = performance.now();
        this.pose.tick(now);
        this.bus.tick(now);
        this._ex.chassis_frame(Math.floor(now * 1000), 8000);
        this._drain();
    }

    _applyPose() {
        if (this.devices.accel) this.devices.accel.setAcceleration(...this.pose.accelerometerG());
    }

    // ── serial ──

    _drain() {
        const view = new DataView(this._ex.memory.buffer);
        const bytes = new Uint8Array(this._ex.memory.buffer);
        const tx = this._txAddr, size = 4096 - 8;
        let r = view.getUint32(tx + 4, true);
        const w = view.getUint32(tx, true);
        if (r === w) return;
        const chunk = [];
        while (r !== w) { chunk.push(bytes[tx + 8 + r]); r = (r + 1) % size; }
        view.setUint32(tx + 4, r, true);
        this._txDecoder ??= new TextDecoder();
        this._write(this._txDecoder.decode(new Uint8Array(chunk), { stream: true }));   // UTF-8, possibly split
    }

    _write(text) {
        // Leave out the status-bar title escape and carriage returns.
        this.log += text.replace(/\x1b\][^\x1b]*\x1b\\/g, '').replace(/\r/g, '');
        if (this.log.length > MAX_LOG) {
            const cut = this.log.length - MAX_LOG;
            this.log = this.log.slice(cut);
            this._readPos = Math.max(0, this._readPos - cut);
        }
    }

    /** Console output since the last call (or everything with all=true). */
    readConsole({ all = false } = {}) {
        const text = all ? this.log : this.log.slice(this._readPos);
        this._readPos = this.log.length;
        return text;
    }

    /** Wait until fn() is true, the time runs out, or the console matches `pattern` after `from`. */
    async waitFor({ timeoutMs = 5000, pattern = null, from = this.log.length, until = null, minMs = 0 } = {}) {
        const start = performance.now(), end = start + timeoutMs;
        if (minMs) await new Promise((r) => setTimeout(r, minMs));   // let a just-started program begin
        while (performance.now() < end) {
            if (pattern && pattern.test(this.log.slice(from))) return true;
            if (until && until()) return true;
            await new Promise((r) => setTimeout(r, 10));
        }
        return false;
    }

    // ── running code ──

    _input(text) {
        const enc = new TextEncoder().encode(text);
        if (enc.length >= this._ex.cp_input_buf_size()) throw new Error('code too long for the input buffer');
        new Uint8Array(this._ex.memory.buffer, this._ex.cp_input_buf_addr(), enc.length).set(enc);
        return enc.length;
    }

    /** Run a file on the drive (default /code.py), as a board does at start. */
    runFile(file = '/code.py') {
        const r = this._ex.cp_exec(CP_EXEC_FILE, this._input(file));
        if (r === -1) throw new Error('busy: stop the running program first');
        if (r === -2) throw new Error(`could not compile ${file} (see the console)`);
        return r;
    }

    /** Run Python source as a program (the board must not be running code).
     *  The port's cp_exec() doesn't run strings yet (CP_EXEC_STRING returns
     *  -2), so the source goes into a file on the drive that is run as the
     *  program, then removed. */
    async execString(code) {
        if (this.state().phase === 'code') throw new Error('busy: stop the running program first');
        await this.writeDriveFile(EXEC_FILE, code);
        return this.runFile('/' + EXEC_FILE);
    }

    async cleanUpExec() {
        await rm(this.drivePath(EXEC_FILE), { force: true });
    }

    /** Ctrl-C: interrupt the program (also cancels a deep sleep). */
    interrupt() { this._ex.cp_ctrl_c(); }

    /** Ctrl-D: soft reboot. */
    softReboot() { this._ex.cp_ctrl_d(); }

    /** Type a line into the REPL (starting the REPL if needed). */
    replLine(line) {
        if (this.state().phase !== 'repl') this._ex.cp_start_repl();
        for (const b of new TextEncoder().encode(line + '\r')) this._ex.cp_serial_push(b);
    }

    // ── state ──

    state() {
        let phase = 'unknown', sub = 0;
        if (this._statePtr) {
            const v = new DataView(this._ex.memory.buffer, this._statePtr, 8);
            phase = PHASE_NAMES[v.getUint32(0, true)] || 'unknown';
            sub = v.getUint32(4, true);
        }
        const sleeping = phase === 'code' && sub === SUB_DEEP_SLEEP;
        let waitingFor = null;
        if (sleeping) {
            const key = 'Deep sleep (simulated) until: ';
            const i = this.log.lastIndexOf(key);
            if (i >= 0) waitingFor = this.log.slice(i + key.length).split('\n')[0];
        }
        const cp = this._ex.cp_state();     // 0 idle, 1 running, 2 REPL
        return {
            board: this.board,
            phase,
            running: cp === 1 && !sleeping,
            deepSleep: sleeping ? (waitingFor || true) : false,
            repl: cp === 2,
            uptimeS: Math.round((performance.now() - this.started) / 100) / 10,
        };
    }

    async writeDriveFile(rel, data) {
        const p = this.drivePath(rel);
        await mkdir(path.dirname(p), { recursive: true });
        await writeFile(p, data);
        return p;
    }

    /** A path on the drive, refusing anything outside it. */
    drivePath(rel) {
        const p = path.resolve(this.drive, String(rel).replace(/^\/+/, ''));
        if (p !== this.drive && !p.startsWith(this.drive + path.sep)) throw new Error(`outside the drive: ${rel}`);
        return p;
    }
}
