// The page's kept drive on a FAT build (WASM_FAT_DRIVE=1; skipped without build-magtag-fat): a file the
// page wrote survives a reload (the drive from the browser's own storage, js/fat-store.mjs), and a demo's
// files don't stay on it (back to the drive's code.py, the board starts again from the stored drive).
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/fat_persist.mjs   (the page served on 127.0.0.1:8125)
import { createRequire } from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!existsSync(path.join(root, 'build-magtag-fat', 'circuitpython.wasm'))) { console.log('SKIP the page\'s kept drive (no build-magtag-fat)'); console.log('== skipped (no FAT build)'); process.exit(0); }
const require = createRequire(path.join(process.env.ELECTRON_DIR || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
const { _electron: electron } = require('playwright-core');
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', path.join(root, 'sim_tests/browser/electron-main.cjs')] });
const page = await app.firstWindow();
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const url = 'http://127.0.0.1:8125/board.html?board=adafruit_magtag_2.9_grayscale&wasm=build-magtag-fat/circuitpython.wasm&worker=0&demo=__drive__';
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const text = (p) => page.evaluate(async (p) => { const b = await sim.board.readFile(p); return b ? new TextDecoder().decode(b) : null; }, p);
await page.goto(url); await ready(); await page.waitForTimeout(800);
await page.evaluate(async () => { await sim.board.writeFile('/persist.txt', 'kept across a reload'); });
await page.waitForTimeout(2500);                                   // the save loop: writes settle, then it's stored
await page.goto(url); await ready(); await page.waitForTimeout(800);
check(await text('/persist.txt') === 'kept across a reload', `a file the page wrote survives a reload (the drive from the browser's storage): "${await text('/persist.txt')}"`);
// A demo's files don't reach the kept drive: run a demo, then back to the drive's code.py.
const demos = await page.$$eval('#demo option', (o) => o.map((x) => x.value).filter((v) => v !== '__drive__'));
await page.selectOption('#demo', demos[0]); await page.click('#run'); await page.waitForTimeout(2500);
const duringDemo = await text('/code.py');
await page.selectOption('#demo', '__drive__');
await page.waitForURL(/demo=__drive__/, { timeout: 10000 }).catch(() => {}); await ready(); await page.waitForTimeout(800);
const after = await text('/code.py');
check(duringDemo !== null && after !== duringDemo && await text('/persist.txt') === 'kept across a reload', `after the demo "${demos[0]}", the drive's code.py is the kept one again (the demo's ${duringDemo?.length} bytes gone), and /persist.txt stayed`);
await app.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
