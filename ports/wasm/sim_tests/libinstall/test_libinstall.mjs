// The library installer (D35): js/libinstall.mjs against an index tools/make_library_index.py makes from the bundle
// (--only: a few libraries and what they require), and end to end on the simulated Pico 2 W (whose real firmware
// freezes no library): what a program needs (its build's modules.json for what the board has), installed into the
// drive's /lib as .mpy, and the program then runs with adafruit_display_text and asyncio from /lib.
//   CPWASM_BUNDLE_LIB=.../lib node sim_tests/libinstall/test_libinstall.mjs      (from ports/wasm; the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { importsOf, missingLibraries, installLibraries, importErrorModule } from '../../js/libinstall.mjs';
import { Simulator } from '../../mcp/simulator.mjs';

const LIB = process.env.CPWASM_BUNDLE_LIB;
if (!LIB) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
const BUILD = 'build-raspberry_pi_pico2_w-browser';
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got)); } };
const out = tempDir('libindex-');
execFileSync('python3', ['tools/make_library_index.py', '--bundle', path.dirname(LIB), '--out', out,
    '--only', 'adafruit_display_text,asyncio,adafruit_io,neopixel'], { stdio: 'pipe' });
const index = JSON.parse(readFileSync(path.join(out, 'index.json'), 'utf8'));
check(index.libraries.adafruit_display_text.requires.join() === 'adafruit_bitmap_font,adafruit_ticks', "the index: adafruit_display_text's requirements, from the bundle's", index.libraries.adafruit_display_text.requires);

const src = `"""A docstring: import fake_from_docstring."""
import time, board  # import fake_from_comment
import neopixel
import asyncio
from adafruit_display_text import label
try:
    from adafruit_io.adafruit_io import IO_HTTP
except ImportError:
    pass
import not_a_real_library
`;
const imps = importsOf(src);
check(['neopixel', 'asyncio', 'adafruit_display_text', 'adafruit_io', 'not_a_real_library'].every((n) => imps.includes(n)) && !imps.includes('fake_from_docstring') && !imps.includes('fake_from_comment'), 'imports: try-guarded included, docstring and comment ignored', imps);
const mods = JSON.parse(readFileSync(path.join(BUILD, 'modules.json'), 'utf8'));
const boardHas = new Set([...mods.builtin, ...mods.frozen]);
check(boardHas.has('adafruit_pixelbuf') && !boardHas.has('neopixel') && !boardHas.has('asyncio'), "the Pico 2 W's modules.json: pixelbuf built in; neopixel and asyncio not (its real firmware freezes none)", [...boardHas].filter((n) => /pixelbuf|neopixel|asyncio/.test(n)));
const need = await missingLibraries(imps, index, { boardHas });
check(JSON.stringify(need.install) === JSON.stringify(['neopixel', 'adafruit_ticks', 'asyncio', 'adafruit_bitmap_font', 'adafruit_display_text', 'adafruit_connection_manager', 'adafruit_minimqtt', 'adafruit_io']), 'what the program needs, each after its requirements, pixelbuf skipped (built in)', need.install);
check(JSON.stringify(need.notInBundle) === JSON.stringify(['not_a_real_library']), 'an import neither the board nor the bundle has: reported, not installed', need.notInBundle);
const magtag = new Set([...boardHas, 'neopixel', 'adafruit_display_text', 'adafruit_connection_manager', 'adafruit_requests', 'adafruit_fakerequests', 'adafruit_lis3dh', 'adafruit_portalbase']);
const mt = await missingLibraries(imps, index, { boardHas: magtag });
check(!mt.install.includes('neopixel') && !mt.install.includes('adafruit_display_text') && mt.install.includes('asyncio'), "with the MagTag's frozen seven, those aren't installed", mt.install);
check(importErrorModule("ImportError: no module named 'adafruit_display_text.label'") === 'adafruit_display_text', "an ImportError's module, at its top level", null);

// End to end: a drive whose /lib already has an adafruit_ticks.mpy of the user's own (kept, not replaced).
const drive = tempDir('libinstall-');
mkdirSync(path.join(drive, 'lib'));
const own = readFileSync(path.join(out, 'adafruit_ticks.mpy'));
writeFileSync(path.join(drive, 'lib', 'adafruit_ticks.mpy'), own);
const program = `import terminalio, asyncio
from adafruit_display_text import label
t = label.Label(terminalio.FONT, text="hi", color=0xFF0000)
async def f():
    await asyncio.sleep(0.05)
    return 42
print("label", t.text, "from", label.__file__)
print("asyncio", asyncio.run(f()), "from", asyncio.__file__)
print("done")
`;
writeFileSync(path.join(drive, 'code.py'), program);
const need2 = await missingLibraries(importsOf(program), index, { boardHas, driveHas: async (n) => existsSync(path.join(drive, 'lib', n + '.mpy')) || existsSync(path.join(drive, 'lib', n)) });
check(JSON.stringify(need2.install) === JSON.stringify(['asyncio', 'adafruit_bitmap_font', 'adafruit_display_text']), "the drive's own adafruit_ticks counts as there", need2.install);
const r = await installLibraries([...need2.install, 'adafruit_ticks'], index, {
    fetchFile: async (f) => readFileSync(path.join(out, f)),
    readFile: async (p) => (existsSync(path.join(drive, p)) ? readFileSync(path.join(drive, p)) : null),
    writeFile: async (p, b) => { mkdirSync(path.dirname(path.join(drive, p)), { recursive: true }); writeFileSync(path.join(drive, p), b); } });
check(r.kept.includes('/lib/adafruit_ticks.mpy') && r.written.includes('/lib/asyncio/core.mpy') && r.written.includes('/lib/adafruit_display_text/label.mpy'), 'installed into /lib; the existing adafruit_ticks.mpy kept, not replaced', r);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 20000, until: () => /(^|\n)done[\r\n]|Error/.test(sim.readConsole({ all: true })) });
const con = sim.readConsole({ all: true });
sim.close();
check(/label hi from \/lib\/adafruit_display_text\/label\.mpy/.test(con), 'the program runs: adafruit_display_text from /lib', con);
check(/asyncio 42 from \/lib\/asyncio\/__init__\.mpy/.test(con), "the program runs: CircuitPython's asyncio from /lib (none frozen)", con);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
