#!/usr/bin/env node
// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// mcp/server.mjs — an MCP server (stdio) for the CircuitPython WASM
// simulator.  It runs a simulated board in this process (no browser) and
// gives an AI assistant the same controls a person has on magtag.html:
// files on the drive, running code, the console and REPL, the buttons, the
// board's pose (orientation and movement), sensors, the display as an image,
// and every pin's live level.
//
// It's a separate program and does nothing unless an MCP client starts it:
//   claude mcp add circuitpython-wasm -- node /path/to/ports/wasm/mcp/server.mjs
// Keep it in step with the page: see mcp/README.md, "Feature parity".

import { readCustomBoard } from '../js/custom/board.mjs';
import { standIn, assetsMentioned } from '../js/standins.mjs';
import { importsOf, missingLibraries, installLibraries } from '../js/libinstall.mjs';
import { McpServer, inputRequired, acceptedContent, CLIENT_CAPABILITIES_META_KEY } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { readdir, readFile, writeFile, stat, cp, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Simulator, BOARDS, PORT_DIR, findBuild } from './simulator.mjs';
import { NAMED, LABELS } from '../js/ui/pose.mjs';
import { linkIr } from '../js/devices/ir.mjs';
import { encodePng, PANEL_PALETTES } from './png.mjs';
import { LogicRecorder } from '../js/analyzer/recorder.mjs';
import { applyToRecorder, parseFilter } from '../js/analyzer/directives.mjs';
import { wiringFor } from '../js/ui/wiring-view.mjs';

const VERSION = '0.1.0';

// The network: the user opts in when configuring the
// server; the assistant can then turn it on per launch, within these limits.
//   --network=allow  (or CPWASM_NETWORK=allow)   default: forbidden
//   --network=ask    the user is asked at each online launch (MCP elicitation),
//                    if the client can ask; otherwise online launches are refused
//   --allow=a.com,*.b.com:443  --deny=...        (or CPWASM_NETWORK_ALLOW / _DENY)
const argv = process.argv.slice(2);
const flag = (name) => { const a = argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=').slice(1).join('=') : undefined; };
const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
const NETWORK_MODE = flag('network') ?? process.env.CPWASM_NETWORK ?? 'forbid';
const NETWORK_POLICY = {
    allowed: NETWORK_MODE === 'allow' || NETWORK_MODE === 'ask',
    ask: NETWORK_MODE === 'ask',
    allow: list(flag('allow') ?? process.env.CPWASM_NETWORK_ALLOW),
    deny: list(flag('deny') ?? process.env.CPWASM_NETWORK_DENY),
};
// A port on this computer for each online board's web workflow (or a program's own server), so the user can open it
// in a real browser: --forward=HOSTPORT[:BOARDPORT] (BOARDPORT 80 if left out; or CPWASM_FORWARD).  127.0.0.1 only.
// Each online board gets one: HOSTPORT for the first, the next free port after it for the others.  Off by default.
const FORWARD = (() => {
    const v = flag('forward') ?? process.env.CPWASM_FORWARD;
    if (!v) return null;
    const [host, board] = v.split(':').map(Number);
    return Number.isInteger(host) ? { host, board: Number.isInteger(board) ? board : 80 } : null;
})();
const DEMOS_DIR = path.join(PORT_DIR, 'boards/adafruit_magtag_2.9_grayscale/demos');
let sim = null;                 // the board the tools act on: the one launched or selected last, or the one a tool's target names
const sims = new Map();         // every running board, by its launch name
// A temporary drive this server made for a board launched without `drive` (by the launch name): removed when that board
// stops or is replaced, and when the server exits (a client ends it with SIGTERM, or closes its input).  A folder the
// user named as `drive` is theirs and never removed.  (Every launch without one used to leave its folder in the temp
// directory: found 2026-11-28, 52 left folders on a disk with 3.1 GB free.)
const tempDrives = new Map();
function dropTempDrive(name) {
    const d = tempDrives.get(name);
    if (d) { try { rmSync(d, { recursive: true, force: true }); } catch { /* (gone already) */ } tempDrives.delete(name); }
}
process.on('exit', () => { for (const name of [...tempDrives.keys()]) dropTempDrive(name); });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
// The tools a board on a browser page answers (attach_page, mcp/page-bridge.mjs).
const PAGE_TOOLS = new Set(['state', 'console', 'run_file', 'exec', 'send_line', 'stop', 'list_files', 'read_file', 'write_file', 'button', 'display', 'wait']);
let pageBridge = null;
let current = null;             // the selected board's name
const irLinks = new Map();      // name -> unlink, for boards whose IR is shared (link_ir)

const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });
function need() {
    if (!sim) throw new Error('no board is running: call launch first');
    return sim;
}
async function guarded(fn) {
    try { return await fn(); } catch (e) { return fail(String(e.message || e)); }
}
function poseInfo() {
    const p = need().pose;
    const g = p.accelerometerG();
    return { orientation: p.nearestNamed(), label: LABELS[p.nearestNamed()], angles: { pitch: p.angles()[0], yaw: p.angles()[1], roll: p.angles()[2] },
        position_cm: p.position.map((v) => +v.toFixed(2)), accelerometer_ms2: g.map((v) => +(v * 9.80665).toFixed(2)) };
}
function devicesInfo() {
    const d = need().devices;
    const out = {};
    if (d.panel) out.display = { kind: `${d.panel.kind} e-paper 296x128, 4 grays`, refreshes: d.panel.refreshCount, busy: Boolean(d.panel._busyUntil), detected: d.panel.detectedBy };
    if (d.accel) out.accelerometer = { kind: 'LIS3DH at I2C 0x19, INT1 -> GPIO9', reading_g: d.accel.accelG.map((v) => +v.toFixed(3)), int1: d.accel.int1Level };
    if (d.buttons) out.buttons = Object.fromEntries(Object.entries(d.buttons).map(([k, b]) => [k, b.pressed ? 'pressed' : 'released']));
    if (d.pixels) out.neopixels = { powered: d.pixels.powered, colors: d.pixels.shown() };
    if (d.led) out.led = d.led.on ? 'on' : 'off';
    if (d.light) out.light = { brightness: d.light.brightness, volts: +d.light.volts.toFixed(3) };
    if (d.battery) out.battery = { volts: d.battery.batteryVolts, pin_volts: +d.battery.volts.toFixed(3) };
    if (d.thermistor) out.temperature = { celsius: d.thermistor.celsius, pin_volts: +d.thermistor.volts.toFixed(3) };
    if (d.slideSwitch) out.switch = d.slideSwitch.position;
    if (d.microphone) out.sound = { level: d.microphone.level };
    if (need().audio?.history.length) out.audio = need().audio.status();
    if (d.irLed?.sent.length) out.ir_sent = d.irLed.sent.slice(-5);
    if (d.crickit) out.crickit = d.crickit.outputs();
    if (d.touch) out.touch = Object.fromEntries(Object.entries(d.touch).map(([k, p]) => [k, p.touched]));
    // The USB host port's devices (the Fruit Jam's): what's plugged in and what each is doing.
    if (d.keyboard || d.mouse || d.usbMicrophone || d.usbBulk) {
        out.usb = {};
        if (d.keyboard) out.usb.keyboard = { keys_held: d.keyboard.held.length, reports_waiting: d.keyboard.reports.length };
        if (d.mouse) out.usb.mouse = { reports_sent: d.mouse.reports, buttons: d.mouse.buttons };
        if (d.usbMicrophone) out.usb.microphone = { streaming: d.usbMicrophone.streaming, rate: d.usbMicrophone.rate, packets: d.usbMicrophone.packets };
        if (d.usbBulk) out.usb.bulk_device = { running: d.usbBulk.running, halted: d.usbBulk.halted, bytes_sent: d.usbBulk.sent };
    }
    return out;
}

// The tools, recorded once by the registrations below and registered on each server that serveStdio or the HTTP handler
// makes (MCP SDK v2: a server per connection, or per request, so that one process serves clients of both protocol eras,
// 2025's and 2026-07-28's).  The boards and the rest of the state are this module's, shared by all of them.
const toolDefs = [];
const server = { registerTool: (name, def, handler) => { toolDefs.push([name, def, handler]); } };
function createServer() {
    const s = new McpServer({ name: 'circuitpython-wasm', version: VERSION });
    // (Each handler also gets its connection's server: on 2025's protocol the client's capabilities are there.)
    for (const [name, def, handler] of toolDefs) s.registerTool(name, def, (args, ctx) => handler(args, ctx, s));
    return s;
}
// More than one board: every tool but launch takes an optional target (a
// running board's launch name); without it, a tool acts on the selected one.
{
    const register = server.registerTool.bind(server);
    server.registerTool = (name, def, handler) => {
        if (['launch', 'boards', 'running', 'select', 'close'].includes(name)) return register(name, def, handler);
        // (MCP SDK v2: each tool's schema a z.object, so the target is added with extend, not spread into a raw shape.)
        const inputSchema = (def.inputSchema ?? z.object({})).extend({ target: z.string().optional().describe('which running board (its launch name); default: the selected one') });
        return register(name, { ...def, inputSchema }, async (args, extra) => {
            const s = args?.target ? sims.get(args.target) : sim;
            if (args?.target && !s) return fail(`no running board named ${args.target} (running: ${[...sims.keys()].join(', ') || 'none'})`);
            // A board on a browser page (attach_page) answers the tools in PAGE_TOOLS.
            if (s?.isPage && !PAGE_TOOLS.has(name)) return fail(`${name} isn't available for a board on a page (attach_page); these are: ${[...PAGE_TOOLS].join(', ')}`);
            if (!args?.target) return handler(args, extra);
            const prev = sim;
            sim = s;
            try { return await handler(args, extra); } finally { sim = prev; }
        });
    };
}

server.registerTool('boards', {
    title: 'List simulated boards',
    description: 'The boards this server can run, and whether each one is built.',
    inputSchema: z.object({}),
}, async () => guarded(async () => {
    const out = [];
    for (const [id, b] of Object.entries(BOARDS)) out.push({ board: id, title: b.title, build: await findBuild(id, undefined, { page: true }) || await findBuild(id) });
    let demos = [];
    try { demos = await readdir(DEMOS_DIR); } catch { /* none */ }
    for (const o of out) o.demos = Object.keys(BOARDS[o.board].demos || {});
    return text({ boards: out, magtag_demos: demos.filter((d) => !d.includes('.')) });
}));

