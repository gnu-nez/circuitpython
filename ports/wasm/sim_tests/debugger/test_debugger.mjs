// The debugger (DEBUGGER=1 build; port/debugger.c) through the headless
// simulator: a breakpoint in a function, the stack with its arguments, an
// expression, step over, step out, globals, and running on to the end.
//   node sim_tests/debugger/test_debugger.mjs [build-standard-debug/circuitpython.wasm]
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';
// The debugger stops by suspending the whole WebAssembly stack (JSPI): without it, skip.
if (!(typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function')) { console.log('SKIP the debugger needs JSPI (Node.js 26 or later)'); console.log('== skipped (needs JSPI)'); process.exit(0); }

const WASM = process.argv[2] || 'build-standard-debug/circuitpython.wasm';
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const drive = await tempDir('dbg-');
await writeFile(path.join(drive, 'code.py'), [
    'def add(a, b):',              // 1
    '    c = a + b',               // 2
    '    return c',                // 3
    '',                            // 4
    'total = 0',                   // 5
    'for i in range(3):',          // 6
    '    total = add(total, i)',   // 7
    'print("total", total)',       // 8
].join('\n'));
const sim = new Simulator({ board: process.env.BOARD || 'generic', drive, wasmPath: WASM });
await sim.start();
const dbg = sim.debug;
check(dbg !== null, 'the debug build has the debugger exports');
dbg.setBreakpoints([{ file: '/code.py', line: 2 }]);
sim.runFile('/code.py');
const stop = async (what) => {
    await sim.waitFor({ timeoutMs: 10000, until: () => dbg.stopped() || sim.state().phase !== 'code' });
    const s = dbg.state();
    return s.stopped ? s : (console.log(`  (not stopped: ${what})`), s);
};
let s = await stop('breakpoint');
const top = s.frames?.[0], caller = s.frames?.[1];
check(s.reason === 'breakpoint' && top?.function === 'add' && top?.line === 2 && top?.args?.a === '0' && top?.args?.b === '0',
    `breakpoint: ${top?.function} line ${top?.line} args ${JSON.stringify(top?.args)}`);
check(caller?.function === '<module>' && caller?.line === 7 && s.globals?.total === '0' && s.globals?.i === '0',
    `the caller ${caller?.function} line ${caller?.line}, globals total=${s.globals?.total} i=${s.globals?.i}`);
const ev = dbg.eval('a + b + 100');
check(ev.result === '100', `evaluate a + b + 100 -> ${JSON.stringify(ev)}`);
check(/NameError/.test(dbg.eval('nope').error || ''), `an expression's error comes back: ${dbg.eval('nope').error}`);
dbg.resume('over');
s = await stop('step over');
check(s.reason === 'step' && s.frames?.[0]?.function === 'add' && s.frames?.[0]?.line === 3, `step over: ${s.frames?.[0]?.function} line ${s.frames?.[0]?.line}`);
dbg.resume('out');
s = await stop('step out');
check(s.reason === 'step' && s.frames?.[0]?.function === '<module>' && s.frames?.length === 1, `step out: back in ${s.frames?.[0]?.function} line ${s.frames?.[0]?.line}`);
dbg.resume('continue');
s = await stop('the breakpoint again');
check(s.reason === 'breakpoint' && s.frames?.[0]?.args?.b === '1', `continue: the breakpoint again, b=${s.frames?.[0]?.args?.b}`);
dbg.setBreakpoints([]);
dbg.resume('continue');
await sim.waitFor({ timeoutMs: 10000, until: () => sim.state().phase !== 'code' });
check(/total 3/.test(sim.readConsole({ all: true })), 'without breakpoints it runs to the end: total 3');
sim.close();
// Breakpoints set before the build's first frame, as a debugger sets them as soon as the board
// exists, and a file name the VM can't take (over 255 bytes): neither stops the build (review
// finding R22: the names were interned with no heap yet, or with no handler for the error, and
// either way it ended in abort()).
{
    const { readFileSync } = await import('node:fs');
    const { bootBuild } = await import('../../js/node-host.mjs');
    const { HardwareBus } = await import('../../js/bus.mjs');
    const { makeDebugger } = await import('../../js/debugger.mjs');
    let early = 'not tried', long = 'not tried';
    try {
        const { ex } = await bootBuild(await WebAssembly.compile(readFileSync(WASM)), { root: drive, bus: new HardwareBus(), jspi: false });
        const d = makeDebugger(ex);
        d.setBreakpoints([{ file: '/code.py', line: 2 }]);
        early = 'set';
        for (let i = 0; i < 5; i++) ex.chassis_frame((performance.now() * 1000) | 0, 0);
        d.setBreakpoints([{ file: '/code.py', line: 3 }, { file: '/' + 'x'.repeat(300) + '.py', line: 1 }]);
        for (let i = 0; i < 5; i++) ex.chassis_frame((performance.now() * 1000) | 0, 0);
        long = 'refused';
    } catch (e) { if (early !== 'set') early = String(e.message || e); else long = String(e.message || e); }
    check(early === 'set' && long === 'refused', `breakpoints before the first frame: ${early}; a file name of 300 bytes: ${long}`);
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
// The process ends by itself (the simulator is closed, nothing is left running): process.exit() here,
// straight after the last check has compiled the build again, left Node 26.13.1 waiting for one of
// its own threads about once in 85 runs on the PyPortal's debug build, the test's output complete
// and the process never ending (review finding R54).
process.exitCode = failed ? 1 : 0;
