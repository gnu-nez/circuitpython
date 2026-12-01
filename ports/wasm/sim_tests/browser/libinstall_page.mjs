// sim_tests/browser/libinstall_page.mjs — the page's library installer (D35: js/libinstall.mjs in board.html), as a
// person meets it on the Pico 2 W (whose real firmware freezes no library): Run with a program importing neopixel and
// asyncio opens the dialog listing what it needs (each after its requirements); Cancel runs it anyway (ImportError) and
// writes nothing; Install writes them into /lib as .mpy and the program runs with both from /lib; a file already in /lib
// is kept, byte for byte.  The libraries are served from a folder tools/make_library_index.py makes (--only).
//   CPWASM_BUNDLE_LIB=... ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/libinstall_page.mjs   (it serves the page)
import { tempDir, adoptNew } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { watchWorkerLines } from './worker_lines.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIB = process.env.CPWASM_BUNDLE_LIB;
if (!LIB) { console.log('SKIP (set CPWASM_BUNDLE_LIB to the bundle lib folder)'); process.exit(0); }
const libs = tempDir('page-libraries-');
execFileSync('python3', [path.join(root, 'tools/make_library_index.py'), '--bundle', path.dirname(LIB), '--out', libs, '--only', 'neopixel,asyncio'], { stdio: 'pipe' });

// The page from the port's folder, and libraries/ from the made folder (as a site serves it beside the page).
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm',
    '.json': 'application/json', '.py': 'text/plain', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.png': 'image/png' };
let serveLibraries = true, indexHits = 0;              // (a site without libraries/: serveLibraries false)
const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel === '/libraries/index.json') indexHits++;
    if (rel.startsWith('/libraries/') && !serveLibraries) { res.writeHead(404); res.end(); return; }
    const file = rel.startsWith('/libraries/') ? path.join(libs, rel.slice('/libraries/'.length)) : path.join(root, rel);
    if (!(file.startsWith(root) || file.startsWith(libs)) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const require = createRequire(path.join(process.env.ELECTRON_DIR || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
const { _electron: electron } = require('playwright-core');
adoptNew('playwright-artifacts-');      // (Playwright's own folder for this app: removed when the test exits)
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', path.join(root, 'sim_tests/browser/electron-main.cjs')] });
const page = await app.firstWindow();
const workerLines = await watchWorkerLines(app);
await page.setViewportSize({ width: 1300, height: 1000 });
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (got !== undefined) console.log('   got:', JSON.stringify(got).slice(0, 400)); workerLines.report(); } };
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const program = 'import neopixel, asyncio\nprint("np", neopixel.__file__)\nasync def f():\n    await asyncio.sleep(0.05)\n    return 7\nprint("aio", asyncio.run(f()), asyncio.__file__)\nprint("done")\n';
const consoleText = () => page.evaluate(() => window.sim.log.join(''));
async function openWithProgram() {
    await page.goto(`${base}/board.html?safemodewait=0&board=raspberry_pi_pico2_w&worker=0`); await ready();
    await page.evaluate((s) => { const c = document.getElementById('code'); c.value = s; c.dispatchEvent(new Event('input')); }, program);
}
const dialogList = async () => {
    await page.waitForFunction(() => document.getElementById('libDialog').open, null, { timeout: 30000 });
    return page.evaluate(() => [...document.querySelectorAll('#libDialogList li')].map((l) => l.textContent));
};

// A program the board has everything for: no request for the index at all (440's page fetched it before every Run,
// so a site without libraries/ showed a 404 in the console each time; the verification's browser test caught it).
const plain = 'import board, time\nprint("done")\n';
await page.goto(`${base}/board.html?safemodewait=0&board=raspberry_pi_pico2_w&worker=0`); await ready();
await page.evaluate((s) => { const c = document.getElementById('code'); c.value = s; c.dispatchEvent(new Event('input')); }, plain);
indexHits = 0;
await page.click('#run');
await page.waitForFunction(() => /(^|\n)done[\r\n]/.test(window.sim.log.join('')), null, { timeout: 30000 }).catch(() => {});
check(indexHits === 0 && !(await page.evaluate(() => document.getElementById('libDialog').open)), 'a program needing nothing the board lacks: the index never fetched, no dialog', indexHits);

// A site that serves no libraries: a program needing one gets the console's note, and no dialog.
serveLibraries = false;
await openWithProgram();
await page.click('#run');
await page.waitForFunction(() => /serves no libraries/.test(window.sim.log.join('')), null, { timeout: 30000 }).catch(() => {});
const noLibs = await consoleText();
check(/Not on this board: neopixel, asyncio\.\s+This site serves no libraries/.test(noLibs) && !(await page.evaluate(() => document.getElementById('libDialog').open)), 'a site without libraries/: the console says so, no dialog', noLibs.slice(0, 300));
serveLibraries = true;

// Cancel: the dialog's list; the program runs and stops at its import; nothing written.
await openWithProgram();
check(await page.evaluate(() => document.getElementById('libinstall').checked), '"offer libraries" is on by default');
await page.click('#run');
const list = await dialogList();
check(JSON.stringify(list) === JSON.stringify(['neopixel', 'adafruit_ticks', 'asyncio']), 'Run opens the dialog: neopixel, adafruit_ticks, asyncio (each after what it needs; pixelbuf built in)', list);
await page.click('#libDialogCancel');
await page.waitForFunction(() => /ImportError: no module named 'neopixel'/.test(window.sim.log.join('')), null, { timeout: 30000 }).catch(() => {});
check(/ImportError: no module named 'neopixel'/.test(await consoleText()), 'Cancel: the program runs as it is and stops at its import', await consoleText());
check(!(await page.evaluate(async () => Boolean(await window.sim.board.readFile('/lib/neopixel.mpy')))), 'Cancel: nothing written to /lib');

// Install, with a file of the user's own already in /lib (asyncio/stream.mpy: asyncio not there without its __init__).
await openWithProgram();
const marker = [0x4d, 0x41, 0x52, 0x4b];
await page.evaluate(async (m) => { await window.sim.board.writeFile('/lib/asyncio/stream.mpy', new Uint8Array(m)); }, marker);
await page.click('#run');
await dialogList();
await page.click('#libDialogInstall');
await page.waitForFunction(() => /(^|\n)done[\r\n]|Error/.test(window.sim.log.join('')), null, { timeout: 30000 }).catch(() => {});
const out = await consoleText();
check(/\[page\] Installed neopixel, adafruit_ticks, asyncio into \/lib/.test(out), 'Install: the console says what was installed', out);
check(/np \/lib\/neopixel\.mpy/.test(out) && /aio 7 \/lib\/asyncio\/__init__\.mpy/.test(out), 'Install: the program runs with neopixel and asyncio from /lib', out);
const kept = await page.evaluate(async () => [...(await window.sim.board.readFile('/lib/asyncio/stream.mpy') || [])]);
check(JSON.stringify(kept) === JSON.stringify(marker) && /kept what was already there: \/lib\/asyncio\/stream\.mpy/.test(out), 'a file already in /lib kept, byte for byte, and said so', kept);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
await app.close(); server.close();
process.exit(failed ? 1 : 0);
