// In the page's worker mode the base board's devices are made in the worker, and the page's twins of them have their
// classes' methods (a display's paint, a sensor's set) only when the page has imported the module each class comes from:
// js/worker/remote-board.mjs's DEVICE_MODULES.  Every module a board's devices come from (js/boards/*.mjs) must be on
// it.  (A custom board's parts don't need it: the page attaches each part by running the same module function on its
// own side, so their twins are their classes' instances.  Commit 400 thought otherwise and added nine parts' modules;
// the page test, the DVI monitor painting in worker mode without them, showed it wrong: 401.)
//   node sim_tests/custom/test_twin_classes.mjs        (from ports/wasm)
import { readFileSync, readdirSync } from 'node:fs';
const listed = new Set([...readFileSync('js/worker/remote-board.mjs', 'utf8').match(/const DEVICE_MODULES = \[([\s\S]*?)\];/)[1].matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]));
const used = new Map();
for (const f of readdirSync('js/boards')) if (f.endsWith('.mjs')) for (const m of readFileSync(`js/boards/${f}`, 'utf8').matchAll(/devices\/([a-z0-9_]+)\.mjs/g)) used.set(m[1], `js/boards/${f}`);
const missing = [...used].filter(([m]) => !listed.has(m));
console.log(`${missing.length ? 'FAIL' : 'PASS'} every device module a board uses is on the page's list (${used.size} used, ${listed.size} listed)${missing.length ? ': missing ' + missing.map(([m, f]) => `${m} (${f})`).join(', ') : ''}`);
console.log(missing.length ? '== FAILED (1 failed)' : '== all passed (0 failed)');
process.exit(missing.length ? 1 : 0);
