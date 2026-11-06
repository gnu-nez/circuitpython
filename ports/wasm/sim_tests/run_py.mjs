// run_py.mjs — run one .py file on the standard WASM build, frame by frame,
// the way the browser drives it, and print what the program printed.
//
//   node sim_tests/run_py.mjs build-standard-sdk34/circuitpython.wasm sim_tests/t1.py
//
// Exit code 0 = program finished (state went idle), 2 = timed out.

import { readFile } from 'node:fs/promises';
import { WASI } from 'node:wasi';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HardwareBus } from '../js/bus.mjs';

// Optional: --devices <module.mjs>, a module exporting setup(bus) that
// attaches JS device models (see js/bus.mjs) before the program runs.
const argv = process.argv.slice(2);
let devicesModule = null;
const di = argv.indexOf('--devices');
if (di >= 0) { devicesModule = argv[di + 1]; argv.splice(di, 2); }
const [wasmPath, pyPath, budgetArg] = argv;
const bus = new HardwareBus();
const registrations = [];
const BUDGET_US = Number(budgetArg || 8000);   // ~8 ms per frame, like the browser
const TIMEOUT_MS = 20000;

const wasm = await WebAssembly.compile(await readFile(wasmPath));
const wasi = new WASI({ version: 'preview1', preopens: { '/': process.cwd() } });
const imports = {
    ...wasi.getImportObject(),
    ffi: { request_frame: () => {}, notify: (type, pin, arg, data) => bus.notify(type, pin, arg, data) },
    hw: bus.imports(),
    port: {
        getCpuTemperature: () => 25000,
        getCpuVoltage: () => 3300,
        getMonotonicMs: () => Math.floor(performance.now()),
        registerPinListener: () => {},
        unregisterPinListener: () => {},
    },
    memfs: { register: (pathPtr, pathLen, dataPtr, dataSize) => registrations.push({ pathPtr, pathLen, dataPtr, dataSize }) },
    jsffi: new Proxy({}, { get: () => () => 0 }),  // stubs; only the browser variant imports these
};
const instance = await WebAssembly.instantiate(wasm, imports);
const ex = instance.exports;
try { wasi.initialize(instance); } catch {}

const tx = ex.cp_serial_tx_addr();
const TX_DATA = 4096 - 8;
function drain() {
    const view = new DataView(ex.memory.buffer);
    const bytes = new Uint8Array(ex.memory.buffer);
    let r = view.getUint32(tx + 4, true);
    const w = view.getUint32(tx, true);
    let s = '';
    while (r !== w) { s += String.fromCharCode(bytes[tx + 8 + r]); r = (r + 1) % TX_DATA; }
    view.setUint32(tx + 4, r, true);
    return s;
}
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
let frames = 0;
async function frame() {
    bus.tick(performance.now());
    ex.chassis_frame(Math.floor(performance.now() * 1000), BUDGET_US);
    frames++;
    await sleep(1);
}

ex.chassis_init();
bus.setMemory(ex.memory);
for (const r of registrations) {
    const name = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, r.pathPtr, r.pathLen));
    if (name === '/hal/gpio') bus.attachGpio(r.dataPtr, r.dataSize);
}
let devices = null;
if (devicesModule) {
    devices = await import(pathToFileURL(path.resolve(devicesModule)).href);
    await devices.setup(bus, { program: pyPath });
}
await frame();
drain();

// Put the file path in the input buffer and start it.
const rel = '/' + path.relative(process.cwd(), path.resolve(pyPath)).split(path.sep).join('/');
const enc = new TextEncoder().encode(rel);
new Uint8Array(ex.memory.buffer, ex.cp_input_buf_addr(), enc.length).set(enc);
ex.cp_exec(1, enc.length);

let out = '';
const start = performance.now();
const IDLE = 0;  // cp_state: 1 = running code, 2 = REPL, 0 = idle
let sawRunning = false;
while (performance.now() - start < TIMEOUT_MS) {
    await frame();
    out += drain();
    const st = ex.cp_state();
    if (st !== IDLE) sawRunning = true;
    if (sawRunning && st === IDLE) break;
}
out += drain();
// Spilled serial output keeps arriving for a few frames after the program ends.
for (let quiet = 0; quiet < 3; ) {
    await frame();
    const more = drain();
    out += more;
    quiet = more ? 0 : quiet + 1;
}
const finished = ex.cp_state() === IDLE && sawRunning;
process.stdout.write(out.replace(/\r/g, ''));
// Devices can add lines about their own state (e.g. what a display shows).
if (devices && devices.report) {
    for (const line of await devices.report(bus, { program: pyPath })) console.log(line);
}
console.log(`\n[runner] frames=${frames} finished=${finished} ms=${Math.round(performance.now() - start)}`);
process.exit(finished ? 0 : 2);
