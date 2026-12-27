// run_py.mjs — run one .py file on a WASM build, frame by frame, the way the browser drives it, and
// print what the program printed.  The board is MCP's simulator (mcp/simulator.mjs), the one host
// every Node test and the MCP server use; this file is its command line for the suites (run_all.sh).
//
//   node sim_tests/run_py.mjs [options] build-standard-sdk34/circuitpython.wasm sim_tests/t1.py [budget-us]
//
//   --devices M.mjs  a module exporting setup(bus, {program}) that wires the board's device models
//                    (and optionally runFor(), onOutput(text, now), atEnd(bus, {program}) when the
//                    program has just ended, report(bus, {program}))
//   --root DIR       the folder seen as "/" (a CIRCUITPY drive, filled from it at power-on); the
//                    program's path is then relative to it
//   --stage DIR      without --root: another folder (from the current one) put on the drive
//   --run-for MS     keep running for that long even if the program ends or sleeps
//   --custom F.json  a custom board (js/custom/board.mjs): its base board's devices (unless --devices
//                    wires the board) and then its parts; the wasm should be the base board's build
//
// Exit code 0 = the program finished (or ran for --run-for), 2 = timed out.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Simulator, BOARDS } from '../mcp/simulator.mjs';

const argv = process.argv.slice(2);
let devicesModule = null, root = null, runFor = null, customFile = null, net = null;
const stage = [];
for (const [flag, set] of [['--devices', (v) => { devicesModule = v; }], ['--root', (v) => { root = v; }],
    ['--stage', (v) => { stage.push(v); }], ['--run-for', (v) => { runFor = Number(v); }], ['--custom', (v) => { customFile = v; }],
    ['--net', (v) => { net = v; }]]) {           // --net standins | fetch | relay | node: the network on, with that backend
    let i;
    while ((i = argv.indexOf(flag)) >= 0) { set(argv[i + 1]); argv.splice(i, 2); }
}
const [wasmPath, pyPath, budgetArg] = argv;
const TIMEOUT_MS = 20000;

// A custom board: checked first; without --devices it decides the board (its base, wired by the simulator).
let custom = null;
if (customFile) {
    const { readCustomBoard } = await import('../js/custom/board.mjs');
    const r = readCustomBoard(await readFile(customFile, 'utf8'), { knownBases: Object.keys(BOARDS) });
    if (!r.ok) { console.log(`[runner] the custom board isn't right:\n  ${r.errors.join('\n  ')}`); process.exit(2); }
    custom = r;
}

// Without --root, the folder seen as "/" is the current one (the port's), no board-sized drive: it isn't
// copied in at power-on; the program's own folder (and --stage folders) are put on the drive instead.
const driveRoot = root ? path.resolve(root) : process.cwd();
const programFile = root ? path.join(root, pyPath) : pyPath;
// A devices module wires the board itself, at boot (before the first frame: a board's start-up, such as
// its display's init sequence, reaches its device models), and a custom board's parts after it.
let devices = null;
const attach = devicesModule ? async (bus) => {
    devices = await import(pathToFileURL(path.resolve(devicesModule)).href);
    await devices.setup(bus, { program: programFile });
    if (custom) {
        const { attachCustomParts } = await import('../js/custom/board.mjs');
        const a = attachCustomParts(bus, custom.board);
        globalThis.customDevices = a.devices;
        custom.warnings.push(...a.warnings);
    }
    return {};
} : null;
const sim = new Simulator({ board: custom && !devicesModule ? custom.board.base : null, custom: custom && !devicesModule ? custom.board : null,
    drive: driveRoot, wasmPath: path.resolve(wasmPath), seed: Boolean(root), quiet: true, attach,
    network: net ? { backend: net } : null });
let out = '';
sim.onOutput = (text) => { out += text; };
await sim.start();
sim.pause();                                      // this runner runs the frames, one at a time
sim.setBudget(Number(budgetArg || 8000));          // ~8 ms a frame, as in the browser
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
// A frame that doesn't end says so, as a [runner] line (left out of what a suite compares, shown when it fails): how
// long it's been in flight, whether it's still suspending (JSPI: each suspension waits up to 16 ms), the board's state
// and the output's end.  (A run under Node 26 that stayed in a frame with little CPU for minutes was the console's
// backpressure under JSPI: each suspension now moves the spilled output on, port/vm_abort.c's wasm_suspend.)
let frameStart = 0, lastSusp = 0;
const frame = async () => { frameStart = performance.now(); await sim.step(); frameStart = 0; await sleep(1); };
const watch = setInterval(() => {
    if (!frameStart || performance.now() - frameStart < 15000) return;
    const n = sim._jspi?.suspensions?.() ?? 0;
    console.log(`[runner] stuck: a frame in flight ${Math.round((performance.now() - frameStart) / 1000)} s; suspensions ${n} (+${n - lastSusp} ${lastSusp || n === 0 ? 'in 5 s' : 'since the start'}); ` +
        `state ${sim._ex.cp_state()}; frames ${sim.frames}; output's end ${JSON.stringify(out.slice(-60))}`);
    lastSusp = n;
}, 5000);
watch.unref();
if (devices && runFor === null && devices.runFor) runFor = devices.runFor({ program: programFile }) ?? null;
for (const w of custom ? [...custom.warnings, ...sim.customWarnings.filter((w) => !custom.warnings.includes(w))] : []) console.log(`[runner] ${w}`);
await frame();
if (!root) sim.stageFolders([path.dirname(path.resolve(programFile)), ...stage.map((d) => path.resolve(driveRoot, d))], { from: driveRoot });

// Run it, and watch the board's state: running (1), the REPL (2), idle (0).
out = '';
const frames0 = sim.frames;
const rel = '/' + path.relative(driveRoot, path.resolve(programFile)).split(path.sep).join('/');
sim.runFile(rel, { announceEnd: false });
const start = performance.now(), limit = runFor !== null ? runFor : TIMEOUT_MS;
let seen = 0, sawRunning = false;
while (performance.now() - start < limit) {
    await frame();
    if (devices?.onOutput && out.length > seen) devices.onOutput(out.slice(seen), performance.now());
    seen = out.length;
    const st = sim._ex.cp_state();
    if (st !== 0) sawRunning = true;
    if (runFor === null && sawRunning && st === 0) break;
}
// The program has just ended: a devices module that wants its devices as the program left them (an
// e-paper display, before the board refreshes it to the terminal) looks now.
if (runFor === null && devices?.atEnd) devices.atEnd(sim.bus, { program: programFile });
// Spilled serial output keeps arriving for a few frames after the program ends.
for (let quiet = 0, n = out.length; quiet < 3;) {
    await frame();
    quiet = out.length > n ? 0 : quiet + 1;
    n = out.length;
}
const finished = runFor !== null || (sim._ex.cp_state() === 0 && sawRunning);
// What the console doesn't show: what a deep sleep waits for (port/port_step.c) is already left out
// by the simulator, with the status-bar title.
process.stdout.write(out);
if (devices?.report) for (const line of await devices.report(sim.bus, { program: programFile })) console.log(line);
console.log(`\n[runner] frames=${sim.frames - frames0} finished=${finished} ms=${Math.round(performance.now() - start)}`);
sim.close();
// The process ends by itself, once what was written to stdout has gone (to a pipe the writes are asynchronous, and
// a pending write keeps it running).  A device model's handle left open would keep it running: it exits 5 s later.
process.exitCode = finished ? 0 : 2;
setTimeout(() => process.stdout.write("[runner] the process didn't end by itself: exited 5 s after the program\n", () => process.exit()), 5000).unref();
