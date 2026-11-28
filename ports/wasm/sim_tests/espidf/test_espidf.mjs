// espidf (CircuitPython's own binding over shims/espidf, common-hal/espidf and port/espidf.c) on the MagTag:
// get_total_psram() as the ESP port computes it (the MagTag's 2 MB: 2097152); erase_nvs() (no NVS here: None);
// IDFError and MemoryError, the binding's own types; the heap figures consistent (free within total, the largest
// block within free).  Those are the simulator's own C heap for now, not a MagTag's (FUTURE-WORK: measured values).
//   node sim_tests/espidf/test_espidf.mjs        (from ports/wasm, the MagTag built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('espidf-');
await writeFile(path.join(drive, 'code.py'), `import espidf
t = espidf.heap_caps_get_total_size()
f = espidf.heap_caps_get_free_size()
l = espidf.heap_caps_get_largest_free_block()
print("heap", t > 0, 0 < f <= t, 0 < l <= f)
print("psram", espidf.get_total_psram())
print("erase", espidf.erase_nvs())
print("types", issubclass(espidf.IDFError, OSError), issubclass(espidf.MemoryError, MemoryError))
try:
    raise espidf.IDFError("Invalid state")
except OSError as e:
    print("caught", repr(e))
print("done")
`);
const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 15000, until: () => /\ndone|Error:/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(/psram 2097152/.test(out), 'get_total_psram(): the MagTag\'s 2 MB (2097152), as the ESP port computes it', out);
check(/heap True True True/.test(out), 'the heap figures: free within total, the largest block within free (the simulator\'s C heap, for now)', out);
check(/erase None/.test(out), 'erase_nvs(): None (no NVS here)', out);
check(/types True True/.test(out) && /caught IDFError\('Invalid state',\)/.test(out), 'IDFError (an OSError) and MemoryError (a MemoryError): the binding\'s own types', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
