// sim_tests/analyzer/test_module_directives.mjs — the logic analyzer's directives in an imported
// module (port/file_reader.c passes every file it compiles through the filter): code.py imports
// lib/probe_mod.py, whose function has directives; they reach the host with the module's file and
// lines, a mark lands in the recording there, and code.py's own still work.
//   node sim_tests/analyzer/test_module_directives.mjs [build-standard-sdk34/circuitpython.wasm]
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../../mcp/simulator.mjs';
import { LogicRecorder } from '../../js/analyzer/recorder.mjs';
import { applyToRecorder } from '../../js/analyzer/directives.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const wasmPath = path.resolve(root, process.argv[2] || 'build-adafruit_magtag_2.9_grayscale-browser/circuitpython.wasm');
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

const drive = tempDir('lm-');
mkdirSync(path.join(drive, 'lib'));
writeFileSync(path.join(drive, 'lib', 'probe_mod.py'), [
    'import time',
    'def go():',
    '    # logic: mark inside the module',
    '    time.sleep(0.01)',
    '    x = 1  # logic: mark after a statement in the module',
    '    return x',
    ''].join('\n'));
writeFileSync(path.join(drive, 'code.py'), [
    'import probe_mod',
    '# logic: mark in code.py',
    'print("got", probe_mod.go())',
    ''].join('\n'));
const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive, wasmPath });
await sim.start();
const rec = new LogicRecorder(sim.bus);
rec.start();
const got = [];
sim.onLogic = (d) => { got.push(d); applyToRecorder(d, rec); };
sim.runFile('/code.py');
const t0 = performance.now();
while (!/got 1|Error/.test(sim.log) && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 50));
await new Promise((r) => setTimeout(r, 100));
rec.stop();
sim.close();
const seen = got.filter((d) => d.cmd === 'mark').map((d) => `${d.path || 'code.py'}:${d.line} ${d.arg}`);
check(/got 1/.test(sim.log), `the program ran with its module's directives in place: ${(sim.log.match(/got 1|\w*Error.*/) || ['(nothing)'])[0]}`);
check(seen.join(' | ') === 'code.py:2 in code.py | lib/probe_mod.py:3 inside the module | lib/probe_mod.py:5 after a statement in the module',
    `each directive reached the host, with its file and line: ${seen.join(' | ')}`);
const marks = rec.events.filter((e) => e.kind === 'mark').map((e) => `${e.label}@${e.path || 'code.py'}:${e.line}`);
check(marks.includes('inside the module@lib/probe_mod.py:3'), `the module's mark is in the recording, with its file: ${marks.join(', ')}`);
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
