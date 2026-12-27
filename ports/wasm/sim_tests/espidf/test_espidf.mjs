// espidf (CircuitPython's own binding over shims/espidf, common-hal/espidf and port/espidf.c) on the MagTag:
// get_total_psram() as the ESP port computes it (the MagTag's 2 MB: 2097152); erase_nvs() (no NVS here: None);
// IDFError and MemoryError, the binding's own types; the heap figures a real MagTag's at the start of code.py
// (11.0.1: free 2201532, largest free block 2064384; the total 10.3.2's, 2245644), and moving as the program's use
// does: a bytearray in the GC heap (the pool, PSRAM on the board) and one in internal RAM each take their bytes from
// the free size, and the first from the largest block.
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
print("heap", t, f, l)
import gc, microcontroller
big = bytearray(400000)
f2 = espidf.heap_caps_get_free_size()
l2 = espidf.heap_caps_get_largest_free_block()
print("pool", f - f2 >= 400000, f - f2 < 420000, l - l2 >= 400000, l2 <= f2)
with microcontroller.internal_memory:
    small = bytearray(20000)
f3 = espidf.heap_caps_get_free_size()
print("internal", f2 - f3 >= 20000, f2 - f3 < 40000, espidf.heap_caps_get_largest_free_block() == l2)
print("total", espidf.heap_caps_get_total_size() == t)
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
check(/heap 2245644 2201532 2064384\b/.test(out), 'the heap figures at the start of code.py: a real MagTag\'s (total 2245644, free 2201532, largest free block 2064384)', out);
check(/pool True True True True/.test(out), 'a 400000-byte bytearray (the GC heap grows into the pool): free and the largest block each down by its size', out);
check(/internal True True True/.test(out), 'a 20000-byte bytearray inside microcontroller.internal_memory: free down by its area, the largest block (PSRAM\'s) unchanged', out);
check(/total True/.test(out), 'the total unchanged by use', out);
check(/erase None/.test(out), 'erase_nvs(): None (no NVS here)', out);
check(/types True True/.test(out) && /caught IDFError\('Invalid state',\)/.test(out), 'IDFError (an OSError) and MemoryError (a MemoryError): the binding\'s own types', out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