// A board's demo onto the drive: its files (under the board's demoBase), or its source as code.py.
async function installDemo(boardId, name, dir) {
    const b = BOARDS[boardId];
    const d = b.demos?.[name];
    if (!d) throw new Error(`no demo ${name} for ${boardId} (its demos: ${Object.keys(b.demos || {}).join(', ') || 'none'})`);
    if (d.source) { await writeFile(path.join(dir, 'code.py'), d.source); return ['code.py']; }
    for (const f of d.files) {
        await mkdir(path.dirname(path.join(dir, f)), { recursive: true });
        await cp(path.join(PORT_DIR, b.demoBase, name, f), path.join(dir, f), { recursive: true });
    }
    return d.files;
}
// The library installer (js/libinstall.mjs): the bundle's libraries code.py imports that the board hasn't built in
// (its build's modules.json, beside the firmware) and the drive hasn't, from libraries/ (tools/make_library_index.py):
// reported always; installed into /lib when asked (nothing there replaced).  Silent when either list is missing.
async function libraryCheck(sim, install) {
    let index, mods, src;
    try { index = JSON.parse(await readFile(path.join(PORT_DIR, 'libraries/index.json'), 'utf8')); } catch { return {}; }
    try { mods = JSON.parse(await readFile(path.join(path.dirname(sim.wasmPath), 'modules.json'), 'utf8')); } catch { return {}; }
    try { src = (await sim.readDrive('code.py')).toString(); } catch { return {}; }
    const driveHas = async (n) => {
        for (const r of [`lib/${n}.mpy`, `lib/${n}.py`, `lib/${n}/__init__.mpy`, `lib/${n}/__init__.py`, `${n}.py`]) {
            try { await sim.readDrive(r); return true; } catch { /* not this one */ }
        }
        return false;
    };
    const { install: needed, notInBundle } = await missingLibraries(importsOf(src), index,
        { boardHas: new Set([...mods.builtin, ...mods.frozen]), driveHas });
    const report = notInBundle.length ? { libraries_not_in_bundle: notInBundle } : {};
    if (!needed.length) return report;
    if (!install) return { ...report, libraries_needed: needed, libraries_hint: 'install_libraries=true installs them into /lib' };
    const r = await installLibraries(needed, index, {
        fetchFile: (f) => readFile(path.join(PORT_DIR, 'libraries', f)),
        readFile: async (p) => { try { return await sim.readDrive(p.replace(/^\/+/, '')); } catch { return null; } },
        writeFile: (p, b) => sim.writeDriveFile(p.replace(/^\/+/, ''), b, { internal: true }) });
    return { ...report, libraries_installed: needed, libraries_files_written: r.written.length, libraries_kept: r.kept.length ? r.kept : undefined };
}

// The libraries a board's programs need (its registry entry's libs), where the drive has none:
// a copy the user put there stays.
async function installLibs(boardId, dir) {
    const done = [];
    for (const [dest, src] of Object.entries(BOARDS[boardId].libs || {})) {
        const to = path.join(dir, dest);
        try { await stat(to); continue; } catch { /* not there: install it */ }
        await mkdir(path.dirname(to), { recursive: true });
        await cp(path.join(PORT_DIR, src), to);
        done.push(dest);
    }
    return done;
}

server.registerTool('launch', {
    title: 'Start a simulated board',
    description: 'Power on a simulated board with a drive (CIRCUITPY) folder and run its code.py. Several can run at once: each has a name '
        + '(default "board"; launching a name again replaces that board), the last launched is selected, and every other tool takes target=<name>. '
        + 'Boards running here share the air: Bluetooth LE (_bleio) and LoRa/RFM69 radios hear each other; link_ir shares IR. '
        + 'Give `code` to write code.py, or `demo` (one of the board\'s demos: see boards) to copy a demo onto the drive. '
        + 'The libraries the board\'s programs need (the Unicorns\' galactic_unicorn) are put in lib/ unless the drive has them (libs=false: never). '
        + 'Without `drive`, a new temporary folder is used, removed when the board stops or the server exits (name a `drive` to keep its files).',
    inputSchema: z.object({
            name: z.string().regex(/^[\w-]{1,32}$/).default('board').describe('a name for this running board (target=<name> in the other tools)'),
            board: z.enum(Object.keys(BOARDS)).default('adafruit_magtag_2.9_grayscale'),
            drive: z.string().optional().describe('folder on this computer to use as CIRCUITPY'),
            code: z.string().optional().describe('source for code.py'),
            demo: z.string().optional().describe("one of the board's demos (boards lists them)"),
            libs: z.boolean().default(true).describe("put the board's libraries (e.g. lib/galactic_unicorn.py) on the drive where it has none"),
            shared_drive: z.boolean().default(false).describe('false (default): CIRCUITPY as on a board, read-only to code unless boot.py remounts it, and then read-only to this server; true: code and this server both may write it at any time, NOT like a board (a program that saves files may then fail on a real one)'),
            run: z.boolean().default(true).describe('run code.py after power-on'),
            wasm: z.string().optional().describe('path to a circuitpython.wasm build'),
            custom_board: z.union([z.string(), z.record(z.any())]).optional().describe('a custom board: a base board with parts wired to its pins (js/custom/board.mjs: {format: "cpwasm-custom-board/1", name, base, parts: [{type, pins, options, address, i2c}]}), as an object, its JSON, or a .json file\'s path; it decides the board (its base), and the result lists its parts and any warnings'),
            install_libraries: z.boolean().default(false).describe("the libraries code.py imports that the board hasn't built in and the drive's /lib hasn't are always reported (libraries_needed); true installs them into /lib from the Adafruit bundle as .mpy, as the page's Install does (as circup would; nothing already in /lib is replaced)"),
            standins: z.boolean().default(false).describe('make up stand-in files (placeholders: a bitmap, a sound, a font) for those code.py names that the drive lacks, as a guide often expects files its download doesn\'t include; the result lists them'),
            drive_image: z.string().optional().describe('CIRCUITPY (a FAT drive, as on a board) as an image file on this computer: loaded if it exists (then it is the drive: the drive folder is not copied in), made otherwise; saved when the board closes or power-cycles, and with the drive tool'),
            panel: z.enum(['ssd1680', 'il0373']).default('ssd1680').describe('MagTag: ssd1680 (2025 edition) or il0373 (original)'),
            clock: z.enum(['board', 'host']).default('board').describe("board: the clock starts at 2000-01-01, as on a board whose time isn't set; host: set it from this computer's local time"),
            power: z.enum(['usb', 'battery']).default('usb').describe("usb (default: CircuitPython only pretends to deep sleep, with its messages) or battery (it really sleeps: silent, and reset_reason is DEEP_SLEEP_ALARM after)"),
            speed: z.union([z.enum(['full', 'board']), z.number().int().min(1000).max(10000000)]).default('full').describe("full (default: as fast as this computer runs it), board (about the real board's speed: for code whose timing depends on the chip being slow), or a number of simple loop iterations per second"),
            network: z.enum(['offline', 'online']).default('offline').describe('online: the board can reach the network, within the limits the user set when starting this server (--network=allow, --allow, --deny); offline (default): no network'),
            memory: z.enum(['board', 'unlimited']).default('board').describe("board (default): the board's memory, its real RAM as CircuitPython leaves it, so a program that needs more raises MemoryError as on the board; unlimited: no memory limits, which no board has (not board-like: for testing whether a program fails only for memory)"),
            storage: z.enum(['board', 'large']).default('board').describe("board (default): CIRCUITPY as large as the real board's (960 KB on the MagTag, 13 MB on the Fruit Jam), so a file too large for it doesn't fit, as on the board; large: a 32 MB drive, larger than any of these boards has (not board-like: for testing what wouldn't fit). A drive_image of another size has its files copied onto the drive (what doesn't fit is listed)."),
        }),
}, async ({ name, board, drive, code, demo, libs, shared_drive, run, wasm, panel, clock, power, speed, network, memory, storage, drive_image, standins, custom_board, install_libraries }, ctx, srv) => guarded(async () => {
    if (network === 'online' && !NETWORK_POLICY.allowed) {
        throw new Error('The network is off for this server. The user can allow it by starting the server with --network=allow (or --network=ask, to be asked each time), optionally with --allow=host,... / --deny=host,..., or CPWASM_NETWORK=allow.');
    }
    if (network === 'online' && NETWORK_POLICY.ask) {
        // The ask mode (--network=ask): the user decides, through their MCP client.
        const limits = `allow: ${NETWORK_POLICY.allow.join(', ') || 'any public host'}${NETWORK_POLICY.deny.length ? '; deny: ' + NETWORK_POLICY.deny.join(', ') : ''}`;
        // MCP SDK v2: the question as an input_required answer; the client asks the user and calls again with the answer
        // (its re-entry starts here, before anything is done).  On 2025's protocol the SDK's shim asks by a request to the
        // client instead.  Whether the client can ask: on 2026-07-28 its request says (envelope); before, its connection.
        const caps = ctx.mcpReq.envelope ? ctx.mcpReq.envelope[CLIENT_CAPABILITIES_META_KEY] : srv?.server?.getClientCapabilities();
        if (!caps?.elicitation) throw new Error(`This server asks the user before going online, but this MCP client can't ask. The user can start the server with --network=allow instead.`);
        const allowSchema = z.object({ allow: z.boolean().meta({ title: 'Allow network access for this run' }) });
        const answer = acceptedContent(ctx.mcpReq.inputResponses, 'network', allowSchema);
        if (answer === undefined && !ctx.mcpReq.inputResponses?.network) {
            return inputRequired({ inputRequests: { network: inputRequired.elicit({
                message: `The assistant wants to start the simulated ${board} with network access (${limits}). Private addresses stay blocked unless listed. Allow it for this run?`,
                requestedSchema: allowSchema,
            }) } });
        }
        if (answer?.allow !== true) throw new Error('The user did not allow network access for this run.');
    }
    if (sims.has(name)) { irLinks.get(name)?.(); irLinks.delete(name); sims.get(name).close(); sims.delete(name); }
    dropTempDrive(name);
    // A custom board: its file read if it's a path; checked; its base is the board.
    let custom = custom_board ?? null;
    if (typeof custom === 'string' && /\.json$/i.test(custom.trim())) custom = await (await import('node:fs/promises')).readFile(custom.trim(), 'utf8');
    if (custom) {
        const r = readCustomBoard(custom, { knownBases: Object.keys(BOARDS) });
        if (!r.ok) throw new Error(`the custom board isn't right:\n  ${r.errors.join('\n  ')}`);
        board = r.board.base;
    }
    const dir = drive || await mkdtemp(path.join(os.tmpdir(), 'cpwasm-drive-'));
    if (!drive) tempDrives.set(name, dir);
    // (The Fruit Jam's microSD slot: a card in it when the drive folder has one, its /.sdcard folder or image.)
    const boardOptions = board === 'adafruit_magtag_2.9_grayscale' ? { panel }
        : board === 'adafruit_fruit_jam' ? { sdcard: existsSync(path.join(dir, '.sdcard')) || existsSync(path.join(dir, '.sdcard.img')) } : {};
    // The page's build where it's there (the generic board: the browser variant, with its display), else the Node one.
    const build = wasm || await findBuild(board, undefined, { page: true }) || null;
    sim = new Simulator({ board, drive: dir, wasmPath: build, driveImage: drive_image || null, boardOptions,
        network: network === 'online' ? { allow: NETWORK_POLICY.allow, deny: NETWORK_POLICY.deny } : null, custom, memory, storage });
    const s0 = sim;
    s0.onLogic = (d) => logicDirective(s0, d);   // the program's # logic: directives
    // The demo's files and the libraries go in the drive folder before the board starts: a FAT
    // drive is filled from the folder at power-on (later writes go through writeDriveFile).
    const demoFiles = demo ? await installDemo(board, demo, dir) : [];
    const libsInstalled = libs ? await installLibs(board, dir) : [];
    await sim.start();
    if (shared_drive) sim.setDriveShared(true);
    sims.set(name, sim);
    current = name;
    if (clock === 'host') sim.setClockFromHost();
    sim.setPower(power);
    if (speed !== 'full') await sim.setSpeed(speed);
    if (demo && !BOARDS[board].demos?.[demo]) throw new Error(`no demo ${demo} for ${board} (its demos: ${Object.keys(BOARDS[board].demos || {}).join(', ') || 'none'})`);
    if (code !== undefined) await sim.writeDriveFile('code.py', code);
    // standins: placeholders for the fonts, images and sounds code.py names but the drive lacks.
    const standinsMade = [];
    if (standins) {
        const STANDIN_DISPLAY = { 'adafruit_magtag_2.9_grayscale': { width: 296, height: 128 }, adafruit_pyportal: { width: 320, height: 240 }, adafruit_pyportal_titano: { width: 480, height: 320 } };
        let src = '';
        try { src = (await sim.readDrive('code.py')).toString(); } catch { /* no code.py */ }
        for (const name of assetsMentioned(src)) {
            const rel = name.replace(/^\/+/, '');
            try { await sim.readDrive(rel); continue; } catch { /* missing: make one */ }
            const data = standIn(name, STANDIN_DISPLAY[board] || {});
            if (data) { await sim.writeDriveFile(rel, data, { internal: true }); standinsMade.push('/' + rel); }
        }
    }
    // The user's forwarded port (--forward), for an online board: its web workflow in a real browser.
    let forwarded;
    if (FORWARD && network === 'online') {
        for (let p = FORWARD.host; p < FORWARD.host + 20 && !forwarded; p++) {
            try { forwarded = await sim.forward({ hostPort: p, boardPort: FORWARD.board }); } catch { /* in use: the next */ }
        }
    }
    const libraryReport = await libraryCheck(sim, install_libraries);
    let started = false;
    if (run) {
        try { await stat(sim.drivePath('code.py')); sim.runFile('/code.py'); started = true; } catch { /* no code.py */ }
        if (started) await sim.startSettled();      // (the start-up window first, as a board's)
    }
    await sim.waitFor({ timeoutMs: 300 });
    return text({ name, board, power: sim.power, speed: sim.speed || { mode: 'full' }, running_boards: [...sims.keys()], panel: sim.devices.panel?.kind, drive: dir, build: sim.wasmPath,
        demo_files: demo ? demoFiles : undefined, standins_made: standinsMade.length ? standinsMade : undefined, ...libraryReport,
        custom_board: sim.custom ? { name: `CUSTOM - ${sim.custom.name}`, base: sim.custom.base, parts: sim.custom.parts.map((p) => `${p.id} (${p.type})`), warnings: sim.customWarnings.length ? sim.customWarnings : undefined } : undefined, libraries_installed: libsInstalled.length ? libsInstalled : undefined,
        shared_drive: sim.driveShared ? 'on: code and this server both may write CIRCUITPY, NOT like a board' : undefined,
        forwarded: forwarded ? `${forwarded.url} on this computer goes to the board's port ${forwarded.boardPort} (the web workflow's pages in a real browser, given settings.toml's CIRCUITPY_WIFI_SSID, CIRCUITPY_WIFI_PASSWORD and CIRCUITPY_WEB_API_PASSWORD, on a board whose firmware has it)` : undefined,
        running_code_py: started, console: sim.readConsole() });
}));

