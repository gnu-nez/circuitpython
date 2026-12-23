// samd (CircuitPython's own binding and SAMD51 clock code over static registers, port/samd_clocks.c) on the PyPortal:
// samd.clock as a board reports it after boot (clock_init() with the PyPortal's arguments, USB connected to GCLK1):
// the DFLL 48 MHz, DPLL0 120 MHz from it (through GCLK5), the CPU 120 MHz from DPLL0, USB 48 MHz from the DFLL, the
// RTC 32768 Hz from OSCULP32K, no XOSC0; 53 clocks.
//   node sim_tests/samd/test_samd.mjs        (from ports/wasm, the PyPortal built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('samd-');
await writeFile(path.join(drive, 'code.py'), `import samd
c = samd.clock
for n in ("DFLL", "DPLL0", "XOSC0", "OSCULP32K", "USB", "CPU", "RTC"):
    k = getattr(c, n)
    print(n, k.enabled, k.frequency, k.parent)
print("count", len([n for n in dir(c) if not n.startswith("_")]))
print("done")
`);
const sim = new Simulator({ board: 'adafruit_pyportal', drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 15000, until: () => /\ndone|Error/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(/DFLL True 48000000 None/.test(out) && /DPLL0 True 120000000 samd\.clock\.DFLL/.test(out), 'the DFLL at 48 MHz; DPLL0 at 120 MHz from it (through GCLK5), as clock_init leaves them', out);
check(/CPU False 120000000 samd\.clock\.DPLL0/.test(out), 'the CPU at 120 MHz from DPLL0 (its enabled: SysTick\'s, as CircuitPython reports it)', out);
check(/USB True 48000000 samd\.clock\.DFLL/.test(out), 'USB at 48 MHz from the DFLL (GCLK1, connected by the supervisor at boot)', out);
check(/RTC False 32768 samd\.clock\.OSCULP32K/.test(out) && /XOSC0 False 0 None/.test(out) && /OSCULP32K True 32768/.test(out), 'the RTC from OSCULP32K (no 32 kHz crystal on a PyPortal), no XOSC0', out);
check(/count 53/.test(out), 'samd.clock: the SAMD51 binding\'s 53 clocks', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
