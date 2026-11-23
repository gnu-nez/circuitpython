// select.select() as CircuitPython has it on a full build (py/circuitpy_mpconfig.mk: MICROPY_PY_SELECT_SELECT follows
// MICROPY_PY_SELECT, which follows MICROPY_PY_ASYNCIO and MICROPY_PY_ASYNC_AWAIT, which follows CIRCUITPY_FULL_BUILD).
// The port had it off until the fidelity gate compared make-set settings (tools/audit_mpconfig.py --real).  On the
// MagTag: select.select exists; with nothing to wait on it returns three empty lists; sys.stdin isn't readable while the
// serial is idle, and is once the host types; select.poll agrees.
//   node sim_tests/select/test_select.mjs [board]       (from ports/wasm, the board built; the MagTag by default)
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Simulator } from '../../mcp/simulator.mjs';

const BOARD = process.argv[2] || 'adafruit_magtag_2.9_grayscale';
let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = mkdtempSync(path.join(os.tmpdir(), 'select-'));
writeFileSync(path.join(drive, 'code.py'), `import select, sys
print("has select.select:", hasattr(select, "select"))
print("empty:", select.select([], [], [], 0))
r, w, x = select.select([sys.stdin], [], [], 0)
print("stdin idle readable:", len(r))
p = select.poll()
p.register(sys.stdin, select.POLLIN)
print("poll idle:", len(p.poll(0)))
print("waiting")
r, w, x = select.select([sys.stdin], [], [], 5)
print("stdin typed readable:", len(r), r and r[0] is sys.stdin)
print("poll typed:", len(p.poll(0)))
print("got:", sys.stdin.read(1))
print("done")
`);
const sim = new Simulator({ board: BOARD, drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 15000, until: () => /waiting|Error:/.test(sim.readConsole({ all: true })) });
sim.typeInput('k');
await sim.waitFor({ timeoutMs: 15000, until: () => /(^|\n)done[\r\n]|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(!/Traceback/.test(out), 'the program runs without an error', out);
check(/has select.select: True/.test(out), 'select.select exists (a full build: MICROPY_PY_SELECT_SELECT follows MICROPY_PY_SELECT)', out);
check(/empty: \(\[\], \[\], \[\]\)/.test(out), 'select.select([], [], [], 0) returns three empty lists', out);
check(/stdin idle readable: 0/.test(out) && /poll idle: 0/.test(out), 'sys.stdin isn\'t readable while the serial is idle (select and poll)', out);
// A key typed while select.select waits in C: only a host that can suspend the whole stack (JSPI) gets a turn then.
if (typeof WebAssembly.Suspending === 'function') {
    check(/stdin typed readable: 1 True/.test(out) && /poll typed: 1/.test(out) && /got: k/.test(out), 'JSPI: typed while select.select waits, sys.stdin is readable in that wait (the wait gives the host its frames), poll agrees, the character reads', out);
} else {
    check(/poll typed: 1/.test(out) && /got: k/.test(out), 'the typed character is there after the wait (poll sees it, read gets it)', out);
    console.log('SKIP sys.stdin readable during select.select\'s wait: this host can\'t suspend (no JSPI), so the wait spins in C, as time.sleep does there');
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