server.registerTool('running', {
    title: 'The running boards',
    description: 'Every board running in this server: its launch name, board, whether it is selected, and what it is doing.',
    inputSchema: z.object({}),
}, async () => guarded(async () => text([...sims].map(([n, s]) => ({ name: n, board: s.board, selected: n === current, phase: s.state().phase, ir_linked: irLinks.has(n) })))));

server.registerTool('attach_page', {
    title: 'Attach to a board on a browser page',
    description: 'Drive a board running on a browser page (board.html) instead of one this server simulates, so the person sees it happen. '
        + 'Returns an address to open (or give to the person to open) in a browser: the page connects back to this server on 127.0.0.1 (no other host can), '
        + 'with a token, and shows that it is controlled. Then the board is a running board named `name`: state, console, run_file, exec, send_line, stop, '
        + 'list_files, read_file, write_file, button, display and wait work with target=<name>. base_url: where board.html is served (default http://127.0.0.1:8125/board.html).',
    inputSchema: z.object({
            name: z.string().regex(/^[\w-]{1,32}$/).default('page'),
            board: z.string().optional().describe('the board the page should load (e.g. adafruit_magtag_2.9_grayscale); default the page\'s own choice'),
            base_url: z.string().default('http://127.0.0.1:8125/board.html'),
            wait_ms: z.number().int().min(0).max(300000).default(0).describe('how long to wait for the page to connect (0: return the address at once)'),
        }),
}, async ({ name, board, base_url, wait_ms }) => guarded(async () => {
    if (!pageBridge) {
        const { PageBridge } = await import('./page-bridge.mjs');
        pageBridge = new PageBridge();
        await pageBridge.start(Number(process.env.CPWASM_MCP_PAGE_PORT || 0));
    }
    if (sims.has(name) && !sims.get(name).isPage) { sims.get(name).close?.(); }
    const p = pageBridge.board(name, board);
    sims.set(name, p);
    sim = p;
    const url = pageBridge.url(base_url, name, board);
    const connected = wait_ms ? await p.waitConnected(wait_ms) : p.connected;
    return text({ name, url, connected, note: connected ? 'the page is connected' : 'open the url in a browser; the page connects by itself' });
}));

server.registerTool('select', {
    title: 'Select a running board',
    description: 'Make a running board (by its launch name) the one the tools act on when they are given no target.',
    inputSchema: z.object({ name: z.string() }),
}, async ({ name }) => guarded(async () => {
    if (!sims.has(name)) throw new Error(`no running board named ${name} (running: ${[...sims.keys()].join(', ') || 'none'})`);
    current = name; sim = sims.get(name);
    return text({ selected: name, board: sim.board });
}));

server.registerTool('close', {
    title: 'Power off a running board',
    description: 'Power off and remove a running board (by its launch name).',
    inputSchema: z.object({ name: z.string() }),
}, async ({ name }) => guarded(async () => {
    const s = sims.get(name);
    if (!s) throw new Error(`no running board named ${name}`);
    irLinks.get(name)?.(); irLinks.delete(name);
    s.close(); sims.delete(name);
    dropTempDrive(name);
    if (current === name) { current = [...sims.keys()].pop() || null; sim = current ? sims.get(current) : null; }
    return text({ closed: name, running: [...sims.keys()], selected: current });
}));

server.registerTool('radio', {
    title: 'A board\'s LoRa or RFM69 radio, and the air',
    description: "The radio's state (mode, frequency, its LoRa or FSK settings, packets sent and received, the last few events), "
        + 'and, given any of rssi, snr or loss, sets the air every board in this server shares: the signal strength the receivers report '
        + '(RSSI in dBm, SNR in dB) and the share of packets lost (0..1). Boards running here hear each other with no linking.',
    inputSchema: z.object({ rssi: z.number().min(-140).max(0).optional(), snr: z.number().min(-20).max(20).optional(), loss: z.number().min(0).max(1).optional() }),
}, async ({ rssi, snr, loss }) => guarded(async () => {
    const radio = need().devices.radio;
    if (!radio) throw new Error(`${need().board} has no LoRa or RFM69 radio`);
    const air = radio.air;
    if (rssi !== undefined) air.rssi = rssi;
    if (snr !== undefined) air.snr = snr;
    if (loss !== undefined) air.loss = loss;
    return text({ radio: radio.status(), air: { rssi: air.rssi, snr: air.snr, loss: air.loss, radios: air.radios.size, recent: air.log.slice(-5) } });
}));

server.registerTool('link_ir', {
    title: 'Share IR between running boards',
    description: "Point a board's IR at the other linked boards (as boards facing each other): what its IR LED sends reaches their IR receivers. For boards with IR (the CPX).",
    inputSchema: z.object({ on: z.boolean().default(true) }),
}, async ({ on }) => guarded(async () => {
    const s = need();
    const name = [...sims].find(([, v]) => v === s)[0];
    if (!s.devices.irReceiver) throw new Error(`${name} (${s.board}) has no IR`);
    if (on && !irLinks.has(name)) irLinks.set(name, linkIr(s.devices, { channel: `cpwasm-mcp-ir-${process.pid}` }));
    if (!on && irLinks.has(name)) { irLinks.get(name)(); irLinks.delete(name); }
    return text({ name, linked: [...irLinks.keys()] });
}));

