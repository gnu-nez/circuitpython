// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// mcp/simulator.mjs — a simulated board running in Node.js, with no browser:
// the CircuitPython WASM build (WASI), the hardware bus and the board's
// device models, the board's pose (orientation and movement), the serial
// console, the REPL, and power cycling.  The MCP server (server.mjs) drives
// one of these.  The drive (CIRCUITPY) is a folder on the host, seen as "/".

import { powerOnSnapshot, chipResetIfPending } from '../js/chip-reset.mjs';
import { readCustomBoard, attachCustomParts } from '../js/custom/board.mjs';
import { OscFilter } from '../js/osc.mjs';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { fatHost, placeDriveImage, driveCopiedNote, useLargeDrive } from '../js/fat-host.mjs';
import { makeDebugger } from '../js/debugger.mjs';
import { BleAir, BleRadio } from '../js/devices/ble.mjs';
import { readFile, mkdir, writeFile, access, rm, readdir } from 'node:fs/promises';
import { openSync } from 'node:fs';
import { bootBuild, serialDrain } from '../js/node-host.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HardwareBus } from '../js/bus.mjs';
import { BOARDS as REGISTRY } from '../js/boards/index.mjs';
import { BoardPose } from '../js/ui/pose.mjs';
import { NetworkBridge, nodeBackend, offlineBackend } from '../js/net/bridge.mjs';
import { forwardPort } from '../js/net/forward.mjs';
import { relayBackend } from '../js/net/relay-client.mjs';
import { fetchBackend } from '../js/net/fetch-http.mjs';
import { standinsBackend } from '../js/net/standins.mjs';
import { ConsoleLines } from '../js/console-lines.mjs';
import { AudioSink } from '../js/audio/sink.mjs';
import { frameBudget, FRAME_MS, SharesSaved } from '../js/speed.mjs';

export const PORT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Boards the server can run come from the shared registry (js/boards/index.mjs):
// where to find each build, and the module that attaches
// its devices.
export const BOARDS = {};
for (const entry of REGISTRY) {
    const mod = entry.module ? await import(pathToFileURL(path.join(PORT_DIR, entry.module)).href) : null;
    BOARDS[entry.id] = {
        title: `${entry.name} (${entry.chip}): ${entry.summary}`,
        wasm: entry.nodeWasm || entry.wasm,
        pageWasm: entry.wasm,           // the page's build (the generic board: the browser variant, with its display)
        // entry.attach: fixed settings for this board's parts (the Titano's screen size);
        // options: the choices a user can make (the MagTag's panel).
        attach: mod ? (bus, options) => mod.attachBoard(bus, { ...(entry.attach || {}), ...options }) : () => ({}),
        pins: mod?.PINS || null,
        parts: mod?.PARTS || null,
        attachPart: mod?.attachPart || null,
        audioGain: mod?.audioGain || null,
        options: entry.options || {},
        // The board's demos (name -> {title, files} under demoBase, or {source}) and the
        // libraries its programs need on the drive (drive path -> file in this port).
        demoBase: entry.demoBase || null,
        demos: entry.demos || {},
        libs: entry.libs || {},
    };
}

const CP_EXEC_FILE = 1;
const EXEC_FILE = '.mcp-exec.py';     // where exec puts its snippet on the drive
const PHASE_NAMES = ['uninit', 'init', 'idle', 'boot', 'code', 'repl', 'safe_mode', 'shutdown'];
const SUB_DEEP_SLEEP = 4;
const MAX_LOG = 1 << 20;

async function exists(p) { try { await access(p); return true; } catch { return false; } }

// page: the build the page runs (the generic board's browser variant, with its framebuffer display) rather than the one
// the tests run in Node (its standard variant).
export async function findBuild(board, buildDir = process.env.CPWASM_BUILD_DIR || PORT_DIR, { page = false } = {}) {
    for (const rel of page ? BOARDS[board].pageWasm : BOARDS[board].wasm) {
        const p = path.resolve(buildDir, rel);
        if (await exists(p)) return p;
    }
    return null;
}

export class Simulator {
    /** The Bluetooth LE air every simulator in this process is on (js/devices/ble.mjs). */
    static bleAir = new BleAir();

