// The page on a FAT build (WASM_FAT_DRIVE=1; skipped without build-magtag-fat), in the page and the
// worker modes: the page writes a file the running board reads, reads it back, and lists the drive
// from FAT (CircuitPython's own settings.toml among it).
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/fat_page.mjs   (the page served on 127.0.0.1:8125)
import { createRequire } from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!existsSync(path.join(root, 'build-magtag-fat', 'circuitpython.wasm'))) { console.log('SKIP the page on a FAT build (no build-magtag-fat)'); console.log('== skipped (no FAT build)'); process.exit(0); }
const require = createRequire(path.join(process.env.ELECTRON_DIR || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
const { _electron: electron } = require('playwright-core');
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', path.join(root, 'sim_tests/browser/electron-main.cjs')] });
const page = await app.firstWindow();
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
for (const [mode, q] of [['the page', '&worker=0'], ['the worker', '&worker']]) {
    await page.goto(`http://127.0.0.1:8125/board.html?board=adafruit_magtag_2.9_grayscale&wasm=build-magtag-fat/circuitpython.wasm${q}`);
    await page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
    await page.waitForTimeout(500);
    await page.evaluate(async () => { await sim.board.writeFile('/hello.txt', 'from the page'); await sim.board.writeFile('/probe.py', 'print("read:", open("/hello.txt").read())\n'); sim.board.execFile('/probe.py'); });
    await page.waitForFunction(() => /read:/.test(document.getElementById('console').textContent), null, { timeout: 10000 }).catch(() => {});
    const out = await page.evaluate(() => (document.getElementById('console').textContent.match(/read: .*/) || [''])[0]);
    const files = await page.evaluate(async () => (await sim.board.listFiles()).map((f) => f.path));
    const back = await page.evaluate(async () => { const b = await sim.board.readFile('/hello.txt'); return b ? new TextDecoder().decode(b) : null; });
    check(files.includes('/settings.toml') && files.includes('/hello.txt') && out === 'read: from the page' && back === 'from the page', `${mode}: the drive's listing from FAT (${files.join(' ')}), the page wrote /hello.txt and the board read "${out}"; read back "${back}"`);
}
await app.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