server.registerTool('state', {
    title: 'Board state',
    description: 'Whether code is running, in deep sleep (and what it waits for), or idle; the board speed; the sleep checks (each time.sleep() against the clock: how many ended early or late); the devices and the pose.',
    inputSchema: z.object({}),
}, async () => guarded(async () => need().isPage ? text(need().state())
    : text({ ...need().state(), speed: need().speed || { mode: 'full' }, sleeps: need().sleepReport(), devices: devicesInfo(), pose: poseInfo() })));

server.registerTool('console', {
    title: 'Read the serial console',
    description: 'Console output since the last read. wait_ms waits for more first; pattern (a regular expression) waits until it appears.',
    inputSchema: z.object({ wait_ms: z.number().int().min(0).max(60000).default(0), pattern: z.string().optional(), all: z.boolean().default(false) }),
}, async ({ wait_ms, pattern, all }) => guarded(async () => {
    const s = need();
    if (wait_ms) await s.waitFor({ timeoutMs: wait_ms, pattern: pattern ? new RegExp(pattern) : null, from: s._readPos });
    return text(s.readConsole({ all }) || '(no new output)');
}));

server.registerTool('run_file', {
    title: 'Run a file',
    description: 'Run a file from the drive as the program (default /code.py). The board must not be running a program (use stop).',
    inputSchema: z.object({ path: z.string().default('/code.py'), wait_ms: z.number().int().min(0).max(60000).default(500) }),
}, async ({ path: file, wait_ms }) => guarded(async () => {
    const s = need();
    s.readConsole();
    s.runFile(file);
    await s.startSettled();                          // (the start-up window first, as a board's)
    await s.waitFor({ timeoutMs: wait_ms, minMs: 30, until: () => s.state().phase !== 'code' });
    return text({ state: s.state(), console: s.readConsole() });
}));

server.registerTool('exec', {
    title: 'Run Python code',
    description: 'Run a snippet of Python on the board and return what it printed. The board must not be running a program (use stop first).',
    inputSchema: z.object({ code: z.string(), timeout_ms: z.number().int().min(10).max(60000).default(5000) }),
}, async ({ code, timeout_ms }) => guarded(async () => {
    const s = need();
    s.readConsole();
    await s.execString(code);
    const done = await s.waitFor({ timeoutMs: timeout_ms, minMs: 30, until: () => s.state().phase !== 'code' });
    if (done) await s.cleanUpExec();
    return text({ finished: done, output: s.readConsole() });
}));

server.registerTool('repl', {
    title: 'Type a line into the REPL',
    description: 'Type one line at the REPL prompt (starting the REPL if needed) and return what it printed, up to the next prompt.',
    inputSchema: z.object({ line: z.string(), timeout_ms: z.number().int().min(10).max(60000).default(3000) }),
}, async ({ line, timeout_ms }) => guarded(async () => {
    const s = need();
    const from = s.log.length;
    s.replLine(line);
    await s.waitFor({ timeoutMs: timeout_ms, pattern: /\n(>>>|\.\.\.) $/, from });
    s._readPos = s.log.length;
    return text(s.log.slice(from));
}));

server.registerTool('send_line', {
    title: 'Type a line into the serial console',
    description: 'Type a line and Enter into the serial console: for a running program\'s input() (it waits for the line), or the REPL when nothing runs. Returns what was printed after it.',
    inputSchema: z.object({ line: z.string(), wait_ms: z.number().int().min(0).max(60000).default(500) }),
}, async ({ line, wait_ms }) => guarded(async () => {
    const s = need();
    const from = s.log.length;
    s.sendLine(line);
    await new Promise((r) => setTimeout(r, wait_ms));
    s._readPos = s.log.length;
    return text(s.log.slice(from));
}));

server.registerTool('stop', {
    title: 'Stop (Ctrl-C)',
    description: 'Interrupt the running program with Ctrl-C (also cancels a deep sleep).',
    inputSchema: z.object({}),
}, async () => guarded(async () => {
    const s = need();
    s.interrupt();
    await s.waitFor({ timeoutMs: 1000, until: () => s.state().phase !== 'code' });
    return text({ state: s.state(), console: s.readConsole() });
}));

server.registerTool('set_hardware_key', {
    title: 'Burn a key into an eFuse key block',
    description: 'The MagTag (ESP32-S2) only.  Its six eFuse key blocks, board.EFUSE_KEY0 to EFUSE_KEY5 (hardwarekey), are blank, as on a new chip.  '
        + 'This burns a 32-byte key into one, as espefuse.py burn_key does: purpose hmac (HMAC_UP: hmac.new(board.EFUSE_KEYn, ...)) '
        + 'or ds (HMAC_DOWN_DIGITAL_SIGNATURE: with ds_params from Espressif\'s configure_ds.py for that key, '
        + 'cryptography.hazmat.primitives.asymmetric.rsa.load_digital_signature_key()).  A block can be burned once; programs can use '
        + 'the key but not read it.  The board then power-cycles, as after burning a real one (the drive is kept).  No key: lists the blocks.',
    inputSchema: z.object({
        slot: z.number().int().min(0).max(5).optional(),
        purpose: z.enum(['hmac', 'ds']).optional(),
        key: z.string().optional().describe('32 bytes as 64 hex digits'),
        read_protect: z.boolean().default(true).describe('false: as espefuse.py --no-read-protect (HardwareKey.exportable then reports it)'),
    }),
}, async ({ slot, purpose, key, read_protect }) => guarded(async () => {
    const s = need();
    if (key === undefined) {
        if (!s.devices.efuse) throw new Error('this board has no eFuse key blocks (the MagTag has)');
        return text({ blocks: s.devices.efuse.list() });
    }
    if (slot === undefined || purpose === undefined) throw new Error('slot and purpose with the key');
    const blocks = await s.setHardwareKey(slot, purpose, key, { readProtect: read_protect });
    await s.startSettled();
    return text({ blocks, state: s.state(), console: s.readConsole() });
}));

server.registerTool('power_cycle', {
    title: 'Power cycle',
    description: 'Turn the board off and on (a fresh chip; sleep memory is lost; the e-paper keeps its image). Optionally run code.py. '
        + 'hold: buttons held down while it starts (as you hold one for a boot.py to see), released once boot.py has run.',
    inputSchema: z.object({ run: z.boolean().default(true), hold: z.array(z.string()).optional() }),
}, async ({ run, hold }) => guarded(async () => {
    const s = need();
    const button = (n) => s.devices.buttons?.[n] ?? (n === 'BOOT' ? s.devices.button : null);
    for (const n of hold || []) {
        if (!button(n)) throw new Error(`no button ${n} (buttons: ${Object.keys(s.devices.buttons || {}).join(', ')})`);
    }
    await s.powerCycle();
    // The fresh chip's buttons, held before boot.py runs (it runs before the first program).
    const held = (hold || []).map((n) => { const b = button(n); b.press(); return b; });
    if (run) { try { await stat(s.drivePath('code.py')); s.runFile('/code.py'); } catch { /* none */ } }
    await s.startSettled();                          // (the start-up window, a board's 1 s, before boot.py)
    await s.waitFor({ timeoutMs: held.length ? 800 : 300 });     // boot.py reads the buttons first
    for (const b of held) b.release();
    return text({ state: s.state(), code_has_drive: s.codeHasDrive(), console: s.readConsole() });
}));

server.registerTool('drive', {
    title: 'The drive as an image, or its files copied off (a FAT build)',
    description: 'save_image writes CIRCUITPY as an image file (path, or the drive_image given at launch); export copies every file on the drive into a folder on this computer, as copying them off a board would.',
    inputSchema: z.object({ action: z.enum(['save_image', 'export']), path: z.string().optional().describe('save_image: the image file (default: the launch\'s drive_image); export: the folder') }),
}, async ({ action, path: p }) => guarded(async () => {
    const s = need();
    if (s.isPage) throw new Error('drive is for boards MCP runs');
    if (action === 'save_image') return text(await s.saveDriveImage(p ? path.resolve(p) : undefined));
    if (!p) throw new Error('export needs a folder (path)');
    const files = await s.exportDrive(path.resolve(p));
    return text({ folder: path.resolve(p), files });
}));

server.registerTool('remove_file', {
    title: 'Remove a file from the drive',
    description: 'Delete a file on CIRCUITPY, as from the computer (so not while the board\'s boot.py has given the drive to its code).',
    inputSchema: z.object({ path: z.string() }),
}, async ({ path: rel }) => guarded(async () => {
    const s = need();
    if (s.isPage) throw new Error('remove_file isn\'t available for a board on a page');
    if (s.codeHasDrive()) throw new Error("CIRCUITPY is read-only to the computer now: the board's boot.py gave the drive to its code; restart the board so boot.py leaves it to the computer.");
    await s.removeDrive(rel);
    return text({ removed: rel });
}));

server.registerTool('list_files', {
    title: 'List files on the drive',
    inputSchema: z.object({ path: z.string().default('/') }),
}, async ({ path: rel }) => guarded(async () => {
    if (need().isPage) {
        const dir = '/' + rel.replace(/^\/+|\/+$/g, '');
        const prefix = dir === '/' ? '/' : dir + '/';
        const names = new Set();
        for (const f of await need().listFiles()) {
            if (!f.path.startsWith(prefix)) continue;
            const rest = f.path.slice(prefix.length);
            names.add(rest.includes('/') ? rest.split('/')[0] + '/' : rest);
        }
        return text([...names].sort());
    }
    return text(await need().listDrive(rel));
}));

server.registerTool('read_file', {
    title: 'Read a file on the drive',
    inputSchema: z.object({ path: z.string(), base64: z.boolean().default(false) }),
}, async ({ path: rel, base64 }) => guarded(async () => {
    const data = need().isPage ? await need().readDriveFile(rel) : await need().readDrive(rel);
    return text(base64 ? data.toString('base64') : data.toString('utf8'));
}));

