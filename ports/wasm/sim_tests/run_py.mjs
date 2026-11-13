// run_py.mjs — run one .py file on the standard WASM build, frame by frame,
// the way the browser drives it, and print what the program printed.
//
//   node sim_tests/run_py.mjs build-standard-sdk34/circuitpython.wasm sim_tests/t1.py
//
// Exit code 0 = program finished (state went idle), 2 = timed out.

import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { fatHost } from '../js/fat-host.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HardwareBus } from '../js/bus.mjs';
import { bootBuild, serialDrain, startFile } from '../js/node-host.mjs';

// Optional: --devices <module.mjs>, a module exporting setup(bus) that
// attaches JS device models (see js/bus.mjs) before the program runs.
const argv = process.argv.slice(2);
// Optional: --root DIR, the folder seen as "/" (a CIRCUITPY drive); the
// program path is then relative to it.  --run-for MS: keep running for that
// long even if the program ends or sleeps (the devices module can also ask
// for it with runFor(program)).
// --custom FILE.json: a custom board (js/custom/board.mjs): its base board's devices (unless --devices
// attaches the board) and then its parts; the wasm should be the base board's build.
let devicesModule = null, root = null, runFor = null, customFile = null;
const stage = [];     // --stage DIR: more folders a FAT build's drive needs (from the folder seen as "/")
for (const [flag, set] of [['--devices', (v) => { devicesModule = v; }],
                           ['--root', (v) => { root = v; }],
                           ['--stage', (v) => { stage.push(v); }],
                           ['--run-for', (v) => { runFor = Number(v); }],
                           ['--custom', (v) => { customFile = v; }]]) {
    const i = argv.indexOf(flag);
    if (i >= 0) { set(argv[i + 1]); argv.splice(i, 2); }
}
const [wasmPath, pyPath, budgetArg] = argv;
const bus = new HardwareBus();
const BUDGET_US = Number(budgetArg || 8000);   // ~8 ms per frame, like the browser
const TIMEOUT_MS = 20000;

const wasm = await WebAssembly.compile(await readFile(wasmPath));
const wasiRoot = root ? path.resolve(root) : process.cwd();
// The boot is js/node-host.mjs's, as the MCP simulator's is.
const { ex } = await bootBuild(wasm, { root: wasiRoot, bus });
const drain = serialDrain(ex);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
let frames = 0;
async function frame() {
    bus.tick(performance.now());
    await ex.chassis_frame(Math.floor(performance.now() * 1000), BUDGET_US);   // a promise with JSPI
    frames++;
    await sleep(1);
}

const programFile = root ? path.join(root, pyPath) : pyPath;
// Without --root: the folder seen as "/" (the port's, by default) is
// no board-sized drive, so it isn't copied in at boot; the program's own folder is put on the drive
// once it's mounted (its data folders too, not other suites').
const stageFat = typeof ex.fat_image_addr === 'function' && !root;
if (stageFat) ex.cp_fat_set_seed(0);
let devices = null;
if (devicesModule) {
    devices = await import(pathToFileURL(path.resolve(devicesModule)).href);
    await devices.setup(bus, { program: programFile });
    if (runFor === null && devices.runFor) runFor = devices.runFor({ program: programFile }) ?? null;
}
if (customFile) {
    const { readCustomBoard, attachCustomParts } = await import('../js/custom/board.mjs');
    const { BOARDS } = await import('../mcp/simulator.mjs');
    const r = readCustomBoard(await readFile(customFile, 'utf8'), { knownBases: Object.keys(BOARDS) });
    if (!r.ok) { console.log(`[runner] the custom board isn't right:\n  ${r.errors.join('\n  ')}`); process.exit(2); }
    if (!devicesModule) BOARDS[r.board.base].attach(bus, {});
    const a = attachCustomParts(bus, r.board);
    for (const w of [...r.warnings, ...a.warnings]) console.log(`[runner] ${w}`);
    globalThis.customDevices = a.devices;           // for a devices module's report, if it wants them
}
await frame();
drain();
if (stageFat) {
    const fat = fatHost(ex, ex.memory);
    const put = (dir) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (e.name === 'boards' || e.name === 'node_modules' || e.name.startsWith('.') || existsSync(path.join(p, 'expected.txt'))) continue;
                put(p);
            } else if (e.isFile()) {
                const r = fat.write('/' + path.relative(wasiRoot, p).split(path.sep).join('/'), readFileSync(p));
                if (r !== 0) { console.error(`[runner] couldn't put ${p} on the FAT drive (FatFs ${r})`); return; }
            }
        }
    };
    put(path.dirname(path.resolve(programFile)));
    for (const d of stage) put(path.resolve(wasiRoot, d));
}

// Put the file path in the input buffer and start it.
const rel = '/' + path.relative(wasiRoot, path.resolve(root ? path.join(root, pyPath) : pyPath)).split(path.sep).join('/');
startFile(ex, rel);

let out = '';
const start = performance.now();
const IDLE = 0;  // cp_state: 1 = running code, 2 = REPL, 0 = idle
let sawRunning = false;
const limit = runFor !== null ? runFor : TIMEOUT_MS;
while (performance.now() - start < limit) {
    await frame();
    const text = drain();
    out += text;
    // A device script can start its clock when the program prints something (START_AFTER).
    if (text && devices && devices.onOutput) devices.onOutput(text, performance.now());
    const st = ex.cp_state();
    if (st !== IDLE) sawRunning = true;
    if (runFor === null && sawRunning && st === IDLE) break;
}
out += drain();
// Spilled serial output keeps arriving for a few frames after the program ends.
for (let quiet = 0; quiet < 3; ) {
    await frame();
    const more = drain();
    out += more;
    quiet = more ? 0 : quiet + 1;
}
const finished = runFor !== null || (ex.cp_state() === IDLE && sawRunning);
// The status-bar title (an OSC escape CircuitPython sends at every boot) is
// left out, since it carries the build's version string.
// Leave out the escape sequences the console doesn't show: the status-bar title,
// and what a deep sleep waits for (port/port_step.c).
process.stdout.write(out.replace(/\r/g, '').replace(/\x1b\]0;[^\x1b]*\x1b\\\n?/g, '').replace(/\x1b\]cpwasm;[^\x1b]*\x1b\\/g, ''));
// Devices can add lines about their own state (e.g. what a display shows).
if (devices && devices.report) {
    for (const line of await devices.report(bus, { program: programFile })) console.log(line);
}
console.log(`\n[runner] frames=${frames} finished=${finished} ms=${Math.round(performance.now() - start)}`);
process.exit(finished ? 0 : 2);
