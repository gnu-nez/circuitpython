// In the page's worker mode a device's twin has its class's methods (a display's paint, a keyboard's type) only when
// the page has imported the module the class comes from: js/worker/remote-board.mjs's DEVICE_MODULES.  Every module a
// part's device comes from (js/custom/parts.mjs) and every module a board's devices come from (js/boards/*.mjs) must be
// on that list: nine weren't (2026-11-19: ds18b20, dvi_monitor, i2c_controller, mcp2515, ps2_keyboard, signal,
// spi_controller, ssd1306, ssd1327), their parts' screens and controls without methods on the page.
//   node sim_tests/custom/test_twin_classes.mjs        (from ports/wasm)
import { readFileSync, readdirSync } from 'node:fs';
const listed = new Set([...readFileSync('js/worker/remote-board.mjs', 'utf8').match(/const DEVICE_MODULES = \[([\s\S]*?)\];/)[1].matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]));
const used = new Map();
const note = (file, text) => { for (const m of text.matchAll(/devices\/([a-z0-9_]+)\.mjs/g)) used.set(m[1], file); };
note('js/custom/parts.mjs', readFileSync('js/custom/parts.mjs', 'utf8'));
for (const f of readdirSync('js/boards')) if (f.endsWith('.mjs')) note(`js/boards/${f}`, readFileSync(`js/boards/${f}`, 'utf8'));
const missing = [...used].filter(([m]) => !listed.has(m));
console.log(`${missing.length ? 'FAIL' : 'PASS'} every device module a part or board uses is on the page's list (${used.size} used, ${listed.size} listed)${missing.length ? ': missing ' + missing.map(([m, f]) => `${m} (${f})`).join(', ') : ''}`);
console.log(missing.length ? '== FAILED (1 failed)' : '== all passed (0 failed)');
process.exit(missing.length ? 1 : 0);