    /**
     * @param {object} o {board, drive (folder used as CIRCUITPY), wasmPath (optional)}
     */
    // custom: a custom board (js/custom/board.mjs: its JSON or the object), the base board with parts
    // wired to its pins; it decides the board.
    // For the test runner (sim_tests/run_py.mjs) too: board null (no board's devices: a test's own devices
    // module wires them), seed false (the drive isn't filled from its folder at power-on: stageFolders puts
    // what's wanted there), quiet (no notes of the simulator's own in the console), onOutput(text).
    constructor({ board = 'adafruit_magtag_2.9_grayscale', drive, wasmPath = null, boardOptions = {}, network = null, driveImage = null, custom = null,
        seed = true, quiet = false, attach = null, mac = null, memory = 'board', storage = 'board', safeModeWait = process.env.CPWASM_SAFE_MODE_WAIT !== '0',
        jspi = true }) {
        // jspi: false runs as a host without JSPI does (Node 22, Safari): where the VM can't pause, nothing suspends.
        // mac: this board's Wi-Fi radio MAC ("7c:df:a1:00:5e:02"), as each real board has its own; null: the per-port one
        // (modules/network_sim/wifi.py).  Two boards of one kind on the same air (ESP-NOW) need two.
        this.macOption = mac;
        this.attachDevices = attach;      // board null: async (bus) => devices, wired where a board's are (before the first frame)
        this.seed = seed;
        this.quiet = quiet;
        this.frames = 0;
        this.custom = null;
        this.customWarnings = [];
        if (custom) {
            const r = readCustomBoard(custom, { knownBases: Object.keys(BOARDS) });
            if (!r.ok) throw new Error(`the custom board isn't right:\n  ${r.errors.join('\n  ')}`);
            this.custom = r.board;
            this.customWarnings = r.warnings;
            board = r.board.base;
        }
        if (board !== null && !BOARDS[board]) throw new Error(`unknown board ${board}; known: ${Object.keys(BOARDS).join(', ')}`);
        this.board = board;
        this.drive = path.resolve(drive);
        this.driveImage = driveImage ? path.resolve(driveImage) : null;   // a FAT build's drive as an image file
        this.wasmPath = wasmPath;
        this.boardOptions = boardOptions;   // e.g. MagTag {panel: 'il0373'}
        this.missingFiles = [];             // paths the program failed to open (ENOENT)
        // network: null (off, the default) or {allow: [...], deny: [...], caCerts}
        this.networkOptions = network;
        this.pose = new BoardPose();
        this.log = '';
        this._osc = new OscFilter();        // (the escape sequences that aren't text, even in two pieces: js/osc.mjs)
        this.titles = [];                   // the status bar's titles as the console got them, the last 50
        // The console's writes: the host's own lines ([net] ..., announcements) after what the program has printed,
        // never inside a line of it (js/console-lines.mjs).
        this._lines = new ConsoleLines((text) => this._append(text), () => this._serial && this._drain());
        this._readPos = 0;
        this._timer = null;
        this._ex = null;
        // 'board': the board's memory (its real pool: the memory model); 'unlimited': none of its limits, not board-like,
        // for testing whether a program fails only for memory.
        if (!['board', 'unlimited'].includes(memory)) throw new Error(`memory: 'board' or 'unlimited', not ${memory}`);
        this._memory = memory;
        // 'board': the board's drive, as large as the real board's CIRCUITPY; 'large': a 32 MB one, more than any board
        // has, for testing what wouldn't fit (js/fat-host.mjs: LARGE_DRIVE_KB).  From power-on.
        if (!['board', 'large'].includes(storage)) throw new Error(`storage: 'board' or 'large', not ${storage}`);
        this._storage = storage;
        // The start-up window (safe mode): a board waits 1 s at each start, so a reset in it enters safe mode;
        // false skips it, for the tests (CPWASM_SAFE_MODE_WAIT=0, set by the sweep and the verification): not a board's.
        this._safeModeWait = !!safeModeWait;
        this._jspiOn = jspi !== false;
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
        this._offTheAir();                 // (a power cycle's board: its old radios off the realm's airs)
        const bus = new HardwareBus();
        if (this.macOption) bus.radioMac = Uint8Array.from(this.macOption.split(/[:-]/).map((x) => parseInt(x, 16)));
        bus.onLogic = (d) => this.onLogic?.(d);   // the program's logic-analyzer directives (the MCP server's)
        // The network bridge: off unless this run was launched with it on.
        const n = this.networkOptions;
        this.network?.withdrawMdns();     // (the board powered off: its mDNS services leave the LAN)
        this.network = bus.attachNetwork(new NetworkBridge({
            enabled: Boolean(n),
            allow: n?.allow || [], deny: n?.deny || [],
            // backend: 'node' (default), 'relay' (n.relayUrl, as a browser page would), 'fetch' (HTTP only),
            // 'standins' (the Learning Guides' web services, answered offline: js/net/standins.mjs)
            backend: !n ? offlineBackend() : n.backend === 'relay' ? relayBackend(n.relayUrl) : n.backend === 'fetch' ? fetchBackend()
                : n.backend === 'standins' ? standinsBackend({ log: (line) => this._lines.host(line + '\n'), guideFile: n.guideFile || null, ioFeedsExist: Boolean(n.ioFeedsExist) })
                : await nodeBackend({ caCerts: n.caCerts || null }),
            log: (line) => this._lines.host(line + '\n'),
        }));
        if (!keep && !this.quiet) this._write(n ? `[net] network on (allow: ${(n.allow || []).join(', ') || 'any public host'}${(n.deny || []).length ? '; deny: ' + n.deny.join(', ') : ''})\n` : '');
        // stdin/stdout belong to the MCP transport: give WASI a null input and
        // send anything it writes to stderr.  Files the program tried to open
        // that don't exist (missingFiles), so a harness can tell which asset
        // was missing.  The boot itself is js/node-host.mjs's (the test runner's too).
        const devNull = openSync(process.platform === 'win32' ? 'NUL' : '/dev/null', 'r');
        this._jspi?.cancel();             // a frame of the old instance suspended in a sleep mustn't resume
        this._inFrame = null;
        const { ex, regions, jspi } = await bootBuild(this._module, { root: this.drive, bus, jspi: this._jspiOn, onSuspendTick: () => this._drain(),
            wasiOptions: { returnOnExit: true, stdin: devNull, stdout: 2, stderr: 2 },
            onMissing: (p) => { if (!this.missingFiles.includes(p)) this.missingFiles.push(p); } });
        this._ex = ex;
        ex.cp_set_memory_unlimited?.(this._memory === 'unlimited' ? 1 : 0);   // the board's memory, or none of its limits
        ex.cp_set_safe_mode_wait?.(this._safeModeWait ? 1 : 0);   // (before the power-on image: a chip reset keeps it)
        this._serialQueue = [];            // a new board: nothing typed into the last one waits
        if (!this.seed) ex.cp_fat_set_seed?.(0);      // (before the first frame mounts the drive)
        if (this._storage === 'large' && ex.fat_image_addr) useLargeDrive(ex);     // (the drive's size: before it's loaded)
        this._loadDriveImage();            // a FAT build given an image: it's the drive (before the first frame mounts it)
        this._jspi = jspi;
        if (this.driveShared) ex.cp_drive_set_shared?.(1);    // the choice outlives power cycles
        this._statePtr = regions.get('/port/state') || 0;
        this._serial = serialDrain(ex);
        this.bus = bus;
        this.audio = bus.attachAudio(new AudioSink());      // no speaker: recorded (with a pitch estimate) for MCP
        bus.onAnnounce = this.quiet ? null : (t) => this._lines.host(t + '\n');
        this.devices = this.board ? BOARDS[this.board].attach(bus, keep?.efuse ? { ...this.boardOptions, efuse: keep.efuse } : this.boardOptions) || {} : (this.attachDevices ? (await this.attachDevices(bus)) || {} : {});
        if (this.board && BOARDS[this.board].audioGain) this.audio.routeGain = (route) => BOARDS[this.board].audioGain(this.devices, route);
        if (this.custom) {                                 // a custom board's parts, after the base board's own
            const a = attachCustomParts(bus, this.custom);
            this.devices.custom = a.devices;
            for (const w of a.warnings) if (!this.customWarnings.includes(w)) this.customWarnings.push(w);
        }
        // Bluetooth LE: every simulator in this process shares one air
        // (Simulator.bleAir), so boards running here hear each other.
        this.ble = new BleRadio().attach(bus);
        Simulator.bleAir.add(this.ble);
        if (keep?.panel && this.devices.panel) {          // e-paper keeps its image without power
            this.devices.panel.glass = keep.panel.glass;
            this.devices.panel.history = keep.panel.history;
            this.devices.panel.refreshCount = keep.panel.refreshCount;
        }
        this.started = performance.now();
        this._applyPose();
        this._powerOn = powerOnSnapshot(ex);       // the memory's power-on image, for a chip reset
        await this._frame();
        this._copyKeptDrive();             // an image of another size: its files onto the fresh drive (the first frame mounted it)
        if (this._clockFromHost) this.setClockFromHost();   // a power cycle loses the time; set it again
    }