server.registerTool('write_file', {
    title: 'Write a file on the drive',
    description: 'Write a file (text, or base64 with base64=true). With restart=true, stop the program and run code.py again, like saving on a real board.',
    inputSchema: z.object({ path: z.string(), content: z.string(), base64: z.boolean().default(false), restart: z.boolean().default(false) }),
}, async ({ path: rel, content, base64, restart }) => guarded(async () => {
    const s = need();
    const p = await s.writeDriveFile(rel, base64 ? Buffer.from(content, 'base64') : content);
    if (restart) {
        s.interrupt();
        await s.waitFor({ timeoutMs: 1000, until: () => s.state().phase !== 'code' });
        s.readConsole();
        s.runFile('/code.py');
        await s.startSettled();                      // (the start-up window first, as a board's)
        await s.waitFor({ timeoutMs: 300 });
    }
    return text({ written: p, state: s.state(), console: restart ? s.readConsole() : undefined });
}));

// After an input, give the program time to react (and redraw) before the tool returns,
// so a display or pixels call that follows sees the new screen.
const settle = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

server.registerTool('button', {
    title: 'Press a button',
    description: 'Use one of the board\'s buttons (MagTag: A, B, C, D). tap: a short press (ms, default 100). hold: press, '
        + 'keep it down for ms (e.g. 500 or 2000), then release; the call returns after the release. press / release: '
        + 'change it and return at once, for chords or holds around other calls.',
    inputSchema: z.object({ name: z.string().describe('a button, or several together: "A+B"'), action: z.enum(['tap', 'hold', 'press', 'release']).default('tap'), ms: z.number().int().min(1).max(60000).optional(), settle_ms: z.number().int().min(0).max(5000).default(100).describe('after the action, wait this long for the program to react (and redraw) before returning, so a display or pixels call that follows sees it; 0: return at once') }),
}, async ({ name, action, ms, settle_ms }) => guarded(async () => {
    if (ms === undefined) ms = action === 'hold' ? 1000 : 100;
    const names = name.split('+').map((n) => n.trim().toUpperCase()).filter(Boolean);
    // devices.buttons by letter; a board with one button (the Feather's BOOT) has devices.button.
    const buttons = names.map((n) => { const b = need().devices.buttons?.[n] ?? (/^(BOOT|BUTTON)$/.test(n) ? need().devices.button : null); if (!b) throw new Error(`no button ${n} on this board`); return b; });
    // Together: all go down at once and, for tap and hold, come up together after ms.
    if (action === 'release') for (const b of buttons) b.release();
    else {
        for (const b of buttons) b.press();
        if (action === 'tap' || action === 'hold') { await new Promise((r) => setTimeout(r, ms)); for (const b of buttons) b.release(); }
    }
    await settle(settle_ms);
    return text(Object.fromEntries(names.map((n, i) => [n, buttons[i].pressed ? 'pressed' : 'released'])));
}));

server.registerTool('pose', {
    title: 'Turn or move the board',
    description: 'Change how the board is held, as the page\'s 3D control does, then return the pose and what the accelerometer reads. '
        + 'orientation: upright, upside_down, rotated_cw, rotated_ccw, face_up, face_down. rotate: degrees about the world axes '
        + '(x = pitch, y = yaw, z = roll; world x right, y up, z towards the viewer). move_to: position in cm (it stays there). '
        + 'shake: shake side to side for 0.7 s. reset: upright and still.',
    inputSchema: z.object({
            orientation: z.enum(Object.keys(NAMED)).optional(),
            rotate: z.object({ x: z.number().default(0), y: z.number().default(0), z: z.number().default(0) }).optional(),
            move_to: z.object({ x: z.number().default(0), y: z.number().default(0), z: z.number().default(0) }).optional(),
            shake: z.boolean().default(false),
            reset: z.boolean().default(false),
        }),
}, async ({ orientation, rotate, move_to, shake, reset }) => guarded(async () => {
    const s = need();
    if (!s.devices.accel) throw new Error('this board has no accelerometer');
    const p = s.pose;
    if (reset) p.reset();
    if (orientation) p.setNamed(orientation);
    if (rotate) { if (rotate.x) p.rotate('x', rotate.x); if (rotate.y) p.rotate('y', rotate.y); if (rotate.z) p.rotate('z', rotate.z); }
    if (move_to) {   // a short, smooth move, so the accelerometer feels it
        const from = p.position.slice(), to = [move_to.x, move_to.y, move_to.z], t0 = performance.now();
        while (performance.now() - t0 < 300) {
            const t = (performance.now() - t0) / 300, k = t * t * (3 - 2 * t);
            p.setPosition(from.map((v, i) => v + (to[i] - v) * k));
            await new Promise((r) => setTimeout(r, 8));
        }
        p.setPosition(to);
    }
    if (shake) {
        const t0 = performance.now();
        while (performance.now() - t0 < 700) {
            p.setPosition([3 * Math.sin((2 * Math.PI * 6 * (performance.now() - t0)) / 1000), 0, 0]);
            await new Promise((r) => setTimeout(r, 8));
        }
        p.setPosition([0, 0, 0]);
    }
    return text(poseInfo());
}));

server.registerTool('sensor', {
    title: 'Set a sensor',
    description: 'Set what a sensor senses: light (0..1 brightness; MagTag, CPX, PyPortal, Unicorns; on a Unicorn a lit room reads as about 0.006, 420 of 65535), battery (volts; MagTag), temperature (°C; CPX, PyPortal), sound (0..1 loudness at the microphone; CPX); and attached parts: moisture (the soil sensor, about 200 dry to 2000 wet), thermocouple (°C at the MCP9600 probe).',
    inputSchema: z.object({ name: z.enum(['light', 'battery', 'temperature', 'sound', 'moisture', 'thermocouple']), value: z.number() }),
}, async ({ name, value }) => guarded(async () => {
    const s = need(), d = s.devices;
    const part = (n) => (s.parts || []).find((p) => p.part === n)?.dev;
    if (name === 'moisture' || name === 'thermocouple') {
        const dev = part(name === 'moisture' ? 'soil' : 'mcp9600');
        if (!dev) throw new Error(`attach ${name === 'moisture' ? 'soil' : 'mcp9600'} first`);
        if (name === 'moisture') dev.setMoisture(value); else dev.setTemperature(value);
        return text({ [name]: value });
    }
    if (name === 'temperature' && d.temperature?.setTemperature && !d.thermistor) { d.temperature.setTemperature(value); return text({ temperature: value }); }
    if (name === 'light' && d.light) d.light.setBrightness(value);
    else if (name === 'battery' && d.battery) d.battery.setBattery(value);
    else if (name === 'temperature' && d.thermistor) d.thermistor.setTemperature(value);
    else if (name === 'sound' && d.microphone) d.microphone.setLevel(value);
    else throw new Error(`no ${name} sensor on this board`);
    return text(devicesInfo()[name]);
}));

server.registerTool('touch', {
    title: 'Touch a pad',
    description: "Touch or let go of a capacitive touch pad (the CPX's and Bluefruit's A1-A6 and TX; the MagTag's D10, which also wakes it from alarm.touch.TouchAlarm). With ms, touch for that long, then let go.",
    inputSchema: z.object({ pad: z.string(), on: z.boolean().default(true), ms: z.number().int().min(1).max(60000).optional(), settle_ms: z.number().int().min(0).max(5000).default(100).describe('after the action, wait this long for the program to react (and redraw) before returning, so a display or pixels call that follows sees it; 0: return at once') }),
}, async ({ pad, on, ms, settle_ms }) => guarded(async () => {
    const p = need().devices.touch?.[pad.toUpperCase()];
    if (!p) throw new Error(`no touch pad ${pad} on this board`);
    p.touch(on);
    if (ms !== undefined) { await new Promise((r) => setTimeout(r, ms)); p.touch(!on); }
    await settle(settle_ms);
    return text({ [pad.toUpperCase()]: p.touched ? 'touched' : 'not touched' });
}));

server.registerTool('switch', {
    title: 'Slide the switch',
    description: 'Set the slide switch (CPX: left reads True, right False).',
    inputSchema: z.object({ position: z.enum(['left', 'right']), settle_ms: z.number().int().min(0).max(5000).default(100).describe('after the action, wait this long for the program to react (and redraw) before returning, so a display or pixels call that follows sees it; 0: return at once') }),
}, async ({ position, settle_ms }) => guarded(async () => {
    const sw = need().devices.slideSwitch;
    if (!sw) throw new Error('no slide switch on this board');
    sw.set(position);
    await settle(settle_ms);
    return text({ switch: sw.position });
}));

server.registerTool('sd_card', {
    title: 'Put the SD card in or take it out',
    description: 'A board with a card-detect switch (the Fruit Jam\'s microSD slot): put the card in (CircuitPython mounts it at /sd by itself, '
        + 'unless settings.toml has CIRCUITPY_SDCARD_USB = false) or take it out (unmounted; what programs wrote is in the drive folder\'s '
        + '/.sdcard, which is the card\'s files and stays). Put files on it with write_file at /.sdcard/<name> while it\'s out.',
    inputSchema: z.object({ in_slot: z.boolean().describe('true: in the slot; false: out'),
        settle_ms: z.number().int().min(0).max(5000).default(200).describe('after the action, wait this long for CircuitPython to mount or unmount it before returning') }),
}, async ({ in_slot, settle_ms }) => guarded(async () => {
    const s = need(), slot = s.devices.sdSlot;
    if (!slot) throw new Error('no card-detect switch on this board (on a board without one, the card is the drive folder\'s /.sdcard: a program mounts it)');
    if (in_slot && !existsSync(path.join(s.drive, '.sdcard')) && !existsSync(path.join(s.drive, '.sdcard.img'))) await mkdir(path.join(s.drive, '.sdcard'));
    slot.set(in_slot ? 'in' : 'out');
    await settle(settle_ms);
    return text({ sd_card: in_slot ? 'in the slot' : 'out of the slot' });
}));

server.registerTool('network', {
    title: 'Network status and log',
    description: "Whether this server may go online (the user's setting), whether the running board is online, its allow/deny lists, and the network log (every lookup, connection, block and close).",
    inputSchema: z.object({ last: z.number().int().min(1).max(500).default(50) }),
}, async ({ last }) => guarded(async () => {
    const s = sim;
    return text({ server_allows_network: NETWORK_POLICY.allowed, allow: NETWORK_POLICY.allow, deny: NETWORK_POLICY.deny,
        board: s ? { ...s.network.status(), listening: s.network.listening(), forwarded: s.forwards.map((f) => ({ url: f.url, board_port: f.boardPort })) } : null,
        log: s ? s.network.logLines.slice(-last) : [] });
}));

