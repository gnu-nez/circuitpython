// A program's output is all out before it ends, as on a board (whose print waits for USB to take the bytes): a
// program ending with one print far larger than the serial ring takes in a frame (port/serial.c spills the rest,
// moved into the ring each frame) isn't reported ended until the host has read it all (port_step.c:
// SUB_FLUSH_OUTPUT).  Read the moment the program is reported ended, the whole of it is there, every time.
// (It was cut short there before: CircuitPython's bitmapfilter_ironbow, 4 of 10 runs.)
//   node sim_tests/serial/test_final_burst.mjs        (from ports/wasm; the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { Simulator } from '../../mcp/simulator.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', got); } };
const drive = tempDir('final-burst-');
try {
    // 500 lines of 80 block characters (3 bytes each in UTF-8): about 120 KB in one print, then the end.
    writeFileSync(path.join(drive, 'burst.py'), 'print("\\n".join("%03d " % i + "\\u2588" * 76 for i in range(500)))\nprint("END")\n');
    const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, wasmPath: process.env.WASM || null });
    await sim.start();
    for (let run = 1; run <= 5; run++) {
        sim.readConsole();
        const before = sim.readConsole({ all: true }).length;
        sim.runFile('/burst.py', { announceEnd: false });
        await sim.waitFor({ timeoutMs: 60000, minMs: 50, until: () => sim.state().phase !== 'code' });
        const out = sim.readConsole({ all: true }).slice(before);
        const lines = out.split(/\r?\n/).filter((l) => /^\d{3} /.test(l));
        const whole = lines.length === 500 && lines[499].startsWith('499 ') && /(^|\n)END\r?\n/.test(out)
            && lines.every((l, i) => l.startsWith(String(i).padStart(3, '0') + ' ') && l.length === 80);
        check(whole, `run ${run}: all 500 lines, in order, and END, read the moment the program is reported ended`, `${lines.length} lines, the last ${JSON.stringify((lines[lines.length - 1] || '').slice(0, 12))}`);
    }
    sim.close();
} finally {
    rmSync(drive, { recursive: true, force: true });
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
