// The page on a FAT build (the MagTag's build), in the page and the
// worker modes: the page writes a file the running board reads, reads it back, and lists the drive
// from FAT (CircuitPython's own settings.toml among it).
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/fat_page.mjs   (it serves the page itself)
import { adoptNew } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import { createRequire } from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The page, served from the port's folder on a free port (as magtag_page.mjs serves it).
import http from 'node:http';
import { watchWorkerLines } from './worker_lines.mjs';
import { readFileSync as readServed } from 'node:fs';
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm',
    '.json': 'application/json', '.py': 'text/plain', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
    const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(readServed(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const require = createRequire(path.join(process.env.ELECTRON_DIR || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
const { _electron: electron } = require('playwright-core');
adoptNew('playwright-artifacts-');      // (Playwright's own folder for this app: removed when the test exits)
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', path.join(root, 'sim_tests/browser/electron-main.cjs')] });
const page = await app.firstWindow();
const workerLines = await watchWorkerLines(app);   // the worker's own messages, printed under a failing check
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; workerLines.report(); } };
for (const [mode, q] of [['the page', '&worker=0'], ['the worker', '&worker']]) {
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale${q}`);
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
server.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
