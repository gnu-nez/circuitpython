// The board speed setting ("about the real board", js/speed.mjs) gives the VM a share of the
// time, not a fixed share of each frame: the same budget runs a loop at about the same speed
// whether frames come every 4 ms or every 16 ms.  (A fixed share of each frame made the board's
// speed follow the frame rate, which a browser doesn't keep steady: review finding R2.  The old
// code ran 5.6 times as fast at 4 ms.  The new one isn't exactly even: the host runs code a little
// slower after idling between frames, the 16 ms frames 20 to 30% slower, with noise on top: 0.77
// to 1.57 times as fast in 12 runs on the two-core VM.)
//   node sim_tests/boards/circuitplayground_express/test_speed.mjs
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const drive = await tempDir('cpx-speed-');
await writeFile(path.join(drive, 'code.py'), '');
const sim = new Simulator({ board: 'circuitplayground_express', drive });
await sim.start();

const loop = (n) => `import time\nt = time.monotonic_ns()\nfor i in range(${n}):\n    pass\nprint("lps", ${n} * 1000000000 // max(1, time.monotonic_ns() - t))\n`;
await sim.runForOutput(loop(300000));                     // warms up the interpreter, at full speed

// The loop at one budget, with the frames run here, one every intervalMs.
async function paced(budgetUs, intervalMs) {
    sim.setBudget(budgetUs);
    sim.pause(true);
    const from = sim.log.length;
    await sim.execString(loop(200000));
    const t0 = performance.now();
    while (sim.state().phase === 'code' && performance.now() - t0 < 30000) {
        await sim.step();
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    sim.pause(false);
    const m = sim.log.slice(from).match(/lps (\d+)/);
    return m ? Number(m[1]) : 0;
}

const BUDGET = 600;                                       // µs for each 1/60 s: about 4% of the time
const fast = await paced(BUDGET, 4), slow = await paced(BUDGET, 16);
const ratio = fast / slow;
check(fast > 0 && slow > 0 && ratio > 0.5 && ratio < 2,
    `a ${BUDGET} µs budget runs a loop at ${fast} a second with a frame every 4 ms and ${slow} with one every 16 ms (x${ratio.toFixed(2)})`);
sim.setBudget(8000);
const full = await sim.runForOutput(loop(300000));
const fullLps = Number(full.match(/lps (\d+)/)?.[1] || 0);
check(fullLps > 4 * slow, `full speed is still the whole frame: ${fullLps} a second`);

sim.close();
console.log(failed ? `== ${failed} failed` : '== all passed');
process.exitCode = failed ? 1 : 0;
