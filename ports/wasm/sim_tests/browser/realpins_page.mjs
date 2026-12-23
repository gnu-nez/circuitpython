// Real pins over USB on the page (js/ui/realpins-card.mjs), in both the page and the worker modes: the
// card lists the board's pins, connects (to a stand-in serial port, as a test machine has no board),
// starts with GP15 ticked, and the program's three blinks go to the "real" board as commands; Stop
// releases the pins and leaves the raw REPL.  (The raw REPL itself, CircuitPython's own answering:
// sim_tests/realpins/test_mirror.mjs.)
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/realpins_page.mjs
import { adoptNew } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import { launchBrowser } from './browser.mjs';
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
adoptNew('playwright-artifacts-');      // (Playwright's own folder for this app: removed when the test exits)
const app = await launchBrowser({ root });
const page = await app.firstWindow();
const workerLines = await watchWorkerLines(app);   // the worker's own messages, printed under a failing check
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; workerLines.report(); } };

// The card's serial port, stood in for (window.__realPinsTransport): it answers the raw REPL's framing
// and keeps everything written, so the commands the mirror sends can be read.  (The raw REPL itself,
// CircuitPython's own, is sim_tests/realpins/test_mirror.mjs's: a second simulated board.)
const FAKE = () => {
    window.__rpWrites = '';
    window.__realPinsTransport = () => {
        const listeners = [];
        const say = (t) => setTimeout(() => listeners.forEach((fn) => fn(t)), 5);
        return {
            write: (text) => {
                window.__rpWrites += text;
                if (text.includes('\x01')) say('raw REPL; CTRL-B to exit\r\n>');
                else if (text.endsWith('\x04')) say('OK\x04\x04>');
            },
            onData: (fn) => listeners.push(fn),
            close: () => {},
        };
    };
};
const BLINK = ['import board, digitalio, time', 'p = digitalio.DigitalInOut(board.GP15)', 'p.switch_to_output()',
    'for i in range(3):', '    p.value = True', '    time.sleep(0.3)', '    p.value = False', '    time.sleep(0.3)', 'print("blinked")', 'time.sleep(1)'].join('\n');
// A browser without Web Serial (Safari; Firefox before it): the card says so and its Connect is off.  Then the
// stand-in is in every page from its start (an init script): the card decides at its start whether it can connect.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=raspberry_pi_pico2_w&worker=0`);
    await page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
    const own = await page.evaluate(() => ({ serial: 'serial' in navigator, off: document.getElementById('rpConnect').disabled, said: document.getElementById('rpStatus').textContent }));
    check(own.serial ? !own.off : own.off && /isn't in this browser/.test(own.said),
        `the card in this browser: ${own.serial ? 'Web Serial, Connect on' : `no Web Serial, Connect off and it says so ("${own.said}")`}`);
}
await page.addInitScript(FAKE);
for (const [mode, q] of [['the page', '&worker=0'], ['the worker', '&worker']]) {
    await page.goto(`${base}/board.html?safemodewait=0&board=raspberry_pi_pico2_w${q}`);
    await page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
    const card = await page.evaluate(() => Boolean(document.getElementById('realPinsCard')) && document.querySelectorAll('#realPinsCard input[data-gpio]').length);
    check(card >= 26, `${mode}: the Real pins card, with the board's pins to tick (${card})`);
    await page.click('#rpConnect');
    await page.waitForFunction(() => /connected/.test(document.getElementById('rpStatus').textContent), null, { timeout: 10000 });
    await page.check('#realPinsCard input[data-gpio="15"]');
    await page.click('#rpStart');
    await page.waitForFunction(() => /mirroring/.test(document.getElementById('rpStatus').textContent), null, { timeout: 10000 }).catch(() => {});
    const started = await page.evaluate(() => document.getElementById('rpStatus').textContent);
    check(/mirroring GP15 → GP15/.test(started), `${mode}: Start: the set-up sent, GP15 mirrored (${started})`);
    await page.evaluate((code) => { const t = document.getElementById('code'); t.value = code; t.dispatchEvent(new Event('input', { bubbles: true })); }, BLINK);
    await page.click('#run');
    await page.waitForFunction(() => /blinked/.test(document.getElementById('console').textContent), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(400);
    const writes = await page.evaluate(() => window.__rpWrites);
    const on = (writes.match(/_o\("GP15", 1\)/g) || []).length, off = (writes.match(/_o\("GP15", 0\)/g) || []).length;
    check(/def _o\(n, v\)/.test(writes) && on >= 3 && off >= 3, `${mode}: the program's three blinks sent to the real board (on ${on}, off ${off})`);
    check(!/_o\("GP1[0-46-9]"|_o\("GP[0-9]"/.test(writes), `${mode}: no pin but GP15 driven`);
    await page.click('#rpStop');
    await page.waitForFunction(() => /stopped/.test(document.getElementById('rpStatus').textContent), null, { timeout: 10000 }).catch(() => {});
    const after = await page.evaluate(() => window.__rpWrites);
    check(/_done\(\)\x04/.test(after) && after.endsWith('\x02'), `${mode}: Stop: the real pins released, the raw REPL left`);
}
await app.close();
server.close();
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