    /** Set the board's clock (rtc) from the computer's local time. */
    setClockFromHost() {
        const now = new Date();
        const localSeconds = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 1000);
        this._ex.wasm_rtc_set_unix?.(localSeconds);
        this._clockFromHost = true;
    }

    /** Waits out the start-up window (simulated safe mode: a board waits 1 s at each start, so that a reset in it enters
     *  safe mode), so that a tool reports what the program did, not the window: a frame or two for the run asked for to
     *  reach its start, then until the window has closed (at most timeoutMs).  Nothing to wait for when it's skipped. */
    async startSettled(timeoutMs = 10000) {
        await this.waitFor({ timeoutMs: 40 });
        await this.waitFor({ timeoutMs, until: () => !this._ex?.cp_safe_mode_window_open?.() });
    }

    /** The board's memory ('board') or none of its limits ('unlimited', not board-like), from now on, and kept through
     *  a chip reset: as the page's memory select. */
    setMemory(memory) {
        if (!['board', 'unlimited'].includes(memory)) throw new Error(`memory: 'board' or 'unlimited', not ${memory}`);
        this._memory = memory;
        this._ex?.cp_set_memory_unlimited?.(memory === 'unlimited' ? 1 : 0);
    }

    /** The board's RESET button (as the page's Reset): a chip reset (the memory back to its power-on image, what
     *  the chip keeps kept, by its rule), then boot.py and the drive's code.py. */
    pressReset() {
        this._ex.cp_hard_reset();
    }

    /** Power off and on: a fresh chip; device models restart, the e-paper image stays. */
    async powerCycle() {
        const keep = { panel: this.devices.panel, efuse: this.devices.efuse };   // (eFuses: the chip's own)
        this._saveDriveImageSync();       // the drive survives the power cycle, as a board's flash does
        this._write('\n[sim] power cycle\n');
        await this._boot(keep);
    }

    /** Burns a key into one of the ESP32-S2's eFuse key blocks (js/devices/efuse.mjs): slot 0-5, purpose 'hmac' or
     *  'ds', key 32 bytes as hex; read-protected unless readProtect is false.  Then the board power-cycles, as a
     *  board does after espefuse.py, so board.EFUSE_KEY<slot> has it.  An eFuse can't be burned twice. */
    async setHardwareKey(slot, purpose, keyHex, { readProtect = true } = {}) {
        const efuse = this.devices.efuse;
        if (!efuse) throw new Error(`${this.board || 'this board'} has no eFuse key blocks (the MagTag's ESP32-S2 has)`);
        const hex = String(keyHex).replace(/^0x/, '');
        if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('key: 32 bytes as 64 hex digits');
        efuse.burn(slot, purpose, Uint8Array.from(hex.match(/../g).map((b) => parseInt(b, 16))), { readProtect });
        await this.powerCycle();
        return efuse.list();
    }

    /** The board's power: 'usb' (CircuitPython pretends to deep sleep: its messages, the reset reason kept)
     *  or 'battery' (it really sleeps: silent, reset_reason DEEP_SLEEP_ALARM after). */
    setPower(power) {
        this.power = power === 'battery' ? 'battery' : 'usb';
        this._ex?.wasm_set_power?.(this.power === 'usb' ? 1 : 0);
        return this.power;
    }

    /** The VM's share of each frame (us): 8000 is full speed (the board speed setting). */
    setBudget(us) { this.budgetUs = us; return us; }

    /** The sleep checks (port/vm_abort.c): each time.sleep() against the clock; null in an older build. */
    sleepReport(reset = false) {
        const f = this._ex?.wasm_sleep_report;
        if (!f) return null;
        const r = { count: f(0), early: f(1), late: f(2), worstEarlyMs: f(3), worstLateMs: f(4) };
        if (reset) f(99);
        return r;
    }

    /** Run a program and resolve with what it printed (the board must be idle). */
    async runForOutput(code, { timeoutMs = 30000 } = {}) {
        const from = this.log.length;
        await this.execString(code);
        await this.waitFor({ timeoutMs, minMs: 20, until: () => this.state().phase !== 'code' });
        return this.log.slice(from);
    }

    /** The board speed: 'full', 'board' (about the real chip), or a number of simple-loop iterations per second;
     *  the last two measured and adjusted (js/speed.mjs). */
    async setSpeed(speed) {
        const { FULL_BUDGET_US, realSpeed, calibrate } = await import('../js/speed.mjs');
        if (speed === 'full' || speed === undefined) { this.setBudget(FULL_BUDGET_US); this.speed = { mode: 'full' }; return this.speed; }
        const target = typeof speed === 'number' ? speed : realSpeed(this.board);
        if (!target) throw new Error(`no real board speed for ${this.board} (the generic board has none): give a number of loops per second`);
        const r = await calibrate({ run: (code) => this.runForOutput(code), setBudget: (us) => this.setBudget(us), target });
        this.speed = { mode: typeof speed === 'number' ? 'loops' : 'board', target, measured: r.measured, budgetUs: r.budgetUs };
        return this.speed;
    }

    /** The generic board's displayio framebuffer (RGB565), as { width, height, rgb(x, y), updates (frames drawn) };
     *  null without one. */
    framebuffer() {
        const ex = this._ex;
        if (!ex?.wasm_display_fb_addr) return null;
        const addr = ex.wasm_display_fb_addr(), width = ex.wasm_display_fb_width(), height = ex.wasm_display_fb_height();
        if (!addr || !width || !height) return null;
        const px = () => new Uint16Array(ex.memory.buffer, addr, width * height);
        return { width, height, updates: ex.wasm_display_frame_count?.() ?? null,
            rgb: (x, y) => { const v = px()[y * width + x]; return [((v >> 11) & 0x1F) << 3, ((v >> 5) & 0x3F) << 2, (v & 0x1F) << 3]; } };
    }

    /** The debugger, in a DEBUGGER=1 build (port/debugger.c; js/debugger.mjs): null otherwise. */
    get debug() {
        if (this._debug === undefined || this._debugEx !== this._ex) { this._debug = makeDebugger(this._ex); this._debugEx = this._ex; }
        return this._debug;
    }

    /** A port on this computer (127.0.0.1; 0: any free one) whose connections go to the board's port boardPort, as a
     *  browser on the board's network would reach it: the web workflow's pages in a real browser, or a program's own
     *  server.  Closed with the simulator.  Resolves with { hostPort, boardPort, url, close() }. */
    get forwards() { return this._forwards || []; }

    async forward({ hostPort = 0, boardPort = 80 } = {}) {
        const f = await forwardPort(() => this.network, { hostPort, boardPort, log: (line) => this._lines.host(line + '\n') });
        (this._forwards ||= []).push(f);
        return f;
    }

    close() {
        this.network?.withdrawMdns();
        for (const f of this._forwards || []) f.close();
        this._forwards = [];
        this._saveDriveImageSync();       // a drive image keeps what the board wrote
        this._closed = true;              // the loop stops (also after a frame in flight ends)
        clearTimeout(this._timer);
        this._timer = null;
        this._offTheAir();
    }

    // The board's radios off the process's airs (BLE, ESP-NOW, CAN), as a board switched off: the airs no longer keep
    // the board, nor deliver to it, and its connections end at the other end.
    _offTheAir() {
        if (this.ble) Simulator.bleAir.remove(this.ble);
        this.bus?.espnow?.close();
        this.bus?.canNode?.leave();
    }

    /** Stop (or restart) the frame loop: the caller runs frames itself with step(), as the test runner
     *  does, so what it sees after each frame is exactly as a frame left it. */
    pause(on = true) { this._paused = on; }
    /** One frame (the loop paused); a promise when it suspends (JSPI). */
    async step() { const r = this._frame(); if (r) await r; }

    _loop() {
        const next = () => { if (!this._closed) this._timer = setTimeout(() => this._loop(), 1); };
        if (this._paused) { next(); return; }
        const r = this._frame();
        if (r) r.then(next, next); else next();
    }

    // A frame; with JSPI (js/jspi.mjs) it can suspend inside, so it's a promise the loop
    // waits for, and no other frame starts meanwhile.
    _frame() {
        if (this._inFrame) return this._inFrame;
        const now = performance.now();
        this.pose.tick(now);
        this.bus.tick(now);
        // The board speed setting's share of this frame: by the time since the last one (js/speed.mjs).
        // (A coarse clock: a share it can't time saved up for a later frame, this one leaving the VM alone: js/speed.mjs.)
        this._shares ??= new SharesSaved();
        const budgetUs = this._shares.next(frameBudget(this.budgetUs || 8000, this._lastFrameMs === undefined ? FRAME_MS : now - this._lastFrameMs));
        this._lastFrameMs = now;
        if (this._serialQueue.length) this._pushSerial();     // serial input that didn't fit before
        if (budgetUs === null) return null;
        const r = this._ex.chassis_frame(Math.floor(now * 1000), budgetUs);   // less than 8000: the board speed setting
        if (r && typeof r.then === 'function') {
            this._inFrame = r.then((v) => { this._inFrame = null; this._afterFrame(v); }, (e) => { this._inFrame = null; throw e; });
            return this._inFrame;
        }
        this._afterFrame(r);
        return null;
    }

    _afterFrame(result = 0) {
        this.frames++;
        this._drain();
        // A chip reset the firmware asked for (js/chip-reset.mjs): the memory back to its power-on image, what the
        // chip keeps kept; then this run's own settings again, and code.py's end announced as a board's (if it's there).
        if (chipResetIfPending(this._ex, this._powerOn)) {
            this._ex.cp_set_memory_unlimited?.(this._memory === 'unlimited' ? 1 : 0);   // (a chip reset restores the power-on image, taken at boot: set again, for a change made since)
            this._ex.wasm_set_power?.(this.power === 'battery' ? 0 : 1);
            if (this.driveShared) this._ex.cp_drive_set_shared?.(1);
            this._announceEnd = existsSync(path.join(this.drive, 'code.py'));
        }
        // An error that nothing handled has stopped the board (port/main.c stop_board, review
        // finding R35): the build has printed it; it runs nothing more.
        if (((result >> 16) & 0xFF) === 5 && !this.stopped) {
            this.stopped = true;
            this._announceEnd = false;      // the program didn't end: no "Code done running."
            this._write("\n[sim] The board stopped: an error that nothing handles (above). It can't go on from here: launch the board again.\n");
        }
        // A program run as a board runs code.py has ended: what CircuitPython
        // prints then (not after a deep sleep starts, nor for exec's snippets),
        // printed by the build, so the board's own screen shows it too.
        if (this._announceEnd && this._ex.cp_state() === 0 && this.state().phase !== 'code') {
            this._announceEnd = false;
            this._ex.cp_announce_end();
            this._drain();
        }
    }

    _applyPose() {
        if (this.devices.accel) this.devices.accel.setAcceleration(...this.pose.accelerometerG());
    }

    // ── serial ──

    _drain() {
        const text = this._serial();
        if (text) this._write(text);
    }

    _write(text) { this._lines.write(text); }

    _append(text) {
        // The status bar's title and what a deep sleep waits for (port/port_step.c) come in escape sequences the
        // console doesn't show; carriage returns go too.
        const { text: shown, sequences } = this._osc.feed(text);
        for (const q of sequences) {
            if (q.startsWith('cpwasm;deep-sleep;')) this._sleepingFor = q.slice('cpwasm;deep-sleep;'.length);
            else if (q.startsWith('0;')) {
                this.titles.push(q.slice(2));
                if (this.titles.length > 50) this.titles.shift();
            }
        }
        const clean = shown.replace(/\r/g, '');
        this.log += clean;
        this.onOutput?.(clean);
        if (this.log.length > MAX_LOG) {
            const cut = this.log.length - MAX_LOG;
            this.log = this.log.slice(cut);
            this._readPos = Math.max(0, this._readPos - cut);
        }
    }

    /** Put folders on the FAT drive once it's mounted (the program's own folder and what it needs, for a
     *  drive that wasn't filled from its folder: seed false).  Paths on the drive are from `from`; a suite
     *  folder (one with an expected.txt), boards/, node_modules/ and hidden ones are left out. */
    stageFolders(dirs, { from = this.drive } = {}) {
        const fat = this.fat;
        if (!fat) return;
        const put = (dir) => {
            for (const e of readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) {
                    if (e.name === 'boards' || e.name === 'node_modules' || e.name.startsWith('.') || existsSync(path.join(p, 'expected.txt'))) continue;
                    put(p);
                } else if (e.isFile()) {
                    const r = fat.write('/' + path.relative(from, p).split(path.sep).join('/'), readFileSync(p));
                    if (r !== 0) throw new Error(`couldn't put ${p} on the FAT drive (FatFs ${r})`);
                }
            }
        };
        for (const d of dirs) put(path.resolve(from, d));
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
    runFile(file = '/code.py', { announceEnd = true } = {}) {
        const r = this._ex.cp_exec(CP_EXEC_FILE, this._input(file));
        if (r === -1) throw new Error('busy: stop the running program first');
        if (r === -3) throw new Error("the board has stopped (an error that nothing handles: see the console); launch it again");
        if (r === -2) throw new Error(`could not compile ${file} (see the console)`);
        this._announceEnd = announceEnd;
        return r;
    }

    /** Run Python source as a program (the board must not be running code).
     *  The port's cp_exec() doesn't run strings yet (CP_EXEC_STRING returns
     *  -2), so the source goes into a file on the drive that is run as the
     *  program, then removed. */
    async execString(code) {
        if (this.state().phase === 'code') throw new Error('busy: stop the running program first');
        await this.writeDriveFile(EXEC_FILE, code, { internal: true });   // the REPL's stand-in, not a USB write
        return this.runFile('/' + EXEC_FILE, { announceEnd: false });
    }

    async cleanUpExec() {
        await rm(this.drivePath(EXEC_FILE), { force: true });
    }

    /** Whether the board suspends where the VM can't pause (JSPI asked for, and the JavaScript engine has it). */
    get jspiActive() { return Boolean(this._jspi?.active); }

    /** Ctrl-C: interrupt the program (also cancels a deep sleep). */
    interrupt() { this._ex.cp_ctrl_c(); }

    /** Ctrl-D: soft reboot. */
    softReboot() { this._ex.cp_ctrl_d(); }

    /** Type a line into the REPL (starting the REPL if needed). */
    /** A line typed into the serial console, then Enter: a running program's
     *  input(), or the REPL (entered first if nothing runs). */
    sendLine(line) {
        if (this._ex.cp_state() === 0) this._ex.cp_start_repl();
        this.typeInput(line + '\r');
    }

    replLine(line) {
        if (this.state().phase !== 'repl') this._ex.cp_start_repl();
        this.typeInput(line + '\r');
    }

    /** Text for the board's serial input (UTF-8), in order.  It holds 4087 bytes: what doesn't
     *  fit waits and goes in at the next frames, as the board takes what's there (review finding
     *  R48: it was dropped, a long line's Enter with it). */
    typeInput(text) {
        for (const b of new TextEncoder().encode(text)) this._serialQueue.push(b);
        this._pushSerial();
    }

    _pushSerial() {
        const q = this._serialQueue;
        let n = 0;
        while (n < q.length && this._ex.cp_serial_push(q[n]) !== 0) n++;    // (a build whose push returns nothing took all)
        if (n) q.splice(0, n);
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
        if (sleeping) waitingFor = this._sleepingFor || null;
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

    /** Has the board's code the CIRCUITPY drive (boot.py remounted it writable), so the
     *  computer (MCP) may not write it, as on a board?  */
    codeHasDrive() { return this._ex?.cp_drive_code_writable?.() === 1; }

    // ── A FAT build's drive as an image file (driveImage: a path) ──
    // The image is the drive: loaded before the first frame mounts it (CircuitPython formats only a
    // blank one), the copy from the drive folder off; saved on request and when the board closes or
    // restarts.  A path that doesn't exist yet starts a fresh drive (filled from the folder once).

    _loadDriveImage() {
        this._keptDrive = null;
        if (!this.driveImage || !this._ex?.fat_image_addr) return;
        let bytes = null;
        try { bytes = readFileSync(this.driveImage); } catch { /* none yet: a fresh drive */ }
        if (!bytes) return;
        const ex = this._ex, size = ex.fat_image_size(), saves = ex.fat_saves_size?.() || 0;
        const placed = placeDriveImage(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), size, saves);
        if (!placed) throw new Error(`${this.driveImage} is ${bytes.length} bytes and no FAT drive, but this build's drive is ${size} (an image of whole 512-byte blocks, at most that, loads)`);
        ex.cp_fat_set_seed(0);
        if (placed.image) {
            new Uint8Array(ex.memory.buffer, ex.fat_image_addr(), size).set(placed.image);
        } else {
            // Its CIRCUITPY another size than this board's: a fresh drive (the board formats it), its saves partition as
            // it was, and its files copied on once the first frame has mounted it (_copyKeptDrive).
            if (placed.saves) new Uint8Array(ex.memory.buffer, ex.fat_image_addr() + size - saves, saves).set(placed.saves);
            this._keptDrive = { ...placed, to: size - saves };
        }
    }

    // A kept drive image's files onto the board's fresh drive, as a computer would copy them (directories first): what
    // didn't fit, said.
    _copyKeptDrive() {
        const k = this._keptDrive, fat = this.fat;
        if (!k || !fat) return;
        this._keptDrive = null;
        for (const d of k.dirs) fat.mkdir(d);
        const skipped = [];
        for (const f of k.files) if (fat.write(f.path, f.data) !== 0) { fat.remove(f.path); skipped.push(f.path); }
        this._lines.host(driveCopiedNote(k.from, k.to, skipped));
    }

    _saveDriveImageSync() {
        if (!this.driveImage || !this._ex?.fat_image_addr) return;
        try {
            this._ex.cp_fat_flush();
            mkdirSync(path.dirname(this.driveImage), { recursive: true });
            writeFileSync(this.driveImage, new Uint8Array(this._ex.memory.buffer, this._ex.fat_image_addr(), this._ex.fat_image_size()));
        } catch (e) { this._write?.(`\n[sim] couldn't save the drive image ${this.driveImage}: ${e.message}\n`); }
    }

    /** Save the drive as an image (a FAT build): to path, or the board's own driveImage. */
    async saveDriveImage(file = this.driveImage) {
        if (!this._ex?.fat_image_addr) throw new Error('this build has no FAT drive to save (a build from before 2026-11-12?)');
        if (!file) throw new Error('no path for the drive image');
        this._ex.cp_fat_flush();
        const img = new Uint8Array(this._ex.memory.buffer, this._ex.fat_image_addr(), this._ex.fat_image_size()).slice();
        await mkdir(path.dirname(path.resolve(file)), { recursive: true });
        await writeFile(file, img);
        return { path: file, bytes: img.length };
    }

    /** Copy every file on the drive into a folder (a FAT build): what the computer would copy off it. */
    async exportDrive(folder) {
        if (!this.fat) throw new Error('this build has no FAT drive to export');
        const out = [];
        for (const f of this.fat.walk()) {
            if (/\/\.(fseventsd|Trashes|Trash-1000|metadata_never_index)\b/.test(f.path)) continue;   // the drive's own markers
            const dest = path.join(folder, ...f.path.split('/').filter(Boolean));
            await mkdir(path.dirname(dest), { recursive: true });
            await writeFile(dest, this.fat.read(f.path));
            out.push(f.path);
        }
        return out;
    }

    /** The FAT drive's host access (js/fat-host.mjs), or null (a build from before the FAT drive). */
    get fat() {
        if (this._fatFor !== this._ex) { this._fat = this._ex ? fatHost(this._ex, this._ex.memory) : null; this._fatFor = this._ex; }
        return this._fat;
    }
    // A path on the drive, refusing anything outside it (drivePath's check), as CircuitPython names it.
    _fatPath(rel) { this.drivePath(rel); return '/' + String(rel).replace(/^\/+/, ''); }

    /** The SD card's folder or image (/.sdcard, /.sdcard.img): the host's, not CIRCUITPY's (the card is filled from
     *  it: port/sim_card.c), in a FAT build too. */
    _onCard(rel) { return /^\/*\.sdcard(\.img$|\/|$)/.test(String(rel)); }

    /** A drive file's bytes (Buffer): the FAT drive's own in a FAT build (what the board sees,
     *  its code's writes too), else the drive folder's. */
    async readDrive(rel) {
        if (this.fat && !this._onCard(rel)) {
            const b = this.fat.read(this._fatPath(rel));
            if (b === null) throw new Error(`no such file on CIRCUITPY: ${rel}`);
            return Buffer.from(b);
        }
        return readFile(this.drivePath(rel));
    }

    /** A drive directory's names (directories with a trailing /). */
    async listDrive(rel = '/') {
        if (this.fat && !this._onCard(rel)) {
            const e = this.fat.list(this._fatPath(rel));
            if (e === null) throw new Error(`no such directory on CIRCUITPY: ${rel}`);
            return e.map((x) => (x.dir ? `${x.name}/` : x.name)).sort();
        }
        const entries = await readdir(this.drivePath(rel), { withFileTypes: true });
        return entries.map((x) => (x.isDirectory() ? `${x.name}/` : x.name)).sort();
    }

    /** Remove a drive file (from the FAT drive too, in a FAT build). */
    async removeDrive(rel) {
        const card = this._onCard(rel);
        if (this.fat && !card) {
            const r = this.fat.remove(this._fatPath(rel));
            if (r !== 0 && r !== 4) throw new Error(`couldn't remove ${rel} from CIRCUITPY (FatFs ${r})`);
        }
        await rm(this.drivePath(rel), { force: Boolean(this.fat) && !card, recursive: card });
    }

    async writeDriveFile(rel, data, { internal = false } = {}) {
        const card = this._onCard(rel);
        if (!internal && !card && this.codeHasDrive()) throw new Error("CIRCUITPY is read-only to the computer now: the board's boot.py gave the drive to its code (storage.remount(\"/\", readonly=False)), as on a real board. Restart the board so its boot.py leaves the drive to the computer (for example by holding the button its boot.py checks), then write.");
        const p = this.drivePath(rel);
        await mkdir(path.dirname(p), { recursive: true });
        await writeFile(p, data);
        // A FAT build: onto the drive itself too, so the running board sees it (the folder stays
        // the computer's copy, from which the drive is filled at each boot).
        if (this.fat && !card) {
            const r = this.fat.write(this._fatPath(rel), typeof data === 'string' ? data : new Uint8Array(data));
            if (r !== 0) throw new Error(`couldn't write ${rel} on CIRCUITPY (FatFs ${r}${r === 7 ? ': the drive is full' : ''})`);
        }
        return p;
    }

    /** Share CIRCUITPY (true: code and the computer both may write it at any time, not like a
     *  board) or not (false, the default: as on a board with USB). */
    setDriveShared(on) {
        this.driveShared = Boolean(on);
        this._ex?.cp_drive_set_shared?.(this.driveShared ? 1 : 0);
    }

    /** A path on the drive, refusing anything outside it. */
    drivePath(rel) {
        const p = path.resolve(this.drive, String(rel).replace(/^\/+/, ''));
        if (p !== this.drive && !p.startsWith(this.drive + path.sep)) throw new Error(`outside the drive: ${rel}`);
        return p;
    }
}
