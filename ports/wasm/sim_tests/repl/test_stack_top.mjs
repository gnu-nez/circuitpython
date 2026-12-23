// The C stack check measures from the top of the WebAssembly stack, wherever the VM was started.
// It used to measure from a local in core_init, wherever that ran: at the first frame, or (the
// page's editor reading code.py as soon as the board exists, which can come before the first
// frame) inside the host's drive call (cp_fat_read and the others start the VM themselves,
// port/fat_seed.c), deeper.  A frame's own code above that point measured a negative depth, which
// the unsigned check took for a huge one: printing the KeyboardInterrupt of a program stopped
// with Ctrl-C raised "maximum recursion depth exceeded", an error nothing handles (the board
// stopped, review finding R35's landing).  On the page that was the Run button, stopping a
// running program, now and then (Electron 33: the CPX Crickit check, about 1 run in 20).
//   node sim_tests/repl/test_stack_top.mjs [build board]
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';

// The CPX's build by default: its frames are the sizes at which the old measure failed (the
// listing case; other builds' frames happened to keep the program's code below it).
const wasmPath = process.argv[2] || 'build-circuitplayground_express-standard/circuitpython.wasm', boardName = process.argv[3] || 'circuitplayground_express';
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The page's order: the drive's listing (the Drive card) or a file read (the editor) before the
// first frame (Simulator.start runs this hook then).
const early = (call) => class extends Simulator {
    _loadDriveImage() {
        super._loadDriveImage();
        this.earlyRead = call(this.fat);
    }
};
const cases = [
    ['the VM started by a drive listing before the first frame', early((fat) => fat?.list('/'))],
    ['the VM started by a file read before the first frame', early((fat) => fat?.read('/code.py'))],
    ['the VM started by the first frame', Simulator],
];
for (const [label, Sim] of cases) {
    const drive = await tempDir('stack-');
    await writeFile(path.join(drive, 'code.py'), 'import time\nprint("running")\nwhile True:\n    time.sleep(0.005)\n');
    const sim = new Sim({ board: boardName, drive, wasmPath });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 5000, until: () => /running/.test(sim.log) }).catch(() => {});
    await wait(100);
    sim.interrupt();
    await sim.waitFor({ timeoutMs: 5000, until: () => /Code done running|board stopped|recursion/.test(sim.log) }).catch(() => {});
    const log = sim.log.slice(sim.log.indexOf('running'));
    check(/KeyboardInterrupt/.test(log) && /Code done running/.test(log) && !/recursion|board stopped/.test(log) && (Sim === Simulator || sim.earlyRead),
        `${label}: Ctrl-C prints the KeyboardInterrupt and the program ends: ${JSON.stringify(log.slice(0, 300))}`);
    sim.close();
}

console.log(failed ? `== FAILED (${failed} failed)` : '== all passed');
process.exitCode = failed ? 1 : 0;