server.registerTool('attach', {
    title: 'Wire a part to the board',
    description: "Wire a part to the board, as a guide does: on any board's I2C (STEMMA QT / Qw/ST) bus, soil (Adafruit STEMMA Soil Sensor, 0x36) or mcp9600 (thermocouple amplifier, 0x67; pins: [] or ['0x60'..'0x67'] for its address); on the CPX's pads, rotary_encoder on two pads (e.g. A2 and A3) or crickit; FeatherWings and Gizmos (tft35, eink42, lorawing on a Feather; tft_gizmo on a Circuit Playground), their screens then in display which=<part>; and the I2C chips si7021, max17048, stcc4, tsc2007, gamepad. Then encoder turns an encoder and sensor sets moisture or thermocouple.",
    inputSchema: z.object({ part: z.string(), pins: z.array(z.string()).default([]) }),
}, async ({ part, pins }) => guarded(async () => {
    const s = need();
    const b = BOARDS[s.board];
    const { I2C_PARTS, attachI2CPart, WINGS, attachWing } = await import('../js/devices/sensors.mjs');
    if (WINGS[part]) {                  // a FeatherWing or Gizmo: on a Feather's D9 (CS) and D10 (D/C), or a Circuit Playground's RX and TX
        const p = b.pins || {};
        const cs = pins[0] ?? (p.d9 !== undefined ? 'D9' : 'RX'), dc = pins[1] ?? (p.d10 !== undefined ? 'D10' : 'TX');
        const pin = (n) => p[n.toLowerCase()] ?? p.touch?.[{ RX: 'A6', TX: 'A7' }[n.toUpperCase()] ?? n.toUpperCase()] ?? p.touch?.TX;
        const clock = part === 'tft_gizmo' ? p.scl : p.sck;
        const w = attachWing(s.bus, part, { cs: pin(cs), dc: pin(dc), clock, scl: p.scl });
        (s.wings ||= {})[part] = w;
        return text({ attached: part, cs, dc, title: WINGS[part].title, display: 'display which=' + part });
    }
    if (I2C_PARTS[part]) {
        const address = pins[0] ? Number(pins[0]) : undefined;
        const dev = attachI2CPart(s.bus, part, { scl: b.pins?.scl, address });
        (s.parts ||= []).push({ part, pins, dev });
        return text({ attached: part, address: `0x${(address ?? I2C_PARTS[part].address).toString(16)}`, on: 'the board I2C bus' });
    }
    if (!b.attachPart) throw new Error('this board has no pads for parts yet');
    const dev = b.attachPart(s.bus, part, pins);
    (s.parts ||= []).push({ part, pins, dev });
    if (part === 'crickit') s.devices.crickit = dev;
    return text({ attached: part, pins, available: Object.keys(b.parts || {}) });
}));

server.registerTool('encoder', {
    title: 'Turn a rotary encoder',
    description: 'Turn the attached rotary encoder by whole detents (positive: clockwise). The program sees each step as it reads the pins.',
    inputSchema: z.object({ turn: z.number().int().min(-1000).max(1000).default(0), press: z.boolean().optional().describe('press (true) or release (false) its push switch, if wired'), index: z.number().int().min(0).default(0), settle_ms: z.number().int().min(0).max(5000).default(100).describe('after the action, wait this long for the program to react (and redraw) before returning, so a display or pixels call that follows sees it; 0: return at once') }),
}, async ({ turn, press, index, settle_ms }) => guarded(async () => {
    const enc = (need().parts || []).filter((p) => p.part === 'rotary_encoder')[index]?.dev;
    if (!enc) throw new Error('no rotary encoder attached: use attach first');
    if (press !== undefined) enc.press(press);
    if (turn) enc.turn(turn);
    await need().waitFor({ timeoutMs: 2000, until: () => enc.queue.length === 0 });
    await settle(settle_ms);
    return text({ turned: enc.turned, pressed: enc.pressed, pending_steps: enc.queue.length });
}));

server.registerTool('ir', {
    title: 'Press an IR remote button',
    description: "Send an infrared code to the board's IR receiver: a button of Adafruit's Mini Remote (e.g. 'Vol+', 'Play/Pause', '1'), or four NEC bytes as adafruit_irremote decodes them (e.g. [255, 2, 191, 64]); repeats adds the NEC repeat codes a held button sends. Other remotes: protocol 'sony' (command, address, bits 12/15/20), 'samsung' (bytes) or 'rc5' (address, command; biphase, which adafruit_irremote can't decode meaningfully). State shows what the board sent with its IR LED, decoded.",
    inputSchema: z.object({ button: z.string().optional(), bytes: z.array(z.number().int().min(0).max(255)).length(4).optional(),
            repeats: z.number().int().min(0).max(50).default(0).describe('NEC repeat codes after the code, 108 ms apart, as a held button sends'),
            protocol: z.enum(['nec', 'sony', 'samsung', 'rc5']).default('nec'),
            command: z.number().int().min(0).optional(), address: z.number().int().min(0).optional(),
            bits: z.union([z.literal(12), z.literal(15), z.literal(20)]).optional() }),
}, async ({ button, bytes, repeats, protocol, command, address, bits }) => guarded(async () => {
    const rx = need().devices.irReceiver;
    if (!rx) throw new Error('no IR receiver on this board');
    if (protocol !== 'nec') {
        rx.sendIr(protocol, { bytes, command, address, bits });
        return text({ sent_to_receiver: { protocol, ...(bytes ? { bytes } : {}), ...(command !== undefined ? { command } : {}), ...(address !== undefined ? { address } : {}), ...(bits ? { bits } : {}) } });
    }
    const { miniRemoteBytes, MINI_REMOTE } = await import('../js/devices/ir.mjs');
    if (!button && !bytes) throw new Error(`give a button (${Object.keys(MINI_REMOTE).join(', ')}) or four bytes`);
    const code = bytes || miniRemoteBytes(button);
    rx.sendNec(code);
    if (repeats) {
        const { NEC_REPEAT_MS } = await import('../js/devices/ir.mjs');
        for (let i = 0; i < repeats; i++) { await new Promise((r) => setTimeout(r, NEC_REPEAT_MS)); rx.sendRepeat(); }
    }
    return text({ sent_to_receiver: code, repeats });
}));

server.registerTool('usb', {
    title: 'Use the USB keyboard and mouse',
    description: 'The devices on a board\'s USB host port (the Fruit Jam\'s usb option: a keyboard and a mouse by default). '
        + 'type: text typed on the keyboard, key by key, as on a US keyboard (Shift where a character needs it): it reaches the REPL and input() '
        + 'through CircuitPython\'s keyboard workflow, unless a program has detached the keyboard and reads its reports. '
        + 'keys: keys held together for ms and then released, by their place on the keyboard as KeyboardEvent.code names them '
        + '(e.g. ["ArrowUp"], ["ShiftLeft", "KeyA"], ["Enter"]). move: the mouse moved by [dx, dy] counts (right and down '
        + 'positive; adafruit_usb_host_mouse moves its cursor one pixel a count). click / press / release: a mouse button '
        + '(left, right, middle); a click holds it for ms. wheel: wheel turns (away from you positive). In that order.',
    inputSchema: z.object({ type: z.string().max(2000).optional(), keys: z.array(z.string()).max(6).optional(),
        ms: z.number().int().min(1).max(10000).default(100), move: z.array(z.number().int().min(-10000).max(10000)).length(2).optional(),
        click: z.enum(['left', 'right', 'middle']).optional(), press: z.enum(['left', 'right', 'middle']).optional(),
        release: z.enum(['left', 'right', 'middle']).optional(), wheel: z.number().int().min(-100).max(100).optional(),
        settle_ms: z.number().int().min(0).max(5000).default(100).describe('after the actions, wait this long for the program to react before returning') }),
}, async ({ type, keys, ms, move, click, press, release, wheel, settle_ms }) => guarded(async () => {
    const s = need(), kb = s.devices.keyboard, mouse = s.devices.mouse;
    const done = {};
    if ((type || keys) && !kb) throw new Error('no USB keyboard on this board (the Fruit Jam: launch with board_options usb "keyboard_mouse" or "keyboard")');
    if ((move || click || press || release || wheel) && !mouse) throw new Error('no USB mouse on this board (the Fruit Jam: launch with board_options usb "keyboard_mouse")');
    const wait = (t) => new Promise((r) => setTimeout(r, t));
    if (type) {
        kb.type(type);
        await s.waitFor({ timeoutMs: 2000 + 50 * type.length, until: () => kb.reports.length === 0 });
        done.typed = type;
    }
    if (keys) {
        const { hidOf } = await import('../js/devices/usb_devices.mjs');
        const codes = keys.map((k) => { const h = hidOf(k); if (!h) throw new Error(`not a key: ${k} (KeyboardEvent.code names, e.g. KeyA, Digit1, ArrowUp, Enter, ShiftLeft)`); return h; });
        for (const h of codes) kb.down(h.key || 0, h.modifier || 0);
        await wait(ms);
        for (const h of codes) kb.up(h.key || 0, h.modifier || 0);
        done.keys = keys;
    }
    if (move) { mouse.move(move[0], move[1]); done.moved = move; }
    if (press) { mouse.press(press); done.pressed = press; }
    if (click) { mouse.press(click); await wait(ms); mouse.release(click); done.clicked = click; }
    if (release) { mouse.release(release); done.released = release; }
    if (wheel) { mouse.wheel(wheel); done.wheel = wheel; }
    await settle(settle_ms);
    return text({ ...done, ...(mouse ? { mouse_reports_sent: mouse.reports } : {}) });
}));

server.registerTool('crickit', {
    title: 'Crickit inputs',
    description: "Set the attached Crickit's inputs: ground a signal pin (1-8) as a button to GND would (level 0), release it (null), or touch a capacitive pad (1-4). State's crickit shows what the program drives (servos, motors, drives, NeoPixels). A program that uses a Crickit attaches one by itself.",
    inputSchema: z.object({ signal: z.number().int().min(1).max(8).optional(), level: z.number().int().min(0).max(1).nullable().optional(),
            touch: z.number().int().min(1).max(4).optional(), on: z.boolean().default(true) }),
}, async ({ signal, level, touch, on }) => guarded(async () => {
    const c = need().devices.crickit;
    if (!c) throw new Error('no Crickit attached (attach part=crickit, or run a program that uses one)');
    if (signal) c.setSignal(signal, level ?? null);
    if (touch) c.touch(touch, on);
    return text(c.outputs());
}));

