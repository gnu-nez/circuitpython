// An exception that nothing handles (review finding R35): raised outside the program's own
// handlers, it reached the frame's landing (port/main.c), which took it for a pause; the next
// frame ran the same step again (a finished program's bytecode, a finished REPL statement).
// A program reaches it when printing its traceback raises (the exception's argument's __repr__
// raises): on a board that ends in nlr_jump_fail, a restart into safe mode.  The simulator prints
// it, says so, and stops the board for good: it runs nothing more, from code.py or the prompt.
//   node sim_tests/repl/test_error_nothing_handles.mjs
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BAD = 'class Bad:\n    def __repr__(self):\n        raise ValueError("bad repr")\n';
const board = async (code) => {
    const drive = await tempDir('r35-');
    await writeFile(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'generic', drive });
    await sim.start();
    return sim;
};
const stoppedSaid = (log) => /\[sim\] An error that nothing handles/.test(log) && /ValueError: bad repr/.test(log)
    && /\[sim\] The board stopped/.test(log);

// From code.py.
{
    const sim = await board(BAD + 'print("before")\nraise Exception(Bad())\n');
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 5000, until: () => /The board stopped|exceptions must derive|Code done/.test(sim.log) }).catch(() => {});
    await wait(300);
    const log = sim.log;
    check(stoppedSaid(log) && !/exceptions must derive|Code done running/.test(log) && sim.state().phase === 'safe_mode',
        `code.py: the error is printed and the board stops, not "Code done running." (phase ${sim.state().phase}): ${JSON.stringify(log.slice(log.indexOf('before')).slice(0, 400))}`);
    const frames = sim.frames, before = sim.log.length;
    await wait(300);
    let refused = '';
    try { sim.runFile('/code.py'); } catch (e) { refused = e.message; }
    await wait(300);
    check(/stopped/.test(refused) && sim.log.length === before && sim.state().phase === 'safe_mode',
        `then nothing more runs: running code.py again is refused (${JSON.stringify(refused)}), the console says nothing more (${sim.frames - frames} frames later)`);
    sim.close();
}

// At the prompt.
{
    const sim = await board('');
    sim._ex.cp_start_repl();
    await sim.waitFor({ timeoutMs: 5000, until: () => />>> $/.test(sim.log) });
    const type = (s) => { for (const b of new TextEncoder().encode(s)) sim._ex.cp_serial_push(b); };
    type('\x05'); await wait(100);                   // paste mode: no auto-indent
    type((BAD + 'raise Exception(Bad())\n').replace(/\n/g, '\r'));
    type('\x04');
    await sim.waitFor({ timeoutMs: 5000, until: () => /The board stopped|exceptions must derive/.test(sim.log) }).catch(() => {});
    await wait(300);
    const log = sim.log;
    check(stoppedSaid(log) && !/exceptions must derive/.test(log) && sim.state().phase === 'safe_mode',
        `the REPL: the error is printed and the board stops (phase ${sim.state().phase}): ${JSON.stringify(log.slice(log.lastIndexOf('raise Exception')).slice(0, 400))}`);
    const before = sim.log.length;
    type('print(6 * 7)\r');
    await wait(500);
    check(sim.log.length === before, `then the prompt takes nothing (not even the echo): ${JSON.stringify(sim.log.slice(before))}`);
    sim.close();
}

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exitCode = failed ? 1 : 0;