server.registerTool('display', {
    title: 'See the display',
    description: 'The display as a PNG, as a viewer sees it with the board upright: the MagTag\'s e-paper glass (296x128), the PyPortal\'s TFT, '
        + 'a Unicorn\'s LED matrix, the generic board\'s displayio framebuffer, and any FeatherWing or Gizmo screen attached (which: wing, the first by default).',
    inputSchema: z.object({ scale: z.number().int().min(1).max(6).default(2), palette: z.enum(['exact', 'paper']).default('exact'), which: z.string().optional() }),
}, async ({ scale, palette, which }) => guarded(async () => {
    const s = need();
    if (s.isPage) {                     // the page draws its screen (js/ui/mcp-link.mjs)
        const shot = await s.screen();
        return { content: [
            { type: 'image', data: shot.png, mimeType: 'image/png' },
            { type: 'text', text: JSON.stringify({ screen: 'the page\'s', width: shot.width, height: shot.height }) },
        ] };
    }
    const panel = s.devices.panel;
    // Every other screen: something with width, height and rgb(x, y).
    const screens = [];
    const add = (name, d) => { if (d && typeof d.rgb === 'function' && d.width && d.height) screens.push([name, d]); };
    add('display', s.devices.display);
    add('matrix', s.devices.matrix);
    for (const [name, w] of Object.entries(s.wings || {})) add(name, w.display);
    if (!panel || which) {
        let pick = which ? screens.find(([n]) => n === which) : screens[0];
        if (!pick && !which && s.framebuffer()) pick = ['framebuffer', s.framebuffer()];
        if (!pick) throw new Error(which ? `no screen named ${which} (screens: ${screens.map(([n]) => n).join(', ') || 'none'})` : 'this board has no display');
        const [name, d] = pick;
        const png = encodePng(d.width, d.height, (x, y) => d.rgb(x, y), scale);
        return { content: [
            { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
            { type: 'text', text: JSON.stringify({ screen: name, width: d.width, height: d.height, updates: d.updates ?? d.refreshCount ?? null, screens: screens.map(([n]) => n) }) },
        ] };
    }
    const { width, height, levels } = panel.landscape();
    const pal = PANEL_PALETTES[palette];
    const png = encodePng(width, height, (x, y) => pal[levels[y * width + x]], scale);
    return { content: [
        { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
        { type: 'text', text: JSON.stringify({ width, height, refreshes: panel.refreshCount, busy: Boolean(panel._busyUntil) }) },
    ] };
}));

// Each pixel as [r, g, b, l]: r, g, b the colour as shown (0-255, sRGB: the PNG's values), l the
// relative luminance of the light (Rec. 709 weights on the linear light, 0-255: 128 is half the light
// of full white).  For an LED matrix that's what the LEDs give off.
function rgbl([r, g, b]) {
    const lin = (v) => Math.pow(v / 255, 2.2);
    return [r, g, b, Math.round(255 * (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)))];
}

server.registerTool('pixels', {
    title: 'Read the screen (or the NeoPixels) as numbers',
    description: 'The pixels of a screen as a 2-D array, rows from the top, each pixel [r, g, b, l]: r, g, b the colour as shown (0-255, '
        + 'the same values as display\'s PNG) and l the relative luminance of the light (0-255, linear: 128 is half the light of full white). '
        + 'which: a screen (matrix, display, framebuffer, a wing\'s; the first by default) or "neopixels" (a 1-D array, as lit). '
        + 'x, y, w, h: a region (needed for screens over 20000 pixels). The MagTag\'s e-paper: its 4 grey levels as [v, v, v, l].',
    inputSchema: z.object({ which: z.string().optional(), x: z.number().int().min(0).default(0), y: z.number().int().min(0).default(0),
            w: z.number().int().min(1).optional(), h: z.number().int().min(1).optional() }),
}, async ({ which, x, y, w, h }) => guarded(async () => {
    const s = need();
    if (which === 'neopixels') {
        const p = s.devices.pixels;
        if (!p) throw new Error('this board has no NeoPixels');
        return text({ neopixels: p.shown().map(rgbl), powered: p.powered, format: '[r, g, b, l] per pixel, as lit' });
    }
    let name, width, height, rgb;
    const screens = [];
    const add = (n, d) => { if (d && typeof d.rgb === 'function' && d.width && d.height) screens.push([n, d]); };
    add('display', s.devices.display);
    add('matrix', s.devices.matrix);
    for (const [n, wing] of Object.entries(s.wings || {})) add(n, wing.display);
    const panel = s.devices.panel;
    if (panel && (!which || which === 'panel')) {
        const g = panel.landscape(), grey = [0, 85, 170, 255];
        name = 'panel'; width = g.width; height = g.height;
        rgb = (px, py) => { const v = grey[g.levels[py * g.width + px]]; return [v, v, v]; };
    } else {
        let pick = which ? screens.find(([n]) => n === which) : screens[0];
        if (!pick && !which && s.framebuffer()) pick = ['framebuffer', s.framebuffer()];
        if (!pick) throw new Error(which ? `no screen named ${which} (screens: ${screens.map(([n]) => n).join(', ') || 'none'})` : 'this board has no display');
        const d = pick[1];
        name = pick[0]; width = d.width; height = d.height; rgb = (px, py) => d.rgb(px, py);
    }
    const rw = Math.min(w ?? width - x, width - x), rh = Math.min(h ?? height - y, height - y);
    if (rw <= 0 || rh <= 0) throw new Error(`the region is outside the ${width}x${height} screen`);
    if (rw * rh > 20000) throw new Error(`${rw}x${rh} is ${rw * rh} pixels: give a region (x, y, w, h) of 20000 at most`);
    const rows = [];
    for (let py = y; py < y + rh; py++) {
        const row = [];
        for (let px = x; px < x + rw; px++) row.push(rgbl(rgb(px, py)));
        rows.push(row);
    }
    return text({ screen: name, width, height, region: { x, y, w: rw, h: rh }, format: 'rows[y][x] = [r, g, b, l]', rows });
}));

server.registerTool('volume', {
    title: 'The speaker: how loud, and its volume',
    description: 'What the speaker plays and how loud: each sound\'s level (peak and RMS, % of full scale: the program\'s own volume) '
        + 'and what comes out at the speaker volume (heard_percent). set (0-100): the speaker\'s volume, as the page\'s volume control '
        + '(on the page, what you hear; default 80). The program\'s own volume (its samples\' amplitude) is unchanged by set.',
    inputSchema: z.object({ set: z.number().min(0).max(100).optional() }),
}, async ({ set }) => guarded(async () => {
    const s = need();
    if (!s.audio) throw new Error('this board has no speaker here');
    if (set !== undefined) s.audio.setVolume(set / 100);
    const st = s.audio.status(), vol = st.speaker_volume;
    const level = (e) => (e && e.peak !== undefined ? {
        level_percent: Math.round(e.peak * 1000) / 10, rms_percent: Math.round(e.rms * 1000) / 10,
        level_dbfs: e.peak > 0 ? Math.round(20 * Math.log10(e.peak) * 10) / 10 : null,
        heard_percent: Math.round(e.peak * vol * 1000) / 10 } : {});
    return text({ speaker_volume: Math.round(vol * 100),
        playing: st.playing.map((p) => ({ frequency: p.frequency, loop: p.loop, ...level(p) })),
        last: st.last ? { frequency: st.last.frequency, tone: st.last.tone, seconds: st.last.seconds, ...level(st.last) } : null });
}));

// ── the logic analyzer (js/analyzer/recorder.mjs) ──

// A board's pins by name: its wiring's signals (SDA, BUTTON_A, EPD_CS ...), GPIO numbers, "GPIOn".
function pinNamesOf(s) {
    const names = new Map();
    const desc = wiringFor(s.board, s.devices);
    for (const g of desc?.groups || []) {
        for (const [signal, pin] of g.signals) {
            if (typeof pin !== 'number') continue;
            const n = signal.split(/\s*·\s*/);           // "BUTTON_A · D15": both names
            for (const k of n) if (!names.has(k.toUpperCase())) names.set(k.toUpperCase(), pin);
        }
    }
    return names;
}
function resolvePin(s, p) {
    if (typeof p === 'number') return p;
    const m = /^(?:GPIO)?(\d+)$/i.exec(String(p).trim());
    if (m) return Number(m[1]);
    const pin = pinNamesOf(s).get(String(p).trim().toUpperCase().replace(/^BOARD\./, ''));
    if (pin === undefined) throw new Error(`no pin named ${p} on this board (use its signal name, such as SDA, or GPIOn)`);
    return pin;
}
function recorderOf(s) {
    if (!s._analyzer) {
        const names = pinNamesOf(s), byPin = new Map();
        for (const [k, v] of names) if (!byPin.has(v)) byPin.set(v, k);
        s._analyzer = new LogicRecorder(s.bus, { names: (p) => (byPin.has(p) ? `${byPin.get(p)} (GPIO${p})` : `GPIO${p}`) });
    }
    s._analyzer.rebind(s.bus);         // a power cycle makes a new bus: the recording goes on from it
    return s._analyzer;
}

// A program's logic-analyzer directive (# logic: ..., js/analyzer/directives.mjs): the recorder's
// part, and the probes and filter it sets (trace uses them when not given others).
function logicDirective(s, d) {
    const say = (line) => { s.log += `[logic] ${line}\n`; };
    if (d.cmd === 'warnings') { for (const w of d.warnings) say(w); return; }
    applyToRecorder(d, recorderOf(s));
    if (d.cmd === 'ch') {
        s._logicProbes ||= [null, null, null, null];
        if (/^(off|none|-)$/i.test(d.arg)) s._logicProbes[d.ch - 1] = null;
        else { try { s._logicProbes[d.ch - 1] = resolvePin(s, d.arg); } catch { say(`code.py:${d.line}: no pin named ${d.arg} on this board`); } }
    } else if (d.cmd === 'filter') {
        const f = parseFilter(d.arg, (x) => { try { return resolvePin(s, x); } catch { return null; } });
        if (f === undefined) say(`code.py:${d.line}: a filter is an I2C address (0x19, i2c 0x19 read reg 0x28), spi cs <pin>, uart <pin>, or none`);
        else s._logicFilter = f;
    }
}

server.registerTool('analyzer', {
    title: 'The logic analyzer: record what happens on the pins and buses',
    description: 'start records every pin change, I2C/SPI transaction, NeoPixel write, PWM setting, UART byte and analog level (the last 10 s are kept); '
        + 'stop, clear; status says what is recorded and which buses the program set up. Read it with trace.',
    inputSchema: z.object({ action: z.enum(['start', 'stop', 'clear', 'status']).default('status') }),
}, async ({ action }) => guarded(async () => {
    const s = need();
    if (s.isPage) throw new Error('the analyzer through MCP is for boards MCP runs (on a page, use its Logic analyzer card)');
    const r = recorderOf(s);
    if (action === 'start') r.start(); else if (action === 'stop') r.stop(); else if (action === 'clear') r.clear();
    const b = s.bus;
    return text({ running: r.running, recorded_ms: +(r.now() - r.t0).toFixed(3), events: r.events.length, dropped: r.dropped,
        devices: r.devices().map((d) => ({ device: d.label, transactions: d.count })),
        probes: (s._logicProbes || []).map((p, i) => (p === null ? null : `CH${i + 1} ${r.names(p)}`)).filter(Boolean),
        marks: r.marks(r.t0, r.now()).map((m) => ({ at_ms: +(m.t - r.t0).toFixed(3), label: m.label, line: m.line })),
        i2c_buses: [...(b.i2cBuses || [])].map(([scl, v]) => ({ scl: r.names(scl), sda: r.names(v.sda), frequency: v.frequency })),
        spi_buses: [...(b.spiBuses || [])].map(([clock, v]) => ({ sck: r.names(clock), mosi: v.mosi == null ? null : r.names(v.mosi), miso: v.miso == null ? null : r.names(v.miso), baudrate: v.baudrate, mode: (v.polarity ? 2 : 0) + (v.phase ? 1 : 0) })),
        uarts: [...(b.uarts?.values() || [])].map((u) => ({ tx: r.names(u.tx), rx: r.names(u.rx), baud: u.baud })) });
}));

server.registerTool('trace', {
    title: 'What the logic analyzer recorded',
    description: 'For pins (signal names such as SDA or BUTTON_A, or GPIO numbers): each one\'s role (I2C SDA at 100 kHz, SPI MOSI, UART TX, PWM, digital ...) '
        + 'and what its trace can be trusted for (notes), then: summary (one line per operation: pin changes, I2C transactions with their bytes, SPI '
        + 'transfers ...), decode (the decoded spans on each pin\'s line: S, 0x19 W, A, 0x0F, Sr, 0x19 R, 0x33, N, P), or edges (each pin\'s level changes). '
        + 'from_ms / to_ms: from the start of the recording (default: all of it). Bus lines are drawn from each operation (exact bytes, nominal timing inside one).',
    inputSchema: z.object({ pins: z.array(z.union([z.string(), z.number()])).default([]), format: z.enum(['summary', 'decode', 'edges']).default('summary'),
            from_ms: z.number().optional(), to_ms: z.number().optional(), max: z.number().int().min(1).max(5000).default(300),
            filter: z.string().optional().describe('one device: an I2C address ("0x19", "i2c 0x19 read reg 0x28"), "spi cs <pin>", "uart <pin>", or "none"; default: the program\'s # logic: filter') }),
}, async ({ pins, format, from_ms, to_ms, max, filter }) => guarded(async () => {
    const s = need();
    if (s.isPage) throw new Error('the analyzer through MCP is for boards MCP runs');
    const r = recorderOf(s);
    if (!r.events.length && !r.running) throw new Error('nothing recorded: start the analyzer first (analyzer with action start)');
    const ta = r.t0 + (from_ms ?? 0), tb = to_ms === undefined ? r.now() : r.t0 + to_ms;
    // Pins: the ones asked for, else the program's probes (# logic: ch1 = ...).
    const list = pins.length ? pins.map((p) => resolvePin(s, p)) : (s._logicProbes || []).filter((p) => p !== null);
    const f = filter === undefined ? s._logicFilter || null : parseFilter(filter, (x) => { try { return resolvePin(s, x); } catch { return null; } });
    if (f === undefined) throw new Error('a filter is an I2C address ("0x19", "i2c 0x19 read reg 0x28"), "spi cs <pin>", "uart <pin>", or "none"');
    const ms = (t) => +(t - r.t0).toFixed(4);
    const about = list.map((p) => ({ pin: r.names(p), role: r.role(p), clock: r.clockFor(p) === null ? null : r.names(r.clockFor(p)), notes: r.notes(p) }));
    if (format === 'summary') {
        const lines = r.summary(ta, tb, { pins: list.length ? list : null, filter: f });
        return text({ pins: about, lines: lines.slice(0, max), more: Math.max(0, lines.length - max) });
    }
    if (!list.length) throw new Error('decode and edges need pins');
    const per = list.map((p, i) => {
        if (format === 'decode') {
            const d = r.decode(p, ta, tb);
            return { ...about[i], spans: d.slice(0, max).map((x) => ({ from_ms: ms(x.t0), to_ms: ms(x.t1), text: x.text, kind: x.kind })), more: Math.max(0, d.length - max) };
        }
        const e = r.edges(p, ta, tb, { maxEdges: max });
        return { ...about[i], level_at_start: e.level, edges: e.edges.map(([t, v]) => [ms(t), v]), dense: e.dense.map(([a, b]) => [ms(a), ms(b)]),
            ...(e.dense.length ? { note: `more than ${max} edges: the dense spans have more (ask for a narrower from_ms/to_ms, or a larger max)` } : {}) };
    });
    return text({ pins: per });
}));

server.registerTool('pins', {
    title: 'Pins and what they connect to',
    description: 'Every board pin with its GPIO, the part it connects to, and its live level (as the page\'s wiring view shows).',
    inputSchema: z.object({}),
}, async () => guarded(async () => {
    const s = need();
    const P = BOARDS[s.board].pins;
    if (!P) return text('this board has no built-in parts; pins read as the program sets them');
    const lv = (g) => s.bus.readPin(g);
    const rows = [
        ...['sck', 'mosi', 'cs', 'dc', 'reset', 'busy'].map((k) => ['E-paper (SSD1680)', k.toUpperCase(), P.panel[k]]),
        ...Object.entries(P.buttons).map(([k, g]) => ['Button', k, g]),
        ['LIS3DH', 'INT1', P.accelInt1], ['LIS3DH / STEMMA QT', 'SDA', 33], ['LIS3DH / STEMMA QT', 'SCL', 34],
        ['NeoPixels', 'NEOPIXEL', P.neopixel], ['NeoPixels', 'NEOPIXEL_POWER', P.neopixelPower], ['Red LED', 'LED', P.led],
        ['Speaker', 'SPEAKER', 17], ['Speaker', 'SPEAKER_ENABLE', 16], ['STEMMA', 'D10', 10],
    ].map(([part, signal, gpio]) => ({ part, signal, gpio, level: lv(gpio) ? 'high' : 'low' }));
    rows.push({ part: 'Light sensor', signal: 'LIGHT (A3)', gpio: P.light, volts: +s.devices.light.volts.toFixed(3) });
    rows.push({ part: 'Battery monitor', signal: 'VOLTAGE_MONITOR', gpio: P.battery, volts: +s.devices.battery.volts.toFixed(3) });
    return text({ pins: rows, bus_activity: { ...s.bus.activity } });
}));

server.registerTool('wait', {
    title: 'Wait for something',
    description: 'Wait until the board is in deep sleep, idle, has refreshed its display N times, or the console shows a pattern.',
    inputSchema: z.object({
            until: z.enum(['deep_sleep', 'idle', 'refreshes', 'console']),
            refreshes: z.number().int().min(1).optional(),
            pattern: z.string().optional(),
            timeout_ms: z.number().int().min(10).max(120000).default(10000),
        }),
}, async ({ until, refreshes, pattern, timeout_ms }) => guarded(async () => {
    const s = need();
    const tests = {
        deep_sleep: () => Boolean(s.state().deepSleep),
        idle: () => s.state().phase !== 'code',
        refreshes: () => !s.isPage && (s.devices.panel?.refreshCount || 0) >= (refreshes || 1),
        console: null,
    };
    const ok = await s.waitFor({ timeoutMs: timeout_ms, until: tests[until], pattern: until === 'console' && pattern ? new RegExp(pattern) : null, from: s._readPos });
    return text({ met: ok, state: s.state() });
}));

// The transport: stdio (the client starts this server), or with --http=PORT
// (or CPWASM_MCP_HTTP) MCP's Streamable HTTP on 127.0.0.1:PORT/mcp, for a
// client that connects to a running server instead.  Only this computer can
// connect (it listens on 127.0.0.1); one session at a time.
const HTTP_PORT = flag('http') ?? process.env.CPWASM_MCP_HTTP;
if (HTTP_PORT) {
    // MCP SDK v2's handler: a server per request (createServer), 2026-07-28's clients and 2025's (without sessions:
    // legacy 'stateless'; the state is this module's anyway), through node:http (toNodeHandler).
    const { createMcpHandler } = await import('@modelcontextprotocol/server');
    const { toNodeHandler } = await import('@modelcontextprotocol/node');
    const { createServer: createHttpServer } = await import('node:http');
    const handle = toNodeHandler(createMcpHandler(createServer, { legacy: 'stateless' }));
    const http = createHttpServer(async (req, res) => {
        if (!req.url.startsWith('/mcp')) { res.writeHead(404).end('MCP is at /mcp'); return; }
        await handle(req, res);
    });
    http.listen(Number(HTTP_PORT), '127.0.0.1', () => process.stderr.write(`circuitpython-wasm MCP server on http://127.0.0.1:${http.address().port}/mcp\n`));
} else {
    // MCP SDK v2's stdio entry: clients of both protocol eras (a server per connection, createServer).
    const { serveStdio } = await import('@modelcontextprotocol/server/stdio');
    serveStdio(createServer);
    // The client ends the session by closing this server's input: exit then, as an MCP stdio server does (it kept
    // running, a process left behind each time, found 2026-11-28), which also removes the temporary drives (above).
    process.stdin.on('end', () => process.exit(0));
    process.stdin.on('close', () => process.exit(0));
}
