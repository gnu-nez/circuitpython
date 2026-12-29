// The page test: board.html with every board, in a real Chromium (Electron), or Firefox or WebKit
// (CPWASM_BROWSER: sim_tests/browser/browser.mjs), driven by Playwright.  Serves ports/wasm over HTTP, runs each board's demos,
// presses its buttons, and checks what its display, LEDs and cards show.
//
//   xvfb-run -a node sim_tests/browser/board_page.mjs [screenshot-dir]
//
// Needs (outside the repo): npm install electron playwright-core, and
// ELECTRON_DIR pointing at the folder holding node_modules (default: cwd).
// Run from ports/wasm after building every target (tools/targets.sh).

import { adoptNew } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import http from 'node:http';
import { watchWorkerLines } from './worker_lines.mjs';
import { launchBrowser, ENGINE } from './browser.mjs';
import { decodePng } from './png.mjs';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = process.cwd();
const shots = process.argv[2] || null;
const electronDir = process.env.ELECTRON_DIR || root;

const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
    '.wasm': 'application/wasm', '.json': 'application/json', '.py': 'text/plain', '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml', '.png': 'image/png' };
let apiHits = 0;                  // requests that reached the page's /api/ (the network test)
const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) { apiHits++; res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' }); res.end(`hello from the page's server ${req.url}`); return; }
    const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// Panel levels for an indexed BMP (luma >> 6), viewer order.
function bmpLevels(file) {
    const b = readFileSync(file);
    const off = b.readUInt32LE(10), hdr = b.readUInt32LE(14), w = b.readInt32LE(18), h = b.readInt32LE(22);
    const bpp = b.readUInt16LE(28), ncol = b.readUInt32LE(46) || (1 << bpp);
    const pal = [];
    for (let i = 0; i < ncol; i++) { const p = 14 + hdr + 4 * i; pal.push(Math.floor((b[p + 2] * 19 + b[p + 1] * 182 + b[p] * 54) / 255) >> 6); }
    const stride = Math.ceil((w * bpp) / 32) * 4, out = new Uint8Array(w * Math.abs(h));
    for (let y = 0; y < Math.abs(h); y++) for (let x = 0; x < w; x++) {
        const bit = x * bpp, row = off + (h > 0 ? Math.abs(h) - 1 - y : y) * stride;
        out[y * w + x] = pal[(b[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1)];
    }
    return out;
}
const images = 'boards/adafruit_magtag_2.9_grayscale/demos/wake_on_flip/images/';
const known = { 'clean.bmp': bmpLevels(images + 'clean.bmp'), 'dirty.bmp': bmpLevels(images + 'dirty.bmp') };
function identify(levels) {
    for (const [n, img] of Object.entries(known)) {
        if (img.every((v, k) => v === levels[k])) return n;
        if (img.every((v, k) => v === levels[img.length - 1 - k])) return `${n} upside down`;
    }
    return 'something else';
}

// A stale HTTP cache would hand the worker old modules: start without one.
{
    const { rmSync } = await import('node:fs');
    const { homedir } = await import('node:os');
    for (const d of ['Cache', 'Code Cache']) rmSync(`${homedir()}/.config/Electron/${d}`, { recursive: true, force: true });
}
adoptNew('playwright-artifacts-');      // (Playwright's own folder for this app: removed when the test exits)
const app = await launchBrowser({ root, dir: electronDir });
const page = await app.firstWindow();
const workerLines = await watchWorkerLines(app);   // the worker's own messages, printed under a failing check
const T0 = Date.now();
const errors = [];
// Each error with the page it happened on (and where), to find it again.
const errWhere = () => page.url().replace(/^https?:\/\/[^/]+/, '');
// (And whether the page was being left: from the test's goto or reload, or the main frame's navigation request (a
// click that navigates), until the next page has loaded.)
let leaving = false;
for (const k of ['goto', 'reload']) { const f = page[k].bind(page); page[k] = (...a) => { leaving = true; return f(...a); }; }
page.on('request', (r) => { try { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) leaving = true; } catch { /* a service worker's */ } });
page.on('load', () => { leaving = false; });
const LEFT = ' (as the page was left)';
page.on('pageerror', (e) => errors.push(`${String(e)} [${errWhere()}${e.stack ? ' ' + e.stack.split('\n').slice(1, 3).map((l) => l.trim()).join(' ') : ''}]${leaving ? LEFT : ''}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} [${errWhere()} ${m.location()?.url?.replace(/^https?:\/\/[^/]+/, '') || ''}:${m.location()?.lineNumber ?? ''}]${leaving ? LEFT : ''}`); });
// The page probes a board's build locations with HEAD requests; a missing one
// is expected (Chromium still logs it as an error).
let probes404 = 0;
page.on('response', (r) => {
    if (r.status() === 404 && r.request().method() === 'HEAD' && r.url().endsWith('/circuitpython.wasm')) probes404++;
});
// (When the test stops its MCP server, the attached page's event stream can be cut off in the
// middle of a message: the browser logs ERR_INCOMPLETE_CHUNKED_ENCODING for /page/events.  That's
// the test's server going away, not the page.)
const mcpStreamCut = (e) => /ERR_INCOMPLETE_CHUNKED_ENCODING/.test(e) && /\/page\/events/.test(e);
// (Firefox, a page being left whose worker was in a frame: the worker is stopped mid-frame, and Firefox reports
// "uncaught exception: undefined" where the frame was called (js/jspi.mjs, the promising frame): an exception with no
// value, the engine's own stopping of the worker, which no code of the page throws.  Its console text, as Playwright
// gives it, is in brackets: [JavaScript Error: "uncaught exception: undefined" {file: ".../js/jspi.mjs" line: 67}].
// Set aside, and said, only so: from that file, as the page was left.)
// (WebKit, a page being left while it fetched a file of its own: the fetch is stopped, and WebKit reports "Fetch API
// cannot load <the file> due to access control checks", its words for any request it didn't complete, though the
// page's code caught the rejection (libBoard's modules.json: 494's run, the page-thread MagTag left mid-Run).  Set
// aside, and said, only so: a file of this test's own server, as the page was left.)
const leftFetch = (e) => /^Fetch API cannot load http:\s?\/+127\.0\.0\.1:\d+\/\S+ due to access control checks\./.test(e) && e.endsWith(LEFT);
const leftWorker = (e) => (/^\[JavaScript Error: "uncaught exception: undefined" \{file: "[^"]*\/js\/jspi\.mjs" line: \d+\}\] /.test(e) && e.endsWith(LEFT)) || leftFetch(e);
const realErrors = () => { let skip = probes404; return errors.filter((e) => !(/^Failed to load resource.*404/.test(e) && skip-- > 0) && !mcpStreamCut(e) && !leftWorker(e)); };
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; workerLines.report(); } };
// (60 s unless a wait says otherwise: a board's first load compiles its firmware, and 20 s ran out once on GitHub,
// for the PyPortal Titano under Electron 33.)
const waitFor = (fn, arg, timeout = 60000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
const shot = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name) }); } };
const glass = () => page.evaluate(() => Array.from(sim.devices.panel.landscape().levels));
// A wait that runs out, or anything else thrown, stops the test: it says so as a FAIL line, with the page as it stood
// (where, its status, the console's end, a screenshot: stopped.png), and ends with the result line the runner reads.
// (Before, it stopped with only Node's stack: no result line, and nothing of the page.)
process.on('uncaughtException', async (e) => {
    console.log(`FAIL the test stopped: ${String(e?.message || e).split('\n')[0]}`);
    try {
        const at = await page.evaluate(() => ({ where: location.search, status: document.getElementById('status')?.textContent,
            console: (document.getElementById('console')?.textContent || '').slice(-600) }));
        console.log(`   the page: ${at.where}\n   its status: ${at.status}\n   the console's end:\n${at.console.replace(/^/gm, '      ')}`);
        await shot('stopped.png');
    } catch { /* (the page gone too) */ }
    workerLines.report();
    console.log(e?.stack || e);
    console.log('== FAILED (the test stopped)');
    process.exit(1);
});

console.log('browser:', await page.evaluate(() => navigator.userAgent));

// 1. wake_on_flip: clean -> flip -> dirty upside down -> flip back -> clean
// Layouts are kept in localStorage: start from the boards' own.
await page.goto(`${base}/board.html?safemodewait=0&board=generic`);
await page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });   // leaving earlier aborts its fetches
await page.evaluate(() => localStorage.clear());
await page.goto(`${base}/magtag.html?demo=wake_on_flip&autorun`);   // the old link redirects to board.html
await waitFor(() => window.sim && sim.state().refreshes >= 1 && /Deep sleep/.test(sim.state().status));
check(/board\.html\?.*board=adafruit_magtag/.test(page.url()), `magtag.html redirects to ${page.url().replace(base, '')}`);
check(identify(await glass()) === 'clean.bmp', 'wake_on_flip: shows clean.bmp, then deep sleep');
await shot('1-wake_on_flip-clean.png');
await page.keyboard.press('f');
await waitFor(() => sim.state().refreshes >= 2 && /Deep sleep/.test(sim.state().status));
check(identify(await glass()) === 'dirty.bmp upside down', 'flip (F key): wakes, shows dirty.bmp upside down');
await shot('2-wake_on_flip-dirty-flipped.png');
await page.click('#flip');
await waitFor(() => sim.state().refreshes >= 3 && /Deep sleep/.test(sim.state().status));
check(identify(await glass()) === 'clean.bmp', 'flip back (button): wakes, shows clean.bmp');

// 2. wake_on_button: clean -> A -> dirty -> B -> clean
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&demo=wake_on_button&autorun`);
await waitFor(() => window.sim && sim.state().refreshes >= 1 && /Deep sleep/.test(sim.state().status));
check(identify(await glass()) === 'clean.bmp', 'wake_on_button: shows clean.bmp');
const press = async (k) => { await page.dispatchEvent(`.mt-button[data-key="${k}"]`, 'pointerdown');
    await page.waitForTimeout(200); await page.dispatchEvent(`.mt-button[data-key="${k}"]`, 'pointerup'); };
await press('A');
await waitFor(() => sim.state().refreshes >= 2 && /Deep sleep/.test(sim.state().status));
check(identify(await glass()) === 'dirty.bmp', 'button A: wakes, shows dirty.bmp');
await page.keyboard.down('b'); await page.waitForTimeout(200); await page.keyboard.up('b');
await waitFor(() => sim.state().refreshes >= 3 && /Deep sleep/.test(sim.state().status));
check(identify(await glass()) === 'clean.bmp', 'button B (keyboard): wakes, shows clean.bmp');

// 3. layout_check: swatches, then button C lights NeoPixel C (blue)
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&demo=layout_check&autorun`);
await waitFor(() => window.sim && sim.state().refreshes >= 1);
const swatches = await page.evaluate(() => { const v = sim.devices.panel.landscape();
    return [0, 1, 2, 3].map((k) => v.levels[108 * v.width + 8 + 44 * k + 22]); });
check(swatches.join(' ') === '0 1 2 3', `layout_check: gray swatches ${swatches.join(' ')}`);
await page.waitForTimeout(5200);      // the panel's 5 s minimum between refreshes
await press('C');
await waitFor(() => sim.state().refreshes >= 2);
const px = await page.evaluate(() => sim.state().pixels);
check(px[2][2] > 0 && px[0].every((c) => c === 0), `button C: NeoPixel C blue ${JSON.stringify(px[2])}`);
await shot('3-layout_check.png');

// 4. The board view, wiring and 3D control.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&demo=wake_on_flip&autorun`);
await waitFor(() => window.sim && sim.state().refreshes >= 1 && /Deep sleep/.test(sim.state().status));
const labels = await page.evaluate(() => [...document.querySelectorAll('.mt-label')].map((t) => t.textContent));
check(labels.some((t) => t.includes('A · D15 · GPIO15')) && labels.some((t) => t.includes('STEMMA QT')),
    `board view labels pins (${labels.length} labels)`);
const wiringOk = await page.evaluate(() => [...document.querySelectorAll('.wr-gpio')].map((t) => t.textContent).includes('GPIO9'));
check(wiringOk, 'wiring view lists INT1 on GPIO9');
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(300);
await shot('4-board-view-pins.png');
// Turn the 3D model upside down by dragging (Shift-drag rolls): the guide wakes and shows dirty.
await page.locator('.pose-stage').scrollIntoViewIfNeeded();
await page.locator('.pose-stage').scrollIntoViewIfNeeded();
const stage = await page.locator('.pose-stage').boundingBox();
const cx = stage.x + stage.width / 2, cy = stage.y + stage.height / 2;
const x0 = stage.x + 20;               // start inside the model; the drag is captured beyond it
await page.mouse.move(x0, cy);
await page.keyboard.down('Shift');
await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(x0 + i * 30, cy);   // 360 px * 0.5 = 180 deg roll
await page.mouse.up();
await page.keyboard.up('Shift');
const after = await page.evaluate(() => sim.state());
check(after.orientation === 'upside_down' && after.accelG[1] < -0.9, `3D drag (roll 180°): ${after.orientation}, y ${after.accelG[1].toFixed(2)} g`);
await waitFor(() => sim.state().refreshes >= 2 && /Deep sleep/.test(sim.state().status));
check(identify(await glass()) === 'dirty.bmp upside down', '3D drag wakes the board through INT1: dirty.bmp upside down');
// Tilt it for the screenshot, then reset.
await page.evaluate(() => { sim.pose.reset(); sim.pose.rotate('x', -25); sim.pose.rotate('y', 35); });
await page.locator('#lower').scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await shot('5-3d-orientation.png');
await page.click('.pose-tools [data-act="reset"]');
const reset = await page.evaluate(() => sim.state());
check(reset.orientation === 'upright' && Math.abs(reset.accelG[1] - 1) < 1e-6, 'Reset: upright, +1 g on Y');
await page.locator('#wiring').scrollIntoViewIfNeeded();
await shot('6-wiring.png');

// 5. The board picker: type to filter, pick the generic board, run its demo.
await page.click('#boardFilter');
await page.fill('#boardFilter', 'e-paper');
const ePaper = await page.$$eval('.board-item[data-board]', (els) => els.map((e) => e.dataset.board));
await page.fill('#boardFilter', 'webassembly framebuffer');
const wasmBoards = await page.$$eval('.board-item[data-board]', (els) => els.map((e) => e.dataset.board));
await page.fill('#boardFilter', 'no-such-board');
const none = await page.$eval('#boardList', (el) => el.textContent);
check(ePaper.join() === 'adafruit_magtag_2.9_grayscale' && wasmBoards.join() === 'generic' && /No board matches/.test(none),
    `board filter: e-paper -> ${ePaper}, "webassembly framebuffer" -> ${wasmBoards}, no match -> message`);
await page.fill('#boardFilter', '');
await shot('7-board-picker.png');
await page.fill('#boardFilter', 'generic');
await page.click('.board-item[data-board="generic"]');
await page.waitForURL(/board=generic/);
await waitFor(() => window.sim && window.sim.entry.id === 'generic' && /Ready/.test(document.getElementById('status').textContent));
await page.click('#run');
await waitFor(() => /Hello from CircuitPython!/.test(document.getElementById('console').textContent));
check(true, 'picking the generic board loads it, and its demo prints Hello');
await shot('8-generic-board.png');

// 6. The Circuit Playground Express: its demo, a button lighting the ring, a touch pad lighting D13.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express&demo=blink_buttons&autorun`);
await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent));
await page.waitForTimeout(800);
await page.dispatchEvent('.cpx-button[data-key="A"]', 'pointerdown');
await page.waitForTimeout(400);
const ring = await page.evaluate(() => sim.state().pixels.filter((c) => c.some((v) => v > 0)).length);
await page.dispatchEvent('.cpx-pad[data-pad="A1"]', 'pointerdown');
await page.waitForTimeout(400);
const ledOn = await page.evaluate(() => sim.state().led);
await shot('9-circuitplayground-express.png');
await page.dispatchEvent('.cpx-button[data-key="A"]', 'pointerup');
// Sound: a tone from the CPX goes to WebAudio.
await page.evaluate(() => { document.getElementById('code').value = 'from adafruit_circuitplayground import cp\ncp.play_tone(523, 0.3)\nprint("toned")'; });
await page.click('#run');
await waitFor(() => /toned/.test(document.getElementById('console').textContent));
// (A context started by the click can take a moment to run: Firefox's opens the sound device first.)
await waitFor(() => sim.audio.context?.state === 'running', null, 5000).catch(() => {});
const tone = await page.evaluate(() => ({ last: sim.audio.status().last, context: sim.audio.context?.state }));
check(tone.last?.frequency === 523 && tone.context === 'running', `CPX sound: play_tone(523) reaches WebAudio (${tone.last?.frequency} Hz, context ${tone.context})`);
await page.dispatchEvent('.cpx-pad[data-pad="A1"]', 'pointerup');
check(ring === 10 && ledOn, `CPX: button A lights all ${ring} NeoPixels; touching A1 lights the red LED (${ledOn})`);

// 7. The network card: off by default; on (through fetch), a guide-style GET works.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
const netCode = ['import time, wifi, socketpool, adafruit_requests',
    'try:', '    wifi.radio.connect("my-network", "my-password")', 'except ConnectionError as e:', '    print("wifi:", e)', '    raise SystemExit',
    'pool = socketpool.SocketPool(wifi.radio)', 'requests = adafruit_requests.Session(pool)',
    `print("got:", requests.get("${base}/api/magtag").text)`].join('\n');
await page.fill('#code', netCode);
await page.evaluate(() => localStorage.clear());   // typed code is kept per board and demo: don't leave it for later steps
await page.click('#run');
await waitFor(() => /wifi: No network with that ssid/.test(document.getElementById('console').textContent));
check(apiHits === 0, 'network card: off by default (the board finds no network, and nothing reached the server)');
await page.check('#netOn');
await page.fill('#netAllow', '127.0.0.1');
await page.dispatchEvent('#netAllow', 'change');
await page.click('#run');
await waitFor(() => /got: hello from the page's server \/api\/magtag/.test(document.getElementById('console').textContent), null, 20000);
const netLog = await page.$eval('#netLog', (el) => el.textContent);
check(/network on, through fetch; allow: 127\.0\.0\.1/.test(netLog) && /connect 127\.0\.0\.1:\d+ -> open/.test(netLog), 'network card: on through fetch, a GET answers, the card logs it');
await page.locator('#netLog').scrollIntoViewIfNeeded();
await shot('10-network-card.png');

// 8. The CPX's Parts card: a rotary encoder on A2/A3 and its dial; the real (here: fake) microphone.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express&parts=rotary_encoder:A2,A3`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.evaluate(() => setTimeout(() => localStorage.clear(), 0));
await page.fill('#code', 'import time, board, rotaryio\nenc = rotaryio.IncrementalEncoder(board.A2, board.A3)\nlast = None\nwhile True:\n    if enc.position != last:\n        last = enc.position\n        print("position", last)\n    time.sleep(0.005)\n');
await page.evaluate(() => localStorage.clear());
await page.click('#run');
await waitFor(() => /position 0/.test(document.getElementById('console').textContent));
await page.locator('.dial').scrollIntoViewIfNeeded();
await page.locator('.dial').scrollIntoViewIfNeeded();
const dial = await page.locator('.dial').boundingBox();
const dcx = dial.x + dial.width / 2, dcy = dial.y + dial.height / 2, r = dial.width * 0.35;
await page.mouse.move(dcx, dcy - r);
await page.mouse.down();
// (To 99°: five detents are 90°, and a drag that ends right on 90° can fall short by a rounding, as WebKit's did: 4.)
for (let a = 0; a <= 99; a += 9) { const t = (a - 90) * Math.PI / 180; await page.mouse.move(dcx + r * Math.cos(t), dcy + r * Math.sin(t)); }
await page.mouse.up();
await waitFor(() => /position 5/.test(document.getElementById('console').textContent));
const dialCount = await page.$eval('.dial-count', (el) => el.textContent);   // (said 0 before 478: the count the program had applied, when the dial was turned)
check(/turned 5 detents/.test(dialCount), `CPX Parts card: dragging the dial a quarter turn clockwise moves rotaryio to 5 detents, and the dial says "${dialCount}"`);
await shot('11-cpx-parts-dial.png');
// The Crickit: a program that talks to its seesaw gets one (auto-attached,
// announced), and the panel shows the servo it set (raw seesaw writes: 50 Hz,
// 1500 µs on servo 1, the seesaw's PWM channel 3).
await page.evaluate(() => { document.getElementById('code').value = 'import board\ni2c = board.I2C()\nwhile not i2c.try_lock():\n    pass\ni2c.writeto(0x49, bytes([0x08, 0x02, 3, 0, 50]))\nduty = int(1500 / 20000 * 65535)\ni2c.writeto(0x49, bytes([0x08, 0x01, 3, duty >> 8, duty & 255]))\ni2c.unlock()\nprint("servo set")\n'; });
await page.click('#run');
await waitFor(() => /servo set/.test(document.getElementById('console').textContent));
await page.waitForTimeout(200);
const crick = await page.evaluate(() => ({ announced: /auto-attached a Crickit/.test(document.getElementById('console').textContent),
    panel: document.querySelector('.servo-val[data-servo="1"]')?.textContent }));
check(crick.announced && /^90°/.test(crick.panel || ''), `CPX Crickit: auto-attached and announced; servo 1 shows ${crick.panel}`);
await page.locator('#crickit').scrollIntoViewIfNeeded();
await shot('12-cpx-crickit.png');

// The IR remote: Vol+ on the page reaches the program.
await page.evaluate(() => { document.getElementById('code').value = 'import time, board, pulseio\np = pulseio.PulseIn(board.IR_RX, maxlen=120, idle_state=True)\nwhile len(p) < 67:\n    time.sleep(0.01)\nbits = [1 if p[i] > 1100 else 0 for i in range(3, 67, 2)]\nprint("ir code", [int("".join(str(b) for b in bits[k*8:k*8+8]), 2) for k in range(4)])\n'; });
await page.click('#run');
await page.waitForTimeout(500);
await page.click('.remote-button[data-ir="Vol+"]');
await waitFor(() => /ir code \[255, 2, 191, 64\]/.test(document.getElementById('console').textContent));
check(true, 'CPX IR remote: pressing Vol+ on the page reaches the program as [255, 2, 191, 64]');
// Holding a remote button sends NEC repeat codes: one for every 108 ms of the hold, by the
// remote's own clock (review finding R25: the page's timers can run late, so the hold is judged
// as the device timed it).  The program counts once the pulses have stopped for a second, and
// gets every repeat the remote sent.
await page.evaluate(() => { document.getElementById('code').value = 'import time, board, pulseio\np = pulseio.PulseIn(board.IR_RX, maxlen=300, idle_state=True)\nwhile len(p) < 67:\n    time.sleep(0.01)\nn, t = len(p), time.monotonic()\nwhile time.monotonic() - t < 1.0:\n    time.sleep(0.05)\n    if len(p) != n:\n        n, t = len(p), time.monotonic()\nq = [p[i] for i in range(len(p))]\nprint("ir repeats", sum(1 for i in range(len(q) - 2) if 8000 < q[i] < 10000 and 2000 < q[i + 1] < 3000))\n'; });
await page.click('#run');
await page.waitForTimeout(500);
const heldBefore = await page.evaluate(() => JSON.stringify(sim.devices.irReceiver.lastHold ?? null));   // Vol+'s press
await page.locator('.remote-button[data-ir="Vol-"]').scrollIntoViewIfNeeded();
const remote = await page.locator('.remote-button[data-ir="Vol-"]').boundingBox();
await page.mouse.move(remote.x + 5, remote.y + 5);
await page.mouse.down();
await page.waitForTimeout(650);
await page.mouse.up();
await waitFor(() => /ir repeats \d+/.test(document.getElementById('console').textContent), null, 30000);
await waitFor((b) => JSON.stringify(sim.devices.irReceiver.lastHold ?? null) !== b, heldBefore, 5000).catch(() => {});
const reps = await page.evaluate(() => Number(document.getElementById('console').textContent.match(/ir repeats (\d+)/)[1]));
const held = await page.evaluate(() => sim.devices.irReceiver.lastHold);
check(held && reps === held.repeats && reps === Math.floor(held.ms / 108) && reps >= 3,
    `CPX IR remote: holding Vol- about 0.65 s sends the code and ${held?.repeats} NEC repeat codes (the remote timed the hold at ${held?.ms} ms), and the program gets ${reps}`);
// "use my microphone", given a known signal: the browser's microphone is replaced (in this page
// only) by a 440 Hz sine of amplitude 0.25 made with WebAudio, so the check measures the page,
// not Chromium's fake device (its beep's loudness went from 0.00 to 1.00 between runs).  The
// page shows 4 x the RMS of what it hears: 4 x 0.25 / sqrt(2) = 0.71.  The median of ten
// readings, as an audio buffer now and then comes in short.
await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
        const ctx = new AudioContext();
        await ctx.resume();
        const osc = ctx.createOscillator(), gain = ctx.createGain(), dest = ctx.createMediaStreamDestination();
        osc.frequency.value = 440;
        gain.gain.value = 0.25;
        osc.connect(gain); gain.connect(dest); osc.start();
        return dest.stream;
    };
});
await page.check('#realMic');
await waitFor(() => sim.state().sound > 0.3, null, 5000).catch(() => {});
const micLevels = [];
for (let i = 0; i < 10; i++) { await page.waitForTimeout(100); micLevels.push(await page.evaluate(() => sim.state().sound)); }
const micLevel = [...micLevels].sort((x, y) => x - y)[5];
const micShown = await page.evaluate(() => document.getElementById('micLevelVal').textContent);
await page.uncheck('#realMic');
check(micLevel > 0.66 && micLevel < 0.76 && /^(6[6-9]|7[0-6])% \(your microphone\)$/.test(micShown),
    `CPX "use my microphone", given a 440 Hz sine of amplitude 0.25 for a microphone: the level is ${micLevel.toFixed(3)} (4 x its RMS: 0.707), shown as "${micShown}"`);

// 9. The PyPortal: its display on the page, and the touchscreen.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&demo=hello&autorun`);
await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent));
await page.waitForTimeout(1500);
const bg = await page.evaluate(() => sim.pixel(300, 120));
await page.locator('#tft').scrollIntoViewIfNeeded();
const tft = await page.locator('#tft').boundingBox();
await page.mouse.move(tft.x + tft.width * 0.75, tft.y + tft.height * 0.25);
await page.mouse.down();
await page.waitForTimeout(600);
await page.mouse.up();
await page.waitForTimeout(300);
const dot = await page.evaluate(() => sim.pixel(Math.round(0.75 * 319), Math.round(0.25 * 239)));
const dim = await page.evaluate(() => getComputedStyle(document.getElementById('tft')).filter);
await shot('13-pyportal.png');
check(bg.join() === '16,32,65' && dot[0] > 240 && dot[1] > 190 && dot[2] < 20 && dim === 'none',
    `PyPortal: the display shows the demo (background ${bg}), touching moves the dot there (${dot}), backlight on (${dim})`);

// 10a. The PyPortal's SD card and an MP3 from it, decoded by WebAudio.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&sdcard`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.evaluate(() => {
    // 19 silent MPEG-1 Layer III frames (as sim_tests/survey/standins.mjs makes)
    const frame = new Uint8Array(417); frame.set([0xFF, 0xFB, 0x90, 0xC4]);
    const mp3 = new Uint8Array(417 * 19); for (let i = 0; i < 19; i++) mp3.set(frame, i * 417);
    sim.cardFile('quiet.mp3', mp3);
    document.getElementById('code').value = ['import time, board, busio, storage, sdcardio, audioio, audiomp3, os',
        'sd = sdcardio.SDCard(busio.SPI(board.SCK, board.MOSI, board.MISO), board.SD_CS)',
        'storage.mount(storage.VfsFat(sd), "/sd")', 'print("card", os.listdir("/sd"))',
        'import digitalio', 'amp = digitalio.DigitalInOut(board.SPEAKER_ENABLE)', 'amp.switch_to_output(True)   # the speaker amplifier, as adafruit_pyportal turns it on',
        'a = audioio.AudioOut(board.SPEAKER)', 'a.play(audiomp3.MP3Decoder(open("/sd/quiet.mp3", "rb")))',
        'while a.playing:', '    time.sleep(0.01)', 'print("mp3 done")'].join('\n');
});
await page.click('#run');
await waitFor(() => /mp3 done/.test(document.getElementById('console').textContent), null, 20000);
await page.waitForTimeout(500);
const mp3 = await page.evaluate(() => ({ card: /card \['quiet.mp3'\]/.test(document.getElementById('console').textContent), last: sim.audio.status().last }));
// (The MP3 decoded on the board by CircuitPython's own decoder, the page given PCM: not decoded by WebAudio,
// as with the Python stand-in.)
check(mp3.card && mp3.last?.stream && mp3.last.seconds > 0.4, `PyPortal SD card and MP3: the card mounts at /sd, and the MP3 decoded on the board reaches WebAudio (${mp3.last?.seconds} s)`);

// 10. The PyPortal online through its ESP32: the Network card on (through
// this browser, 127.0.0.1 allowed), adafruit_esp32spi + adafruit_requests.
// On the page's own thread (?worker=0); 10b is the same in the worker.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&worker=0`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.check('#netOn');
await page.fill('#netAllow', '127.0.0.1');
await page.dispatchEvent('#netAllow', 'change');
await page.evaluate((url) => { document.getElementById('code').value = [
    'import board, busio, adafruit_connection_manager, adafruit_requests',
    'from digitalio import DigitalInOut',
    'from adafruit_esp32spi import adafruit_esp32spi',
    'esp = adafruit_esp32spi.ESP_SPIcontrol(busio.SPI(board.SCK, board.MOSI, board.MISO), DigitalInOut(board.ESP_CS), DigitalInOut(board.ESP_BUSY), DigitalInOut(board.ESP_RESET))',
    'esp.connect_AP("my-network", "secret")',
    'pool = adafruit_connection_manager.get_radio_socketpool(esp)',
    'requests = adafruit_requests.Session(pool, adafruit_connection_manager.get_radio_ssl_context(esp))',
    `print("esp32 got:", requests.get("${url}/api/pyportal").text)`].join('\n'); }, base);
await page.click('#run');
await waitFor(() => /esp32 got: hello from the page's server \/api\/pyportal/.test(document.getElementById('console').textContent), null, 30000);
const espLog = await page.$eval('#netLog', (el) => el.textContent);
check(/ESP32 joined "my-network"/.test(espLog) && /connect 127\.0\.0\.1:\d+ -> open/.test(espLog), 'PyPortal online through its ESP32 on the page: joins, fetches, and the Network card logs it');
// 10b. The same in the worker mode: the network bridge is in the worker, and
// the Network card configures it and shows its log.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&worker`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.check('#netOn');
await page.fill('#netAllow', '127.0.0.1');
await page.dispatchEvent('#netAllow', 'change');
await page.evaluate((url) => { document.getElementById('code').value = [
    'import board, busio, adafruit_connection_manager, adafruit_requests',
    'from digitalio import DigitalInOut',
    'from adafruit_esp32spi import adafruit_esp32spi',
    'esp = adafruit_esp32spi.ESP_SPIcontrol(busio.SPI(board.SCK, board.MOSI, board.MISO), DigitalInOut(board.ESP_CS), DigitalInOut(board.ESP_BUSY), DigitalInOut(board.ESP_RESET))',
    'esp.connect_AP("my-network", "secret")',
    'pool = adafruit_connection_manager.get_radio_socketpool(esp)',
    'requests = adafruit_requests.Session(pool, adafruit_connection_manager.get_radio_ssl_context(esp))',
    `print("esp32 got:", requests.get("${url}/api/pyportal").text)`].join('\n'); }, base);
await page.click('#run');
await waitFor(() => /esp32 got: hello from the page's server \/api\/pyportal/.test(document.getElementById('console').textContent), null, 30000);
const espLogW = await page.$eval('#netLog', (el) => el.textContent);
check(/connect 127\.0\.0\.1:\d+ -> open/.test(espLogW) && await page.evaluate(() => sim.worker), 'the same in the worker mode: the bridge in the worker, configured by the Network card, its log on the page');
await page.evaluate(() => localStorage.clear());

// 10b. The PyPortal Titano: the same page at 480x320 (HX8357).
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal_titano&demo=hello&autorun`);
await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent));
await page.waitForTimeout(1500);
const titano = await page.evaluate(() => { const c = document.getElementById('tft'); const lit = sim.pixel ? [0, 120, 240, 360, 470].some((x) => sim.pixel(x, 160).some((v) => v > 0)) : false; return { w: c.width, h: c.height, lit }; });
await shot('15-pyportal-titano.png');
check(titano.w === 480 && titano.h === 320 && titano.lit, `PyPortal Titano: a ${titano.w}x${titano.h} screen, the demo drawn on it`);

// 11. The Galactic Unicorn: the rainbow demo (with the galactic_unicorn
// library in lib/) lights every LED, in rainbow colours, and button D stops it.
await page.goto(`${base}/board.html?safemodewait=0&board=pimoroni_galactic_unicorn&demo=rainbow&autorun`);
await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent));
await waitFor(() => sim.state().lit === 583, null, 20000);
await page.dispatchEvent('.unicorn-button[data-key="D"]', 'pointerdown');
await page.waitForTimeout(500);
const stillA = await page.evaluate(() => sim.led(0, 5).join());
await page.waitForTimeout(500);
const stillB = await page.evaluate(() => sim.led(0, 5).join());
await page.dispatchEvent('.unicorn-button[data-key="D"]', 'pointerup');
const hues = await page.evaluate(() => [0, 9, 18, 27, 36, 45].map((x) => sim.led(x, 5).join()));
await shot('14-galactic-unicorn.png');
check(new Set(hues).size >= 5 && stillA === stillB, `Galactic Unicorn: all 583 LEDs lit in rainbow colours (${hues.slice(0, 3).join(' / ')} ...); holding D stops the scroll`);

// 12. The Cosmic Unicorn: the same rainbow demo (unicorn() picks CosmicUnicorn)
// lights all 1024 LEDs, folded rows and all.
await page.goto(`${base}/board.html?safemodewait=0&board=pimoroni_cosmic_unicorn&demo=rainbow&autorun`);
await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent));
await waitFor(() => sim.state().lit === 1024, null, 30000);
await shot('16-cosmic-unicorn.png');
check(true, 'Cosmic Unicorn: the rainbow demo lights all 1024 LEDs of the 32x32 matrix');

// 13. displayio on the Galactic Unicorn: the native unicornmatrix module under
// framebufferio, through the library (display=True): a scrolling label lights LEDs.
await page.goto(`${base}/board.html?safemodewait=0&board=pimoroni_galactic_unicorn&demo=displayio_text&autorun`);
await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent));
await waitFor(() => sim.state().lit > 20, null, 20000);
const lit1 = await page.evaluate(() => sim.state().lit);
await shot('17-unicorn-displayio.png');
check(lit1 > 20, `Galactic Unicorn with displayio: the label and shape light ${lit1} LEDs`);
// The same demo on the Cosmic and the Stellar Unicorns.
const litOn = {};
for (const b of ['pimoroni_cosmic_unicorn', 'pimoroni_stellar_unicorn']) {
    try {
        await page.goto(`${base}/board.html?safemodewait=0&board=${b}&demo=displayio_text&autorun`);
        await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent));
        await waitFor(() => sim.state().lit > 20, null, 20000);
        litOn[b] = await page.evaluate(() => sim.state().lit);
    } catch (e) {
        litOn[b] = `none (${String(e?.message || e).split('\n')[0]}; the board's status: ${await page.evaluate(() => document.getElementById('status')?.textContent).catch(() => '?')})`;
    }
}
check(Object.values(litOn).every((n) => n > 20),
    `the same on the Cosmic Unicorn (${litOn.pimoroni_cosmic_unicorn} LEDs) and the Stellar Unicorn (${litOn.pimoroni_stellar_unicorn} LEDs)`);

// 14 and 14b need JSPI: the debugger stops by suspending the whole WebAssembly stack
// (port/debugger.c).  Without it (Electron 33), a breakpoint doesn't stop the program, which runs to
// the end, and the debugger card says why, in the page mode and the worker mode.
const jspiHere = await page.evaluate(() => typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function');
if (jspiHere) {
// 14. The page's debugger (the PyPortal's debug build, ?debug): a breakpoint
// in code.py, the stop shown with its source line, arguments, evaluate, a step,
// and continuing to the end.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&debug&breakpoints=2&worker=0`);   // the page's thread; 14b: the worker
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
const hasDbg = await page.evaluate(() => Boolean(sim.debug));
await page.evaluate(() => { document.getElementById('code').value = 'def add(a, b):\n    c = a + b\n    return c\n\ntotal = 0\nfor i in range(3):\n    total = add(total, i)\nprint("debugged total", total)\n'; });
await page.click('#run');
await waitFor(() => /Stopped/.test(document.getElementById('dbgWhere')?.textContent || ''), null, 15000);
const where = await page.$eval('#dbgWhere', (el) => el.textContent);
const vars = await page.$eval('#dbgVars', (el) => el.textContent);
await page.fill('#dbgExpr', 'a + b + 41');
await page.click('#dbgEvalGo');
const evalOut = await page.$eval('#dbgEvalOut', (el) => el.textContent);
await shot('18-page-debugger.png');
await page.click('#dbgOver');
await waitFor(() => /line 3/.test(document.getElementById('dbgWhere').textContent), null, 10000);
await page.fill('#dbgLines', '');
await page.dispatchEvent('#dbgLines', 'change');
await page.click('#dbgContinue');
await waitFor(() => /debugged total 3/.test(document.getElementById('console').textContent), null, 10000);
check(hasDbg && /line 2, in add: c = a \+ b/.test(where) && /a0/.test(vars.replace(/\s/g, '')) && evalOut === '41',
    `page debugger: "${where.trim()}", evaluate a + b + 41 -> ${evalOut}; step over to line 3, continue to the end`);
// 14b. The same debugger in the worker mode (?debug&worker): the debugger is
// the worker's; the stop and the stack come back in the snapshots, evaluate
// is answered by message.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&debug&worker&breakpoints=2`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.evaluate(() => { document.getElementById('code').value = 'def add(a, b):\n    c = a + b\n    return c\n\ntotal = 0\nfor i in range(3):\n    total = add(total, i)\nprint("debugged total", total)\n'; });
await page.click('#run');
await waitFor(() => /Stopped/.test(document.getElementById('dbgWhere')?.textContent || ''), null, 20000);
const whereW = await page.$eval('#dbgWhere', (el) => el.textContent);
await page.fill('#dbgExpr', 'a + b + 41');
await page.click('#dbgEvalGo');
await waitFor(() => document.getElementById('dbgEvalOut').textContent !== '', null, 5000);
const evalW = await page.$eval('#dbgEvalOut', (el) => el.textContent);
await page.fill('#dbgLines', '');
await page.dispatchEvent('#dbgLines', 'change');
await page.click('#dbgContinue');
await waitFor(() => /debugged total 3/.test(document.getElementById('console').textContent), null, 15000);
check(/line 2, in add/.test(whereW) && evalW === '41' && await page.evaluate(() => sim.worker), `the debugger in the worker mode: "${whereW.trim()}", evaluate -> ${evalW}, continue to the end`);
} else {
    for (const [mode, q] of [['the page mode', '&worker=0'], ['the worker mode', '&worker']]) {
        await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&debug&breakpoints=2${q}`);
        await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
        await page.evaluate(() => { document.getElementById('code').value = 'def add(a, b):\n    c = a + b\n    return c\n\ntotal = 0\nfor i in range(3):\n    total = add(total, i)\nprint("debugged total", total)\n'; });
        await page.click('#run');
        await waitFor(() => /debugged total 3/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
        const said = await page.$eval('#dbgWhere', (el) => el.textContent);
        const ran = await page.evaluate(() => /debugged total 3/.test(document.getElementById('console').textContent));
        check(ran && /needs JSPI/.test(said), `the debugger without JSPI (${mode}): the program runs to the end, and the card says "${said.trim().slice(0, 60)}..."`);
    }
}

// 15. The CPX on a Crickit: attaching one draws the CPX sitting on the
// Crickit's artwork; its speaker terminal plays the CPX's A0 without the CPX's
// SPEAKER_ENABLE; another remote's code (Sony) reaches the program.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.evaluate(() => { document.getElementById('code').value = [
    'import array, math, time, board, audioio, audiocore, pulseio',
    'w = array.array("h", [int(math.sin(2 * math.pi * i / 50) * 10000) for i in range(50)])',
    'a = audioio.AudioOut(board.A0)', 'a.play(audiocore.RawSample(w, sample_rate=22000), loop=True)   # no SPEAKER_ENABLE',
    'p = pulseio.PulseIn(board.IR_RX, maxlen=100, idle_state=True)',
    'while len(p) < 25:', '    time.sleep(0.01)', 'print("ir pulses", len(p), "first", p[0])',
    'while True:', '    time.sleep(0.1)'].join('\n'); });
await page.click('#addCrickit');
await page.click('#run');
await page.waitForTimeout(800);
await page.click('.other-remote[data-proto="sony"]');
await waitFor(() => /ir pulses 25 first 2400/.test(document.getElementById('console').textContent), null, 10000);
await page.waitForTimeout(300);
const onCrickit = await page.evaluate(() => ({
    art: [...document.querySelectorAll('#cpxView img')].map((i) => i.getAttribute('src')),
    speaker: document.querySelector('.crickit-speaker')?.textContent, enabled: sim.audio.enabled() }));
await shot('19-cpx-on-crickit.png');
check(onCrickit.art.some((s) => /crickit-front/.test(s)) && onCrickit.art.some((s) => /cpx-front/.test(s)) && /playing 440 Hz/.test(onCrickit.speaker || '') && onCrickit.enabled,
    `CPX on a Crickit: drawn on its artwork; its speaker terminal ${onCrickit.speaker}; a Sony remote's code reaches the program ${JSON.stringify(onCrickit)}`);
await page.click('#stop');

// 16. Any IR code from the CPX page: a Sony SIRC 20-bit code (address 300,
// command 5) reaches the program as 41 pulses with Sony's 2.4 ms header; an
// out-of-range address is refused.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.evaluate(() => { document.getElementById('code').value = 'import time, board, pulseio\np = pulseio.PulseIn(board.IR_RX, maxlen=100, idle_state=True)\nwhile len(p) < 41:\n    time.sleep(0.01)\ntime.sleep(0.2)\nprint("any code", len(p), p[0])\n'; });
await page.click('#run');
await page.waitForTimeout(600);
await page.selectOption('#irProto', 'sony20');
await page.fill('#irAddr', '9000');
await page.click('#irSend');
const refused = await page.$eval('#irSendNote', (el) => el.textContent);
await page.fill('#irAddr', '300');
await page.fill('#irCmd', '5');
await page.click('#irSend');
await waitFor(() => /any code \d+ \d+/.test(document.getElementById('console').textContent), null, 10000);
const anyCode = await page.evaluate(() => document.getElementById('console').textContent.match(/any code (\d+) (\d+)/).slice(1).map(Number));
check(/address 0-8191/.test(refused) && anyCode[0] === 41 && anyCode[1] === 2400, `CPX "any code": Sony 20-bit reaches the program as ${anyCode[0]} pulses, header ${anyCode[1]} µs; an address out of range is refused ("${refused}")`);

// 17. The PyPortal Titano's page shows the back of the board from Adafruit's artwork.
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal_titano`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.waitForTimeout(500);
const titanoArt = await page.evaluate(() => { const img = [...document.images].find((i) => /titano-back/.test(i.src)); return img ? img.naturalWidth : 0; });
check(titanoArt > 0, `PyPortal Titano: the back of the board drawn from Adafruit's artwork (${titanoArt} px wide)`);

// 18. Bluetooth LE between two tabs (two PyPortals, ?blelink), with Adafruit's
// adafruit_ble from the bundle (CPWASM_BUNDLE_LIB): one advertises the UART
// service and answers in capitals, the other scans, connects and writes.
if (process.env.CPWASM_BUNDLE_LIB) {
    const { readdir: rd, readFile: rf } = await import('node:fs/promises');
    const pathm = await import('node:path');
    const lib = {};
    const walk = async (dir, rel) => { for (const e of await rd(dir, { withFileTypes: true })) { if (e.isDirectory()) await walk(pathm.join(dir, e.name), `${rel}/${e.name}`); else if (e.name.endsWith('.py')) lib[`${rel}/${e.name}`] = await rf(pathm.join(dir, e.name), 'utf8'); } };
    await walk(pathm.join(process.env.CPWASM_BUNDLE_LIB, 'adafruit_ble'), '/lib/adafruit_ble');
    // (A PyPortal's _bleio is CircuitPython's HCI one: its AirLift is started in Bluetooth mode by adafruit_airlift, as real
    // PyPortal BLE programs do, and its adapter given to BLERadio: no adapter otherwise.)
    await walk(pathm.join(process.env.CPWASM_BUNDLE_LIB, 'adafruit_airlift'), '/lib/adafruit_airlift');
    const url = `${base}/board.html?safemodewait=0&board=adafruit_pyportal&blelink&worker=0`;
    await page.goto(url);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
    // The second tab runs in the worker mode: its radio, air and link are in its worker.
    await page.evaluate((u) => window.open(u.replace('&worker=0', ''), '_blank', 'width=900,height=700'), url);
    const page2 = await app.waitForEvent('window', { timeout: 20000 });
    await page2.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
    const peripheralCode = ['from adafruit_ble import BLERadio', 'from adafruit_ble.advertising.standard import ProvideServicesAdvertisement',
        'from adafruit_ble.services.nordic import UARTService', 'from adafruit_airlift.esp32 import ESP32', 'ble = BLERadio(ESP32().start_bluetooth())', 'ble.name = "TabOne"', 'uart = UARTService()',
        'ble.start_advertising(ProvideServicesAdvertisement(uart))', 'print("advertising")', 'while not ble.connected:', '    pass',
        'line = uart.readline()', 'print("tab one got", line)', 'uart.write(line.upper())', 'while ble.connected:', '    pass', 'print("tab one done")'].join('\n');
    const centralCode = ['import time', 'from adafruit_ble import BLERadio', 'from adafruit_ble.advertising.standard import ProvideServicesAdvertisement',
        'from adafruit_ble.services.nordic import UARTService', 'from adafruit_airlift.esp32 import ESP32', 'ble = BLERadio(ESP32().start_bluetooth())', 'found = None',
        'for adv in ble.start_scan(ProvideServicesAdvertisement, timeout=10):', '    if UARTService in adv.services:', '        found = adv', '        break',
        'ble.stop_scan()', 'conn = ble.connect(found)', 'uart = conn[UARTService]', 'uart.write(b"across tabs\\n")', 'time.sleep(0.5)',
        'print("tab two got", uart.readline())', 'conn.disconnect()'].join('\n');
    for (const [pg, code] of [[page, peripheralCode], [page2, centralCode]]) {
        await pg.evaluate(({ files, code }) => { for (const [p, t] of Object.entries(files)) sim.board.writeFile(p, t); document.getElementById('code').value = code; }, { files: lib, code });
    }
    await page.click('#run');
    await waitFor(() => /advertising/.test(document.getElementById('console').textContent), null, 20000);
    await page2.waitForTimeout(500);
    await page2.click('#run');
    await page2.waitForFunction(() => /tab two got/.test(document.getElementById('console').textContent), null, { timeout: 30000 });
    const two = await page2.evaluate(() => document.getElementById('console').textContent.match(/tab two got .*/)[0]);
    await waitFor(() => /tab one done/.test(document.getElementById('console').textContent), null, 15000);
    const one = await page.evaluate(() => document.getElementById('console').textContent.match(/tab one got .*/)?.[0]);
    await shot('20-ble-two-tabs.png');
    const twoInWorker = await page2.evaluate(() => sim.worker);
    check(/ACROSS TABS/.test(two) && /across tabs/.test(one || '') && twoInWorker, `BLE between two tabs (two PyPortals, the second in the worker mode): "${one}", "${two}"`);
    await page2.close();
}

// 19. The page's phone (like Bluefruit Connect) with a PyPortal's UART
// service and adafruit_bluefruit_connect: text both ways, and a control pad
// button and a colour as the app's packets.
if (process.env.CPWASM_BUNDLE_LIB) {
    const { readdir: rd, readFile: rf } = await import('node:fs/promises');
    const pathm = await import('node:path');
    const lib = {};
    const walk = async (dir, rel) => { for (const e of await rd(dir, { withFileTypes: true })) { if (e.isDirectory()) await walk(pathm.join(dir, e.name), `${rel}/${e.name}`); else if (e.name.endsWith('.py')) lib[`${rel}/${e.name}`] = await rf(pathm.join(dir, e.name), 'utf8'); } };
    // (adafruit_airlift: a PyPortal's _bleio is the HCI one, its AirLift started in Bluetooth mode as real programs do.)
    for (const l of ['adafruit_ble', 'adafruit_bluefruit_connect', 'adafruit_airlift']) await walk(pathm.join(process.env.CPWASM_BUNDLE_LIB, l), `/lib/${l}`);
    // In the worker mode: the phone's requests go through the worker.
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal&worker`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const code = ['from adafruit_ble import BLERadio', 'from adafruit_ble.advertising.standard import ProvideServicesAdvertisement',
        'from adafruit_ble.services.nordic import UARTService', 'from adafruit_bluefruit_connect.packet import Packet',
        'from adafruit_bluefruit_connect.button_packet import ButtonPacket', 'from adafruit_bluefruit_connect.color_packet import ColorPacket',
        'from adafruit_airlift.esp32 import ESP32', 'ble = BLERadio(ESP32().start_bluetooth())', 'ble.name = "PhoneTest"', 'uart = UARTService()', 'ble.start_advertising(ProvideServicesAdvertisement(uart))',
        'while not ble.connected:', '    pass', 'line = uart.readline()', 'print("from the phone", line)', 'uart.write(line.upper())',
        'n = 0', 'while n < 2:', '    p = Packet.from_stream(uart)', '    if isinstance(p, ButtonPacket) and p.pressed:', '        print("button", p.button); n += 1',
        '    elif isinstance(p, ColorPacket):', '        print("color", p.color); n += 1'].join('\n');
    await page.evaluate(({ files, code }) => { for (const [p, t] of Object.entries(files)) sim.board.writeFile(p, t); document.getElementById('code').value = code; }, { files: lib, code });
    await page.click('#run');
    // Scan until the board advertises (Connect enabled): its start-up window (a board's 1 s: simulated safe mode) and
    // the BLE libraries' import come first.  (A fixed 1.5 s wait was enough before the window.)
    for (let t = 0; t < 40; t++) {
        await page.click('#phoneScan');
        await page.waitForTimeout(500);
        if (await page.isEnabled('#phoneConnect')) break;
    }
    await page.click('#phoneConnect');
    await page.fill('#phoneText', 'hello phone');
    await page.click('#phoneSend');
    await waitFor(() => /HELLO PHONE/.test(document.getElementById('phoneRx').textContent), null, 15000);
    const pad = page.locator('.pad[data-b="5"]');
    await pad.dispatchEvent('pointerdown'); await page.waitForTimeout(200); await pad.dispatchEvent('pointerup');
    await page.waitForTimeout(300);
    await page.evaluate(() => { const c = document.getElementById('phoneColor'); c.value = '#10ff20'; c.dispatchEvent(new Event('change')); });
    await waitFor(() => /color/.test(document.getElementById('console').textContent), null, 15000);
    const out = await page.evaluate(() => document.getElementById('console').textContent);
    await shot('21-ble-phone.png');
    check(/from the phone b'hello phone\\n'/.test(out) && /button 5/.test(out) && /color \(16, 255, 32\)/.test(out),
        `the page's phone (in the worker mode): text both ways ("HELLO PHONE" back), the up button and a colour as Bluefruit Connect packets: ${(out.match(/button .*|color .*/g) || []).join('; ')}`);
}

// 20. LoRa between two tabs: two Feather RP2040 RFM95s (?loralink) running the
// ping demo with adafruit_rfm9x; BOOT on one sends, the other receives it.
if (process.env.CPWASM_BUNDLE_LIB) {
    const { readFile: rf } = await import('node:fs/promises');
    const pathm = await import('node:path');
    const rfm9x = await rf(pathm.join(process.env.CPWASM_BUNDLE_LIB, 'adafruit_rfm9x.py'), 'utf8');
    const url = `${base}/board.html?safemodewait=0&board=adafruit_feather_rp2040_rfm&demo=ping&loralink&worker=0`;
    await page.goto(url);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
    // The second tab runs in the worker mode: its link runs in its worker.
    await page.evaluate((u) => window.open(u.replace('&worker=0', ''), '_blank', 'width=900,height=700'), url);
    const page2 = await app.waitForEvent('window', { timeout: 20000 });
    await page2.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
    for (const pg of [page, page2]) { await pg.evaluate((t) => sim.board.writeFile('/lib/adafruit_rfm9x.py', t), rfm9x); await pg.click('#run'); }
    await waitFor(() => /Press BOOT/.test(document.getElementById('console').textContent), null, 20000);
    await page2.waitForFunction(() => /Press BOOT/.test(document.getElementById('console').textContent), null, { timeout: 20000 });
    await page.dispatchEvent('#boot', 'pointerdown'); await page.waitForTimeout(300); await page.dispatchEvent('#boot', 'pointerup');
    await page2.waitForFunction(() => /received ping 1 RSSI/.test(document.getElementById('console').textContent), null, { timeout: 15000 });
    const heard = await page2.evaluate(() => document.getElementById('console').textContent.match(/received ping 1 RSSI -?\d+/)[0]);
    await shot('22-lora-two-tabs.png');
    const secondInWorker = await page2.evaluate(() => sim.worker);
    check(/received ping 1 RSSI -60/.test(heard) && secondInWorker, `LoRa between two tabs (two Feather RP2040 RFM95s, the second in the worker mode): BOOT on one, "${heard}" on the other`);
    await page2.close();
}

// 21. The Feather's FeatherWings on the page: ?parts=tft35 and a program
// drawing on it with adafruit_hx8357; a touch on the canvas reaches
// adafruit_tsc2007.
if (process.env.CPWASM_BUNDLE_LIB) {
    const { readFile: rf } = await import('node:fs/promises');
    const pathm = await import('node:path');
    const libs = {};
    for (const l of ['adafruit_hx8357.py', 'adafruit_tsc2007.py']) libs[`/lib/${l}`] = await rf(pathm.join(process.env.CPWASM_BUNDLE_LIB, l), 'utf8');
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_feather_rp2040_rfm&parts=tft35`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
    const code = ['import time, board, displayio, adafruit_hx8357, adafruit_tsc2007', 'from fourwire import FourWire', 'displayio.release_displays()',
        'd = adafruit_hx8357.HX8357(FourWire(board.SPI(), command=board.D10, chip_select=board.D9), width=480, height=320)',
        'g = displayio.Group()', 'p = displayio.Palette(1)', 'p[0] = 0x00FF00', 'g.append(displayio.TileGrid(displayio.Bitmap(40, 40, 1), pixel_shader=p, x=20, y=20))',
        'd.root_group = g', 'ts = adafruit_tsc2007.TSC2007(board.STEMMA_I2C())', 'while not ts.touched:', '    time.sleep(0.05)', 'print("touch at", ts.touch["x"] // 1000, ts.touch["y"] // 1000)'].join('\n');
    await page.evaluate(({ files, code }) => { for (const [p, t] of Object.entries(files)) sim.board.writeFile(p, t); document.getElementById('code').value = code; }, { files: libs, code });
    await page.click('#run');
    await waitFor(() => sim.state().tftPixel?.join() === '0,255,0', null, 20000);
    await page.locator('#wingViews canvas').scrollIntoViewIfNeeded();   // pressed where it is on screen, whatever the layout
    const box = await page.locator('#wingViews canvas').boundingBox();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.2); await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up();
    await waitFor(() => /touch at/.test(document.getElementById('console').textContent), null, 10000);
    const touched = await page.evaluate(() => document.getElementById('console').textContent.match(/touch at .*/)[0]);
    await shot('23-feather-tft-wing.png');
    check(/touch at 3 0/.test(touched), `the Feather's 3.5" TFT FeatherWing on the page: green square drawn, a touch on the canvas read by adafruit_tsc2007 ("${touched}")`);
}

// 22. The Circuit Playground Bluefruit's page: its artwork, the CPX's controls
// on its pins (button A reaches the program), no IR card, the Bluetooth card.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_bluefruit`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.evaluate(() => { document.getElementById('code').value = 'import time, board, digitalio\nb = digitalio.DigitalInOut(board.BUTTON_A)\nb.switch_to_input(pull=digitalio.Pull.DOWN)\nwhile not b.value:\n    time.sleep(0.02)\nprint("cpb button A")\n'; });
await page.click('#run');
await page.waitForTimeout(700);
await page.keyboard.down('a'); await page.waitForTimeout(300); await page.keyboard.up('a');
await waitFor(() => /cpb button A/.test(document.getElementById('console').textContent), null, 10000);
const cpbPage = await page.evaluate(() => ({ art: [...document.images].some((i) => /cpb-front/.test(i.src) && i.naturalWidth > 0),
    ir: Boolean(document.getElementById('irCard')), ble: Boolean(document.getElementById('phoneScan')) }));
await shot('24-cpb.png');
check(cpbPage.art && !cpbPage.ir && cpbPage.ble, `the Circuit Playground Bluefruit's page: its artwork, button A (the A key) reaches the program, no IR card, the Bluetooth card and phone ${JSON.stringify(cpbPage)}`);

// 23. The worker mode (?worker): the VM and the device models in a worker.
// A CPX program sees button A pressed on the page and lights the NeoPixels;
// the MagTag refreshes its e-paper; and during a computation the VM can't
// break into (a generator summed in C), the page stays responsive.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express&worker`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.evaluate(() => { document.getElementById('code').value = 'import time, board, digitalio, neopixel\np = neopixel.NeoPixel(board.NEOPIXEL, 10)\nb = digitalio.DigitalInOut(board.BUTTON_A)\nb.switch_to_input(pull=digitalio.Pull.DOWN)\nwhile not b.value:\n    time.sleep(0.02)\np.fill((0, 50, 0))\nprint("worker pressed")\nwhile True:\n    time.sleep(1)\n'; });
await page.click('#run');
await page.waitForTimeout(800);
await page.keyboard.down('a'); await page.waitForTimeout(300); await page.keyboard.up('a');
await waitFor(() => /worker pressed/.test(document.getElementById('console').textContent), null, 15000);
await page.waitForTimeout(300);
const wk = await page.evaluate(() => ({ worker: sim.worker, pixel: sim.devices.pixels.shown()[0] }));
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&worker`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.click('#run');
await waitFor(() => sim.devices.panel?.refreshCount >= 1, null, 20000);
const mtRefresh = await page.evaluate(() => sim.devices.panel.refreshCount);
await shot('25-magtag-worker.png');
await page.goto(`${base}/board.html?safemodewait=0&board=generic&worker`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.evaluate(() => { document.getElementById('code').value = 'print("start")\nprint("done", sum(i * i for i in range(6000000)) > 0)\n'; });
const worst = await page.evaluate(async () => {
    document.getElementById('run').click();
    let w = 0; const end = performance.now() + 3000;
    while (performance.now() < end) { const t = performance.now(); await new Promise((r) => setTimeout(r, 10)); w = Math.max(w, performance.now() - t - 10); }
    return Math.round(w);
});
check(wk.worker && wk.pixel.join() === '0,50,0' && mtRefresh >= 1 && worst < 250,
    `the worker mode: the CPX program sees button A and lights its NeoPixels (${wk.pixel}); the MagTag refreshes (${mtRefresh}); during a long computation the page's timers are at most ${worst} ms late (on the page's own thread it stalls for seconds)`);

// 23b. The worker mode's snapshots (review finding R56): the page asks for one at a time, and a
// snapshot that failed in the worker (a model's data throwing) got no reply, so the page never
// asked again: its view of the board froze while the program ran on.  A part whose snapshot
// throws once (sim_tests/browser/flaky_part.mjs); then a reply lost on the way (dropped here):
// each time the page's view keeps following the program (the frame count, a NeoPixel it cycles).
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express&worker`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.evaluate(() => { document.getElementById('code').value = 'import time, board, neopixel\np = neopixel.NeoPixel(board.NEOPIXEL, 10, auto_write=True)\ni = 0\nprint("cycling")\nwhile True:\n    i = (i + 1) % 200\n    p[0] = (i + 20, 0, 0)\n    time.sleep(0.05)\n'; });
await page.click('#run');
await waitFor(() => /cycling/.test(document.getElementById('console').textContent), null, 15000);
const viewMoves = async () => {
    const at = () => page.evaluate(() => ({ frames: sim.board.frameCount, red: sim.devices.pixels.shown()[0][0] }));
    const a = await at();
    await page.waitForTimeout(1500);
    const b = await at();
    return { ok: b.frames > a.frames && b.red !== a.red, text: `frames ${a.frames} -> ${b.frames}, NeoPixel 0's red ${a.red} -> ${b.red}` };
};
const snapBefore = await viewMoves();
workerLines.expect(/the flaky part failed its snapshot/);     // this check's own: not printed under a later failure
await page.evaluate(async () => {
    const url = new URL('/sim_tests/browser/flaky_part.mjs', location.href).href;
    sim.board.attach(url, 'attachFlaky', await import(url));
});
await waitFor(() => /flaky part failed its snapshot/.test(document.getElementById('console').textContent), null, 10000).catch(() => {});
const snapThrew = await viewMoves();
const snapSaid = await page.evaluate(() => (document.getElementById('console').textContent.match(/.*flaky part failed its snapshot.*/g) || []));
await page.evaluate(() => {        // the next snapshot reply is lost
    const w = sim.board.worker, handler = w.onmessage;
    let dropped = false;
    w.onmessage = (e) => { if (!dropped && e.data?.t === 'snap') { dropped = true; return; } handler(e); };
});
await page.waitForTimeout(300);
const snapLost = await viewMoves();
await page.evaluate(() => sim.board.ctrlC());
check(snapBefore.ok && snapThrew.ok && snapLost.ok && snapSaid.length === 1,
    `the worker mode's snapshots: the view follows the program (${snapBefore.text}); after a snapshot that threw, said once (${JSON.stringify(snapSaid)}): ${snapThrew.text}; after a reply that was lost: ${snapLost.text}`);

// 23c. A hidden tab, in the page mode (review finding R50): the board runs on, as a real one
// does when nobody looks at it.  The page stopped its loop when the tab was hidden, and a
// program saw one long sleep.  Hidden as a browser hides it: document.hidden, the
// visibilitychange event, and no animation frames delivered (held here until it shows again).
await page.goto(`${base}/board.html?safemodewait=0&board=generic&worker=0`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.evaluate(() => { document.getElementById('code').value = 'import time\nt0 = time.monotonic()\ni = 0\nwhile True:\n    i += 1\n    print("tick", i, round(time.monotonic() - t0, 1))\n    time.sleep(0.2)\n'; });
await page.click('#run');
await waitFor(() => /tick 3 /.test(document.getElementById('console').textContent), null, 20000);
const lastTick = () => page.evaluate(() => { const m = [...document.getElementById('console').textContent.matchAll(/tick (\d+) ([\d.]+)/g)].pop(); return m ? { n: Number(m[1]), t: Number(m[2]) } : { n: 0, t: 0 }; });
await page.evaluate(() => {
    window.__heldFrames = [];
    window.__realRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb) => { window.__heldFrames.push(cb); return 0; };
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
});
const hidAt = await lastTick();
await page.waitForTimeout(2000);
const hiddenEnd = await lastTick();
await page.evaluate(() => {
    delete document.hidden; delete document.visibilityState;
    window.requestAnimationFrame = window.__realRaf;
    document.dispatchEvent(new Event('visibilitychange'));
    for (const cb of window.__heldFrames.splice(0)) requestAnimationFrame(cb);
});
await page.waitForTimeout(1000);
const shownEnd = await lastTick();
await page.evaluate(() => sim.board.ctrlC());
check(hiddenEnd.n - hidAt.n >= 5 && hiddenEnd.t - hidAt.t >= 1.5 && shownEnd.n - hiddenEnd.n >= 3,
    `a hidden tab (page mode): the program runs on, ticks ${hidAt.n} -> ${hiddenEnd.n} in 2 s hidden (its clock ${hidAt.t} -> ${hiddenEnd.t} s), and on after it shows again (-> ${shownEnd.n})`);

// 24. The cards' frame (js/ui/cards.mjs): fold a card (kept after a reload),
// drag one beside the code, pop one out (a synced duplicate: a click in its
// window acts on the page, and the window shows the result), reset.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.evaluate(() => localStorage.clear());
await page.evaluate(() => sim.cards.fold('orientation-and-movement'));
await page.evaluate(() => {
    const h = document.querySelector('.card[data-card-key="parts-on-the-pads"] .card-handle');
    const t = document.querySelector('.card[data-card-key="code-py-and-the-serial-console"]');
    const dt = new DataTransfer(); const r = t.getBoundingClientRect();
    h.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    t.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 50, clientY: r.top + 5 }));
    t.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 50, clientY: r.top + 5 }));
    h.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
});
await page.reload();
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
const layout = await page.evaluate(() => ({ right: [...document.getElementById('rightColumn').children].map((c) => c.dataset.cardKey),
    folded: document.querySelector('.card[data-card-key="orientation-and-movement"]').classList.contains('collapsed'),
    title: document.querySelector('.card[data-card-key="orientation-and-movement"] .card-title').textContent.trim() }));
const [pop] = await Promise.all([app.waitForEvent('window', { timeout: 15000 }), page.evaluate(() => { sim.cards.popOut('parts-on-the-pads'); })]);
await pop.waitForTimeout(400);
await pop.click('#addCrickit');
await page.waitForTimeout(600);
const popped = { onPage: await page.evaluate(() => Boolean(sim.devices.crickit)), inWindow: await pop.evaluate(() => document.getElementById('crickitState').textContent) };
await shot('26-cards.png');
await pop.close();
await page.evaluate(() => localStorage.clear());
check(layout.right[0] === 'parts-on-the-pads' && layout.folded && /Orientation/.test(layout.title) && popped.onPage && /attached/.test(popped.inWindow),
    `cards: folded (its title still showing, kept after a reload), dragged beside the code, popped out (a click in its window attached the Crickit on the page; the window shows "${popped.inWindow.slice(0, 30)}…")`);

// 25. The page keeps the edited code.py (per board and demo) and the volume;
// the Drive card lists the drive and removes a file; the 3D control's Tap
// reaches adafruit_circuitplayground's tap detection.
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
await page.fill('#code', 'import time\nfrom adafruit_circuitplayground import cp\ncp.detect_taps = 1\nwhile not cp.tapped:\n    time.sleep(0.02)\nprint("page tap")\n');
await page.click('#run');
await page.waitForTimeout(1200);
await page.click('[data-act="tap"]');
await waitFor(() => /page tap/.test(document.getElementById('console').textContent), null, 10000);
await page.click('#driveRefresh');
await page.waitForTimeout(300);
const driveBefore = await page.$$eval('#driveList .drive-name', (tds) => tds.map((t) => t.textContent));
await page.click('#driveList .drive-row:first-child [data-a="rm"]');
await page.waitForTimeout(300);
const driveAfter = await page.$$eval('#driveList .drive-name', (tds) => tds.map((t) => t.textContent));
await page.reload();
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent));
const kept = await page.evaluate(() => ({ code: /page tap/.test(document.getElementById('code').value), note: !document.getElementById('codeSaved').hidden }));
await page.click('#revert');
await page.waitForTimeout(300);
const reverted = await page.evaluate(() => !/page tap/.test(document.getElementById('code').value));
await page.evaluate(() => localStorage.clear());
check(kept.code && kept.note && reverted && driveBefore.includes('/code.py') && driveAfter.length === driveBefore.length - 1,
    `the page keeps the edited code.py after a reload (and goes back to the demo's), the Drive card lists ${driveBefore.join(', ')} and removes one, and Tap reaches cp.tapped`);

// 26. The board speed: "about the real board" on the CPX measures this
// computer (hidden from the console) and runs a loop at about the real
// SAMD21's speed (~80k iterations a second), judged against what this
// computer can do (review finding R2): the same loop at full speed, right
// after.  A computer at least twice as fast as the chip must be brought to
// within a factor of two of it (the speed table's own accuracy); a slower one
// isn't slowed at all (the budget left at full speed); in between, neither
// far slower than it can run nor far faster than the chip.
// Then the same on the page's own thread with the clock in whole milliseconds, as Safari's is (its
// performance.now(), cut for privacy; the VM times its share by it): a share under a millisecond is saved up
// and run every few frames (js/speed.mjs SharesSaved).  (Before 482 each share ran until the clock moved, about
// a millisecond: in WebKit "about the real board" put the CPX at 300k loops a second, the calibration's shares
// down to 5 µs changing nothing.)  The clock made coarse by an init script, for pages asking ?testclock=ms: whole
// milliseconds whose ticks fall at the frames' starts, as WebKit's do (its frames, from timers, start just after the
// clock moves; a coarse clock ticking anywhere in a frame cost only half a millisecond on average, and didn't show
// it).  Without the saving, this ran at 174k (shares down to 47 µs changing nothing); with it, 83k.
await page.addInitScript(() => {
    if (!/[?&]testclock=ms\b/.test(location.search)) return;
    const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
    let phase = real();
    performance.now = () => phase + Math.floor(real() - phase);
    window.requestAnimationFrame = (cb) => raf((ts) => { phase = real(); cb(ts); });
});
for (const [q, how] of [['', ''], ['&worker=0&testclock=ms', ' with the clock in whole milliseconds, on the page\'s own thread']]) {
await page.goto(`${base}/board.html?safemodewait=0&board=circuitplayground_express${q}`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
{
    const loopFor = (label, n) => `import time\nt = time.monotonic_ns()\nfor i in range(${n}):\n    pass\nprint("${label}", ${n} * 1000000000 // max(1, time.monotonic_ns() - t))\n`;
    const loopRate = async (label, n) => {
        await page.evaluate((c) => { document.getElementById('code').value = c; }, loopFor(label, n));
        await page.click('#run');
        await waitFor((l) => new RegExp(`${l} \\d+`).test(document.getElementById('console').textContent), label, 60000);
        return page.evaluate((l) => Number(document.getElementById('console').textContent.match(new RegExp(`${l} (\\d+)`))[1]), label);
    };
    await page.selectOption('#speed', 'board');
    const lps = await loopRate('loops per second', 160000);    // about 2 s: a shorter loop shows more of the host's unevenness
    const hidden = await page.evaluate(() => !/\u0002speed/.test(document.getElementById('console').textContent));
    const cal = await page.evaluate(() => sim.speed);
    await page.selectOption('#speed', 'full');
    const full = await loopRate('at full speed', 300000);
    await page.evaluate(() => localStorage.clear());
    const target = cal?.target || 80000;
    const judged = how && full >= 2 * target ? lps > target / 2 && lps < target * 1.6     // (the coarse clock: closer, as it was 2.2x)
        : full >= 2 * target ? lps > target / 2 && lps < target * 2
        : full < target ? cal?.budgetUs === 8000 && lps > full / 2
            : lps > Math.min(target, full) / 2 && lps < target * 2;
    check(judged && hidden && cal,
        `board speed "about the real board" on the CPX${how}: a loop at ${lps} iterations a second (the SAMD21's estimated ~${target / 1000}k; this computer at full speed ${full}; calibration ${cal?.rounds?.map((r) => `${r.budgetUs} µs: ${r.measured}`).join(', ')}), the measuring hidden from the console`);
}
}

// 27. The MagTag on battery, a touch alarm on D10: the status line says what
// the sleep waits for (from the hidden escape), nothing is printed while it
// sleeps, the page's "touch D10" wakes it, and the end of the program prints
// CircuitPython's "Code done running.".
await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&power=battery`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.evaluate(() => { document.getElementById('code').value = 'import alarm, board, microcontroller\nprint("boot", microcontroller.cpu.reset_reason)\nif alarm.wake_alarm is None:\n    alarm.exit_and_deep_sleep_until_alarms(alarm.touch.TouchAlarm(pin=board.D10))\nprint("woke", type(alarm.wake_alarm).__name__)\n'; });
await page.click('#run');
await waitFor(() => /waiting for touch on GPIO10/.test(document.getElementById('status').textContent), null, 30000);
const sleepStatus = await page.evaluate(() => document.getElementById('status').textContent);
await page.dispatchEvent('#touchD10', 'pointerdown');
await waitFor(() => /woke TouchAlarm/.test(document.getElementById('console').textContent), null, 30000);
await page.dispatchEvent('#touchD10', 'pointerup');
await waitFor(() => /Code done running\./.test(document.getElementById('console').textContent), null, 15000);
const tcon = await page.evaluate(() => document.getElementById('console').textContent);
check(/DEEP_SLEEP_ALARM/.test(tcon) && !/Pretending|cpwasm/.test(tcon) && /Code done running/.test(tcon),
    `MagTag on battery: "${sleepStatus.trim()}", woken by touching D10, reset_reason DEEP_SLEEP_ALARM, no sleep messages, "Code done running." at the end`);

// 28. input() in code.py, typed on the page (the serial input line), in the
// worker mode; then the same line at the REPL once the program has ended.
await page.goto(`${base}/board.html?safemodewait=0&board=generic`);
await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
await page.evaluate(() => { document.getElementById('code').value = 'import time\nname = input("Name? ")\nprint("Hello", name)\n'; });
await page.click('#run');
await waitFor(() => /Name\? /.test(document.getElementById('console').textContent), null, 20000);
await page.fill('#serialIn', 'Ada');
await page.press('#serialIn', 'Enter');
await waitFor(() => /Hello Ada/.test(document.getElementById('console').textContent) && /Code done running/.test(document.getElementById('console').textContent), null, 20000);
await page.fill('#serialIn', 'import time; time.sleep(0.5); print(6 * 7)');
await page.press('#serialIn', 'Enter');
await waitFor(() => /\n42\s*\n>>> $/.test(document.getElementById('console').textContent), null, 20000);
const icon = await page.evaluate(() => document.getElementById('console').textContent);
check(/Name\? Ada\nHello Ada/.test(icon) && />>> import time; time.sleep\(0\.5\); print\(6 \* 7\)\n42\n>>> $/.test(icon),
    'the page\'s serial input: code.py\'s input() gets the typed line; afterwards a line goes to the REPL, where time.sleep() pauses and the prompt comes back');

// 28b. A line longer than the board's serial input holds (4087 bytes) pasted into the serial
// input line, for input() (review finding R48): the page keeps what doesn't fit and pushes it on
// the next frames.  It used to drop it, the Enter with it, and input() waited for good.
await page.evaluate(() => { document.getElementById('code').value = 's = input("Long? ")\nprint("got", len(s), s[:3], s[-3:])\n'; });
await page.click('#run');
await waitFor(() => /Long\? /.test(document.getElementById('console').textContent), null, 20000);
await page.fill('#serialIn', 'abc' + 'x'.repeat(9994) + 'xyz');
await page.press('#serialIn', 'Enter');
await waitFor(() => /got \d+/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
const longGot = await page.evaluate(() => (document.getElementById('console').textContent.match(/got \d+ \S+ \S+/) || ['(no line)'])[0]);
check(longGot === 'got 10000 abc xyz', `a 10,000-byte line pasted into the page's serial input reaches input() whole: ${longGot}`);

// 31. The drive as on a board, on the page: a boot.py that remounts CIRCUITPY gives it
// to code, which can then write, rename (the page's file layer now has rename and rmdir) and
// remove; Run again can't write code.py and says why.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=generic`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    await page.evaluate(() => window.sim.board.writeFile('/boot.py', 'import storage\nstorage.remount("/", readonly=False)\n'));
    await page.evaluate(() => { document.getElementById('code').value = 'import os, storage\nprint("readonly", storage.getmount("/").readonly)\nwith open("/a.txt", "w") as f:\n    f.write("hi")\nos.rename("/a.txt", "/b.txt")\nprint("renamed", open("/b.txt").read())\nos.mkdir("/d")\nos.rmdir("/d")\nos.remove("/b.txt")\nprint("rmdir and remove", "d" not in os.listdir("/") and "b.txt" not in os.listdir("/"))\n'; });
    await page.click('#run');
    await waitFor(() => /rmdir and remove/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const first = await page.evaluate(() => document.getElementById('console').textContent);
    await page.click('#run');
    await page.waitForTimeout(800);
    const second = await page.evaluate(() => document.getElementById('console').textContent);
    check(/readonly False/.test(first) && /renamed hi/.test(first) && /rmdir and remove True/.test(first) && /Can't write code\.py: the board's boot\.py gave CIRCUITPY to its code/.test(second),
        `the drive as on a board: boot.py's remount gave it to code (write, rename, mkdir, rmdir, remove on the page's file layer); Run again can't write code.py and says why`);
}

// 32. The Drive card's shared-drive box (off by default): ticked, the code writes CIRCUITPY
// without a boot.py and a warning shows; unticked, it's read-only to the code again.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=generic`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const off = await page.evaluate(() => ({ checked: document.getElementById('driveShared').checked, warn: !document.getElementById('driveSharedWarning').hidden }));
    await page.click('#driveShared');
    const warnOn = await page.evaluate(() => !document.getElementById('driveSharedWarning').hidden);
    await page.evaluate(() => { document.getElementById('code').value = 'with open("/w.txt", "w") as f:\n    f.write("ok")\nprint("written", open("/w.txt").read())\n'; });
    await page.click('#run');
    await waitFor(() => /written ok|Errno 30/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const sharedRun = await page.evaluate(() => document.getElementById('console').textContent);
    await page.click('#driveShared');
    await page.click('#run');
    await waitFor(() => /Errno 30/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const boardRun = await page.evaluate(() => document.getElementById('console').textContent);
    await page.evaluate(() => { try { localStorage.removeItem('cpwasm-drive-shared'); } catch {} });
    check(!off.checked && !off.warn && warnOn && /written ok/.test(sharedRun) && /Errno 30/.test(boardRun) && !/written ok/.test(boardRun),
        "the Drive card's shared-drive box: off by default; ticked, a warning shows and the code writes without a boot.py; unticked, the code can't (Errno 30)");
}

// 33. Pausing where the VM can't (Python called from C), with JSPI: on the page's own
// thread (?worker=0), a time.sleep() inside a generator a for loop drives used to freeze the
// page for the whole sleep; with JSPI (Chrome/Edge 137+, Firefox 153+, Safari 27+) the page's
// thread stays free.  Without JSPI the program still runs right, as before.
// What's judged is the page's own longest task (the Long Tasks API: how long its thread was
// held at a stretch), not the longest gap between animation frames: the browser can leave
// frames undelivered for 200 ms and more with the page's thread idle (review finding R3: under
// xvfb on two cores, more often with a used browser profile), which says nothing of the page.
// The gap is still printed.  A 300 ms loop first shows the measure sees a held thread.
// Each sleep is timed on its own (review finding R34: a running total rounded to 0.1 s failed
// when the host was 50 ms late anywhere): 0.6 s less at most 1 ms (a sleep is counted in whole
// milliseconds, here as on a board, so it can end up to 1 ms short by a finer clock), and late by
// no more than the longest gap between frames in the same run allows (a sleep ends at a frame),
// plus 50 ms.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=generic&worker=0`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const hasJspi = await page.evaluate(() => typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function');
    await page.evaluate(() => {
        document.getElementById('code').value = 'import time\ndef slow():\n    for i in range(3):\n        t = time.monotonic_ns()\n        time.sleep(0.6)\n        yield i, (time.monotonic_ns() - t) // 1000\nfor i, us in slow():\n    print("gen", i, us)\nprint("nested done")\n';
        window.__longTask = 0;
        // (Firefox and Safari have no Long Tasks API: there a timer every 10 ms, a task being how much longer than
        // that it waited.)
        window.__longTaskBy = PerformanceObserver.supportedEntryTypes?.includes('longtask') ? 'longtask' : 'timer';
        if (window.__longTaskBy === 'longtask') new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__longTask = Math.max(window.__longTask, e.duration); }).observe({ type: 'longtask' });
        else { let last = performance.now(); setInterval(() => { const t = performance.now(), held = t - last - 10; last = t; if (held > 50) window.__longTask = Math.max(window.__longTask, held); }, 10); }
    });
    await page.evaluate(() => { setTimeout(() => { const t = performance.now(); while (performance.now() - t < 300) { /* hold the thread */ } }, 0); });   // a task of the page's own
    await waitFor(() => window.__longTask > 0, null, 5000).catch(() => {});
    const probe = await page.evaluate(() => {
        const seen = Math.round(window.__longTask);
        window.__longTask = 0;
        window.__rafs = 0; window.__rafGap = 0; let last = performance.now();
        const tick = (t) => { window.__rafs++; window.__rafGap = Math.max(window.__rafGap, t - last); last = t; if (!window.__stopRaf) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        return seen;
    });
    await page.click('#run');
    await waitFor(() => /nested done/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    await page.waitForTimeout(500);                 // long tasks are reported a little after they end
    const r = await page.evaluate(() => { window.__stopRaf = true; return { text: document.getElementById('console').textContent, rafs: window.__rafs, gap: Math.round(window.__rafGap), task: Math.round(window.__longTask), by: window.__longTaskBy }; });
    const sleeps = [...r.text.matchAll(/gen (\d) (\d+)/g)].map((m) => ({ i: Number(m[1]), ms: Number(m[2]) / 1000 }));
    const lateBy = Math.max(50, r.gap) + 50;
    const right = sleeps.length === 3 && sleeps.every((s, k) => s.i === k && s.ms >= 599 && s.ms - 600 <= lateBy) && /nested done/.test(r.text);
    check(right && probe >= 250 && (!hasJspi || r.task < 200),
        `a sleep inside a generator on the page's own thread: right (${right}: sleeps of ${sleeps.map((s) => s.ms.toFixed(1)).join(', ')} ms, each to be 600 ms and up to ${lateBy} ms late); ${hasJspi ? `with JSPI the page's thread stayed free (its longest task ${r.task} ms` : `no JSPI in this browser: as before (its longest task ${r.task} ms`}; a 300 ms loop was seen as ${probe} ms (by ${r.by === 'longtask' ? 'the Long Tasks API' : 'a 10 ms timer'}); longest gap between frames ${r.gap} ms, ${r.rafs} frames)`);
}

// 34. The Drive card with a program of one's own (the interval timer for the Galactic Unicorn:
// fixtures/drive): adding code.py selects "code.py on the drive" with it in the editor; Run runs
// it (its boot.py: timer mode); Run again works while the code has the drive (the editor
// unchanged); Reset restarts the board keeping the files, and holding A's key through it gives
// boot.py's edit mode; Edit and Save change a file on the drive; Remove all empties it; Start
// fresh reloads the page as new.  No stray /CIRCUITPY folder at the start.
{
    const fx = (f) => new URL(`./fixtures/drive/${f}`, import.meta.url).pathname;
    const accept = (d) => d.accept();
    page.on('dialog', accept);
    await page.goto(`${base}/board.html?safemodewait=0&board=pimoroni_galactic_unicorn`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const list = () => page.evaluate(async () => (await sim.board.listFiles()).map((f) => f.path).join(' '));
    const conText = () => page.evaluate(() => document.getElementById('console').textContent);
    const atStart = await list();
    await page.setInputFiles('#driveAdd', [fx('boot.py'), fx('code.py'), fx('timer.toml')]);
    await page.waitForTimeout(800);
    const picked = await page.evaluate(() => ({ demo: document.getElementById('demo').value, code: document.getElementById('code').value.slice(0, 20) }));
    await page.click('#run');
    await waitFor(() => /interval timer/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const mode1 = (await conText()).match(/Timer mode|Edit mode/)?.[0];
    await page.click('#run');
    await page.waitForTimeout(1500);
    const again = !/Can't write/.test(await conText());
    await page.click('header h1');
    await page.keyboard.down('a');
    await page.click('#reset');
    await waitFor(() => /interval timer/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    await page.waitForTimeout(300);
    await page.keyboard.up('a');
    const mode2 = (await conText()).match(/Edit mode \(A was held\)/)?.[0];
    const kept = await list();
    await page.evaluate(() => [...document.querySelectorAll('#driveList .drive-row')].find((r) => /timer\.toml/.test(r.textContent)).querySelector('[data-a="edit"]').click());
    await page.waitForTimeout(400);
    await page.evaluate(() => { const c = document.getElementById('code'); c.value = c.value.replace(/amrap = \d+/, 'amrap = 300'); });
    await page.click('#fileSave');
    await page.waitForTimeout(300);
    const saved = await page.evaluate(async () => /amrap = 300/.test(new TextDecoder().decode(await sim.board.readFile('/timer.toml'))));
    await page.click('#driveClear');
    await page.waitForTimeout(500);
    const cleared = await list();
    // (Start fresh clears the page's kept drive, then reloads: wait for the new page.)
    await Promise.all([page.waitForNavigation({ timeout: 30000 }), page.click('#startFresh')]);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    // A fresh drive, as CircuitPython makes one on a board's first start: its own code.py (Hello World),
    // settings.toml and boot_out.txt, nothing of what was there.
    const fresh = await page.evaluate(async () => { const f = (await sim.board.listFiles()).map((x) => x.path).filter((p) => !p.startsWith('/.')); return { fresh: f.includes('/code.py') && f.includes('/settings.toml') && !f.includes('/timer.toml') && !f.includes('/boot.py'), opt: [...document.getElementById('demo').options].some((o) => o.value === '__drive__') }; });
    page.off('dialog', accept);
    // At the start, the drive CircuitPython makes on a board's first start (its code.py and settings.toml;
    // boot_out.txt once it has booted), nothing else.
    // (CircuitPython's own fresh drive: code.py, settings.toml, and on a board with sdcardio, as the MagTag, /sd's placeholder.txt:
    // supervisor/shared/filesystem.c; the simulator's has it since 405.)
    const freshList = (t) => t.split(' ').filter((p) => p && !/boot_out/.test(p)).join(' ') === '/code.py /sd/placeholder.txt /settings.toml';
    check(freshList(atStart) && picked.demo === '__drive__' && /^# Interval timer/.test(picked.code) && mode1 === 'Timer mode' && again && mode2
        && /\/boot\.py .*\/code\.py .*\/timer\.toml/.test(kept) && saved && cleared === '' && fresh.fresh && !fresh.opt,
        `the Drive card with one's own program: code.py added -> "code.py on the drive" in the editor; Run: ${mode1}; Run again: ${again ? 'ran' : 'refused'}; Reset holding A: ${mode2 || 'no edit mode'}, files kept; Edit + Save timer.toml (${saved}); Remove all; Start fresh`);
}

// 35. History: a change to the drive's code.py that didn't work can be undone.  The button
// says Save + Run with the drive's code.py; a broken edit, saved and run, fails; picking the
// version "added ..." in History puts the original back in the editor (the drive unchanged
// until it's run again); Save + Run then runs it, and the drive has the original again.
{
    const fx = (f) => new URL(`./fixtures/drive/${f}`, import.meta.url).pathname;
    await page.goto(`${base}/board.html?safemodewait=0&board=pimoroni_galactic_unicorn`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    await page.setInputFiles('#driveAdd', [fx('code.py'), fx('timer.toml')]);
    await page.waitForTimeout(800);
    const label = await page.evaluate(() => document.getElementById('run').textContent);
    const original = await page.evaluate(() => document.getElementById('code').value);
    await page.evaluate(() => { const c = document.getElementById('code'); c.value = c.value.replace('import time', 'import time\nthis is not python'); });
    await page.click('#run');
    await waitFor(() => /Traceback/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
    const broke = await page.evaluate(() => /Traceback/.test(document.getElementById('console').textContent));
    const opts = await page.evaluate(() => [...document.getElementById('history').options].map((o) => o.text));
    await page.evaluate(() => { const h = document.getElementById('history'); h.value = [...h.options].find((o) => /^added/.test(o.text)).value; h.dispatchEvent(new Event('change')); });
    const restored = await page.evaluate(() => document.getElementById('code').value);
    const driveStill = await page.evaluate(async () => /this is not python/.test(new TextDecoder().decode(await sim.board.readFile('/code.py'))));
    await page.click('#run');
    await waitFor(() => /interval timer/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const ran = await page.evaluate(() => /interval timer/.test(document.getElementById('console').textContent));
    const driveNow = await page.evaluate(async () => new TextDecoder().decode(await sim.board.readFile('/code.py')));
    check(label === 'Save + Run' && broke && opts.length >= 3 && /^saved/.test(opts[1]) && /^added/.test(opts[opts.length - 1])
        && restored === original && driveStill && ran && driveNow === original,
        `History: "${label}"; a broken edit saved and run fails (${broke}); History lists ${opts.length - 1} versions (${opts.slice(1).join(', ')}); picking "added" puts the original in the editor (the drive unchanged until run: ${driveStill}); Save + Run runs it (${ran}), the drive has the original again`);
}

// 36. The build with the C debug information (circuitpython.debuginfo.wasm, beside each build's
// release circuitpython.wasm) runs on the page through ?wasm=, for debugging the port's C code
// in the developer tools; the release build (the default) has none of it.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=generic&wasm=build-browser-sdk34/circuitpython.debuginfo.wasm`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    await page.evaluate(() => { document.getElementById('code').value = 'print("debug info build", 6 * 7)\n'; });
    await page.click('#run');
    await waitFor(() => /debug info build 42/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
    const ran = await page.evaluate(() => /debug info build 42/.test(document.getElementById('console').textContent));
    const sections = await page.evaluate(async () => {
        const has = async (u) => { const m = await WebAssembly.compile(await (await fetch(u)).arrayBuffer()); return WebAssembly.Module.customSections(m, '.debug_info').length > 0; };
        return { release: await has('build-browser-sdk34/circuitpython.wasm'), debuginfo: await has('build-browser-sdk34/circuitpython.debuginfo.wasm') };
    });
    check(ran && !sections.release && sections.debuginfo,
        `the build with C debug information runs through ?wasm= (${ran}); debug information: release ${sections.release ? 'has it' : 'none'}, debuginfo build ${sections.debuginfo ? 'has it' : 'none'}`);
}

// 36b. ?wasm= takes only this site's own files (review finding R20).  A build gets the page's
// imports, so a link naming another site's wasm would run that site's code here.  Another origin
// (a second server, which allows the request as any site could) is offered: the page must not
// fetch it, must say so and load the board's own build; and js/board.mjs, which the worker uses
// too, must refuse it by itself.
{
    let foreignHits = 0;
    const foreign = http.createServer((req, res) => {
        foreignHits++;
        res.writeHead(200, { 'Content-Type': 'application/wasm', 'Access-Control-Allow-Origin': '*' });
        res.end(readFileSync(path.join(root, 'build-browser-sdk34/circuitpython.wasm')));
    });
    await new Promise((r) => foreign.listen(0, '127.0.0.1', r));
    const other = `http://127.0.0.1:${foreign.address().port}/circuitpython.wasm`;
    const seen = {};
    for (const mode of ['worker', 'worker=0']) {
        const before = foreignHits;
        await page.goto(`${base}/board.html?safemodewait=0&board=generic&${mode}&wasm=${encodeURIComponent(other)}`);
        await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000).catch(() => {});
        const said = await page.evaluate(() => /\?wasm= ignored/.test(document.getElementById('console').textContent));   // (Run clears the console)
        await page.evaluate(() => { document.getElementById('code').value = 'print("own build", 6 * 7)\n'; });
        await page.click('#run').catch(() => {});
        await waitFor(() => /own build 42/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
        seen[mode] = { said, ran: await page.evaluate(() => /own build 42/.test(document.getElementById('console').textContent)), hits: foreignHits - before };
    }
    const direct = await page.evaluate(async (url) => {
        const { CircuitPython } = await import('./js/board.mjs');
        try { await CircuitPython.create({ wasmUrl: url, persist: false, autoLifecycle: false }); return 'loaded'; } catch (e) { return String(e.message || e); }
    }, other);
    const directHits = foreignHits - seen.worker.hits - seen['worker=0'].hits;
    foreign.close();
    check(['worker', 'worker=0'].every((m) => seen[m].hits === 0 && seen[m].said && seen[m].ran) && /origin/.test(direct) && directHits === 0,
        `?wasm= with another site's file: not fetched (requests: worker mode ${seen.worker.hits}, page mode ${seen['worker=0'].hits}, js/board.mjs itself ${directHits}), the page says so (${seen.worker.said}, ${seen['worker=0'].said}) and runs the board's own build (${seen.worker.ran}, ${seen['worker=0'].ran}); js/board.mjs: "${direct.slice(0, 70)}"`);
}

// 37. Syntax colouring (js/ui/highlight.mjs): a layer behind the editor shows the same text
// coloured, the editor's own text transparent; set by a script or typed, it repaints; it scrolls
// with the editor; a drive file opened with Edit gets its own language (TOML).  The layer
// repaints on the next animation frame after the text changes, and under xvfb a frame can be
// 150 to 250 ms late: each step waits for the layer to match the editor, not for a fixed time.
{
    const layerMatches = () => waitFor(() => { const l = document.querySelector('.hl-layer'); return l && l.textContent === document.getElementById('code').value + '\n'; }, null, 5000).catch(() => {});
    await page.goto(`${base}/board.html?safemodewait=0&board=generic`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const code = '@property\ndef blink(self, n=3):\n    """Blink."""  # a comment\n    for i in range(n):\n        print(f"on {i}", 0.5)\n';
    await page.evaluate((c) => { document.getElementById('code').value = c; }, code);
    await layerMatches();
    const a = await page.evaluate(() => {
        const ta = document.getElementById('code'), layer = document.querySelector('.hl-layer');
        const cls = (c) => [...layer.querySelectorAll('.hl-' + c)].map((e) => e.textContent);
        return { same: layer.textContent === ta.value + '\n', transparent: getComputedStyle(ta).color, kw: cls('kw'), fn: cls('fn'), str: cls('str'), com: cls('com'), num: cls('num'), dec: cls('dec'), bi: cls('bi') };
    });
    await page.click('#code');
    await page.keyboard.press('Control+End');
    await page.keyboard.type('while True:\n    pass\n');
    await layerMatches();
    const typed = await page.evaluate(() => { const l = document.querySelector('.hl-layer'); return l.textContent === document.getElementById('code').value + '\n' && [...l.querySelectorAll('.hl-kw')].some((e) => e.textContent === 'while'); });
    await shot('37-syntax-colouring.png');
    await page.evaluate(() => { const ta = document.getElementById('code'); ta.value = Array.from({ length: 300 }, (_, i) => `x${i} = ${i}  # line ${i}`).join('\n'); });
    await layerMatches();
    const scrolled = await page.evaluate(async () => { const ta = document.getElementById('code'); ta.scrollTop = 600; ta.dispatchEvent(new Event('scroll')); await new Promise((r) => setTimeout(r, 50)); return [ta.scrollTop, document.querySelector('.hl-layer').scrollTop]; });
    check(a.same && a.transparent === 'rgba(0, 0, 0, 0)' && a.kw.includes('def') && a.kw.includes('for') && a.fn.includes('blink') && a.str.length === 2 && a.com.length === 1
        && a.num.includes('0.5') && a.dec.includes('@property') && a.bi.includes('range') && typed && scrolled[0] > 0 && scrolled[0] === scrolled[1],
        `syntax colouring: the layer's text = the editor's; keywords ${a.kw.join(' ')}, a function name, ${a.str.length} strings, a comment, numbers, a decorator, built-ins; typing repaints (${typed}); it scrolls with the editor (${scrolled.join(' = ')})`);
    // A drive file opened with Edit: TOML.
    const fx = new URL('./fixtures/drive/timer.toml', import.meta.url).pathname;
    await page.setInputFiles('#driveAdd', [fx]);
    await waitFor(() => [...document.querySelectorAll('#driveList .drive-row')].some((r) => /timer\.toml/.test(r.textContent)), null, 10000);
    await page.evaluate(() => [...document.querySelectorAll('#driveList .drive-row')].find((r) => /timer\.toml/.test(r.textContent)).querySelector('[data-a="edit"]').click());
    // (The file's text comes from the drive, after the click: its keys coloured, then the layer whole.)
    await waitFor(() => document.querySelector('.hl-layer .hl-key'), null, 5000).catch(() => {});
    await layerMatches();
    const toml = await page.evaluate(() => ({ keys: document.querySelectorAll('.hl-layer .hl-key').length, nums: document.querySelectorAll('.hl-layer .hl-num').length, py: document.querySelectorAll('.hl-layer .hl-kw').length }));
    check(toml.keys >= 5 && toml.nums >= 5, `a TOML file opened with Edit is coloured as TOML: ${toml.keys} keys, ${toml.nums} numbers`);
}

// 38. The theme: the header's switch (System, Light, Dark), remembered, also as ?theme=; the
// system's setting otherwise.  The page and the editor's colours follow it.
{
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const kw = () => page.evaluate(() => { const e = document.querySelector('.hl-layer .hl-kw'); return e ? getComputedStyle(e).color : null; });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${base}/board.html?safemodewait=0&board=pimoroni_galactic_unicorn`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const light = { bg: await bg(), kw: await kw() };
    await page.selectOption('#theme', 'dark');
    await page.waitForTimeout(100);
    const dark = { bg: await bg(), kw: await kw() };
    await shot('38-theme-dark.png');
    await page.reload();
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const kept = { bg: await bg(), sel: await page.evaluate(() => document.getElementById('theme').value) };
    await page.selectOption('#theme', '');
    await page.emulateMedia({ colorScheme: 'dark' });
    const sysDark = await bg();
    await page.selectOption('#theme', 'light');
    const chosenLight = await bg();
    await shot('38-theme-light.png');
    await page.selectOption('#theme', '');
    await page.emulateMedia({ colorScheme: 'light' });
    const back = await bg();
    await page.goto(`${base}/board.html?safemodewait=0&board=generic&theme=dark`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const param = await bg();
    await page.emulateMedia({ colorScheme: null });
    const L = 'rgb(243, 242, 238)', D = 'rgb(23, 24, 27)';
    check(light.bg === L && dark.bg === D && light.kw !== dark.kw && kept.bg === D && kept.sel === 'dark' && sysDark === D && chosenLight === L && back === L && param === D,
        `the theme: Dark chosen on a light system (${dark.bg}; the editor's keyword colour ${light.kw} -> ${dark.kw}), kept after a reload; Light chosen on a dark system; System follows it; ?theme=dark`);
}

// 39. The logic analyzer: on the MagTag, SDA clicked in the Wiring card gets a probe (and the
// recording starts); the dishwasher demo's I2C decodes, with SCL as the clock row, and the note
// says the line is drawn from the transactions; a trigger on an I2C address fires.  On the page's
// own thread (?worker=0), a probe on the red LED from the picker records its real changes.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&demo=wake_on_flip`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const sda = page.locator('#wiring .wr-signal', { hasText: /^SDA$/ }).first();
    await sda.scrollIntoViewIfNeeded();
    await sda.click();
    await page.click('#run');
    // Until the recorder has the demo's I2C (a slow, just-started machine takes longer).  One
    // question at a time, four a second: page.waitForFunction would start an async check every
    // 100 ms whether or not the last had finished, and the worker's queue of views would hold up
    // the page's own Run.
    for (let i = 0; i < 80; i++) {
        const have = await page.evaluate(async () => {
            const st = await sim.board.analyzer('status');
            return (await sim.board.analyzer('view', [33], st.t0, st.now, 200))[0].decode.length > 0;
        });
        if (have) break;
        await page.waitForTimeout(250);
    }
    const st = await page.evaluate(() => sim.analyzer.state());
    // What ran (for a failure: the editor's first line, the console's end).
    const ran = await page.evaluate(async () => ({ code: document.getElementById('code').value.split('\n').find((l) => l.trim() && !l.startsWith('#')) || '', con: document.getElementById('console').textContent.slice(-120).replace(/\s+/g, ' '),
        status: document.getElementById('status').textContent, speed: document.getElementById('speed')?.value, state: sim.board.state, runDisabled: document.getElementById('run').disabled, url: location.search,
        worker: await Promise.race([sim.board.codeHasDrive().then(() => 'answers'), new Promise((r) => setTimeout(() => r('no answer in 2 s'), 2000))]),
        budget: await Promise.race([sim.board.setBudget ? Promise.resolve(sim.board.setBudget(8000)).then(() => 'answers') : 'n/a', new Promise((r) => setTimeout(() => r('no answer in 2 s'), 2000))]) }));
    const marked = await page.evaluate(() => [...document.querySelectorAll('#wiring .wr-probe')].filter((c) => c.getAttribute('visibility') === 'visible').length);
    // The first I2C transaction, shown at about 1.5 ms wide.
    const first = await page.evaluate(async () => {
        const st = await sim.board.analyzer('status');
        const v = await sim.board.analyzer('view', [33], st.t0, st.now, 2000);
        const d = v[0].decode;
        return d.length ? { t0: d[0].t0, texts: d.slice(0, 12).map((x) => x.text), role: v[0].role, clock: v[0].clock, notes: v[0].notes } : null;
    });
    if (first) await page.evaluate((t) => sim.analyzer.show(t - 0.05, t + 1.5), first.t0);
    await page.waitForTimeout(400);
    await page.locator('.card:has(.la-canvas)').scrollIntoViewIfNeeded();
    if (shots) await page.locator('.card:has(.la-canvas)').screenshot({ path: path.join(shots, '39-logic-analyzer-i2c.png') });   // (as shot() does: only when a folder is given)
    const rows = await page.evaluate(() => sim.analyzer.state().rows.map((r) => r.kind + ':' + (r.label || '')));
    const notes = await page.evaluate(() => document.querySelector('.la-notes').textContent);
    // A trigger on the LIS3DH's address, armed, then the board reset: it fires on the first transaction.
    await page.evaluate(() => { sim.analyzer.setTrigger('i2c', '19'); });
    await page.evaluate(() => sim.analyzer.record(true));
    await page.click('#reset');
    await waitFor(() => sim.analyzer.state().triggered !== null, null, 15000).catch(() => {});
    const trig = await page.evaluate(() => sim.analyzer.state().triggered);
    // (When it didn't fire: the trigger as armed, and what the recorder holds.)
    const trigWhy = trig !== null ? '' : await page.evaluate(async () => { const s = sim.analyzer.state(); const st = await sim.board.analyzer('status'); const l = await sim.board.analyzer('summary');
        return JSON.stringify({ trigger: s.trigger, pending: s.pending, running: s.running, st, n: l.length, first19: l.find((x) => /0x19/.test(x)) }); });
    check(st.running && st.probes[0] === 33 && marked === 1 && first && first.role.kind === 'i2c' && first.clock === 34
        && first.texts[0] === 'S' && /^0x19 [WR]$/.test(first.texts[1]) && rows.includes('decode:') && rows.some((r) => /SCL .*\(clock\)/.test(r))
        && /Drawn from the I2C transactions at 100 kHz/.test(notes) && trig !== null,
        `the logic analyzer: SDA from the Wiring card (CH1, marked there), recording; the demo's I2C decodes ${first ? first.texts.slice(0, 6).join(' ') : `- (ran: ${JSON.stringify(ran)})`}...; rows ${rows.join(', ')}; the note; a trigger on 0x19 fired (${trig !== null}) ${trigWhy}`);
    // On the page's own thread: the red LED (GPIO13) from the picker.
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&worker=0`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    await page.selectOption('.la-pin[data-i="1"]', '13');
    await page.evaluate(() => { document.getElementById('code').value = 'import board, digitalio, time\nled = digitalio.DigitalInOut(board.LED)\nled.switch_to_output()\nfor v in (1, 0, 1, 0):\n    led.value = v\n    time.sleep(0.05)\n'; });
    await page.click('#run');
    await waitFor(() => /digital/.test(document.querySelector('.la-role[data-i="1"]')?.textContent || '') && /Real changes/.test(document.querySelector('.la-notes')?.textContent || ''), null, 15000).catch(() => {});
    const ledView = await page.evaluate(async () => {
        const { LogicRecorder } = await import('./js/analyzer/recorder.mjs');
        void LogicRecorder;
        return { probes: sim.analyzer.state().probes, role: document.querySelector('.la-role[data-i="1"]').textContent, notes: document.querySelector('.la-notes').textContent,
            ran: /Code done running/.test(document.getElementById('console').textContent) };
    });
    // (Whether the program ran too: 484's Firefox run left this page with the run's fetch of the demo's files still going.)
    check(ledView.probes[1] === 13 && /digital/.test(ledView.role) && /Real changes, timed as the simulator makes them/.test(ledView.notes),
        `on the page's own thread: CH2 on the red LED from the picker (${ledView.role}); its note says how it's timed (the program ${ledView.ran ? 'ran' : 'not done yet'})`);
}

// 40. The Raspberry Pi Pico 2 W: the blink demo lights the board view's LED (board.LED, on the
// CYW43439) in step with the program; with the power switched to a 4.10 V battery, the
// pins-and-power demo reads VBUS_SENSE low and VSYS 4.10 V.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=raspberry_pi_pico2_w&demo=blink`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    await page.click('#run');
    await waitFor(() => /LED on\nLED off\nLED on/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
    const seen = new Set();
    for (let i = 0; i < 10; i++) { seen.add(await page.evaluate(() => document.getElementById('picoLedGlow').getAttribute('opacity'))); await page.waitForTimeout(150); }
    await shot('40-pico2w.png');
    await page.check('input[name="picoPower"][value="battery"]');
    await page.fill('#picoBattery', '410');
    await page.dispatchEvent('#picoBattery', 'input');
    await page.selectOption('#demo', 'pins_and_power');
    await page.waitForTimeout(300);
    await page.click('#run');
    await waitFor(() => /battery\s+VSYS 4\.10 V/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
    const con = await page.evaluate(() => document.getElementById('console').textContent);
    check(seen.has('0') && seen.has('0.75') && /battery\s+VSYS 4\.10 V/.test(con),
        `the Pico 2 W: the LED on the CYW43439 lights in the board view as the program blinks it (${[...seen].join('/')}); on a 4.10 V battery the program reads "${(con.match(/battery[^\n]*/) || ['-'])[0]}"`);
}

// 40b. The Raspberry Pi Pico 2: the Pico 2 W's view without the Wi-Fi chip; the blink demo lights the LED (GP25),
// its wiring view shows the board's own pins, and on a 3.90 V battery the pins-and-power demo reads it.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=raspberry_pi_pico2&demo=blink`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const view = await page.evaluate(() => ({ label: document.getElementById('picoView')?.getAttribute('aria-label'),
        wifi: [...document.querySelectorAll('#picoView text')].some((t) => /CYW43439|antenna/.test(t.textContent)),
        wires: document.querySelectorAll('#wiring svg.mt-wiring .wr-line').length,
        led: [...document.querySelectorAll('#wiring text')].some((t) => /LED · GP25/.test(t.textContent)) }));
    await page.click('#run');
    await waitFor(() => /LED on\nLED off\nLED on/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
    const seen = new Set();
    for (let i = 0; i < 10; i++) { seen.add(await page.evaluate(() => document.getElementById('picoLedGlow').getAttribute('opacity'))); await page.waitForTimeout(150); }
    await shot('40b-pico2.png');
    await page.check('input[name="picoPower"][value="battery"]');
    await page.fill('#picoBattery', '390');
    await page.dispatchEvent('#picoBattery', 'input');
    await page.selectOption('#demo', 'pins_and_power');
    await page.waitForTimeout(300);
    await page.click('#run');
    await waitFor(() => /battery\s+VSYS 3\.90 V/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
    const con = await page.evaluate(() => document.getElementById('console').textContent);
    check(view.label === 'Raspberry Pi Pico 2, seen from above' && !view.wifi && view.wires >= 10 && view.led
        && seen.has('0') && seen.has('0.75') && /battery\s+VSYS 3\.90 V/.test(con),
        `the Pico 2: its view without the Wi-Fi chip (${view.label}; Wi-Fi drawn: ${view.wifi}), its wiring view (${view.wires} wires, LED · GP25: ${view.led}), the LED lights as the program blinks it (${[...seen].join('/')}); on a 3.90 V battery the program reads "${(con.match(/battery[^\n]*/) || ['-'])[0]}"`);
}

// 45. The Adafruit Fruit Jam: the monitor above the board view shows the DVI port's picture (the shapes demo draws on
// board.DISPLAY, which CircuitPython started at boot at 720x400 on the default 1080p monitor); the lights demo colours
// the board view's NeoPixels, and BUTTON1 clicked on the board view changes its speed; the tune demo sets up the DAC
// (adafruit_tlv320), and the Audio line shows the speaker's level.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam&demo=dvi_shapes&autorun`);
    await waitFor(() => window.sim && /DVI display 720 x 400/.test(document.getElementById('console').textContent), null, 60000).catch(() => {});
    await page.waitForTimeout(1500);
    const screen = await page.evaluate(() => {
        const c = document.getElementById('fjScreen'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const seen = new Set();
        for (let i = 0; i < d.length; i += 4 * 97) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
        return { colors: seen.size, label: document.getElementById('fjMonitor').textContent, con: document.getElementById('console').textContent };
    });
    await shot('45-fruit-jam.png');
    await page.selectOption('#demo', 'lights_and_buttons');
    await page.waitForTimeout(300);
    await page.click('#run');
    await waitFor(() => /BUTTON1 speed/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    await page.waitForTimeout(500);
    const box = await page.locator('#fjView .fj-button[data-name="BUTTON1"] rect').boundingBox();
    if (box) { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(250); await page.mouse.up(); }
    await waitFor(() => /speed 4/.test(document.getElementById('console').textContent), null, 10000).catch(() => {});
    const lights = await page.evaluate(() => ({ fills: [...document.querySelectorAll('#fjView .fj-pixel')].map((e) => e.getAttribute('fill')),
        con: document.getElementById('console').textContent }));
    // The tune demo: the DAC set up by adafruit_tlv320, the speaker's level on the Audio line.
    await page.selectOption('#demo', 'tune');
    await page.waitForTimeout(300);
    await page.click('#run');
    await waitFor(() => /speaker on;/.test(document.getElementById('console').textContent), null, 30000).catch(() => {});
    await page.waitForTimeout(500);
    const audioLine = await page.evaluate(() => document.getElementById('fjAudio').textContent);
    check(/DVI display 720 x 400/.test(screen.con) && screen.colors >= 5 && /1080p monitor/.test(screen.label)
        && lights.fills.length === 5 && lights.fills.every((f) => f !== '#222') && /speed 4/.test(lights.con) && /speaker -18\.0 dB/.test(audioLine),
        `the Fruit Jam: the monitor shows the shapes demo at 720x400 (${screen.colors} colours sampled; "${screen.label}"); the five NeoPixels lit (${lights.fills.join(' ')}); BUTTON1 clicked: "${(lights.con.match(/speed \d+/) || ['-'])[0]}"; the tune demo's DAC: "${audioLine}"`);
}

// 45b. The Fruit Jam's microSD card: a file put on it while it's out of the slot (as at a computer); "a card in the
// slot" ticked, CircuitPython mounts it at /sd by itself (a program lists the card's file), the board view shows it in
// the slot and the file picker is off (a computer only reads it); taken out, /sd is CIRCUITPY's folder again.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000).catch(() => {});
    await page.evaluate(() => sim.cardFile('hello.txt', new TextEncoder().encode('hello from the card\n')));
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => ({ list: document.getElementById('fjSdList').textContent, picker: document.getElementById('fjSdFiles').disabled }));
    await page.check('#fjSdIn');
    await page.waitForTimeout(500);
    const listSd = async (tag) => {
        await page.evaluate((t) => { document.getElementById('code').value = `import os\nprint("${t}", sorted(os.listdir("/sd")))\n`; }, tag);
        await page.click('#run');
        await waitFor((t) => new RegExp(`${t} \\[`).test(document.getElementById('console').textContent), tag, 20000).catch(() => {});
        return page.evaluate((t) => (document.getElementById('console').textContent.match(new RegExp(`${t} \\[[^\\]]*\\]`)) || ['-'])[0], tag);
    };
    const inSlot = await listSd('card_in');
    const shown = await page.evaluate(() => ({ card: document.getElementById('fjCard').getAttribute('opacity'), picker: document.getElementById('fjSdFiles').disabled,
        list: document.getElementById('fjSdList').textContent }));
    await page.locator('#fjSdIn').scrollIntoViewIfNeeded();
    await shot('45b-fruit-jam-sd.png');
    await page.uncheck('#fjSdIn');
    await page.waitForTimeout(500);
    const outOfSlot = await listSd('card_out');
    check(!before.picker && /out of the slot · on the card: hello\.txt/.test(before.list) && /card_in \['hello\.txt'\]/.test(inSlot) && shown.card === '1' && shown.picker
        && /in the slot/.test(shown.list) && /card_out \['placeholder\.txt'\]/.test(outOfSlot),
        `the Fruit Jam's microSD card: put on while out ("${before.list}"); in the slot: ${inSlot} (the board view's card ${shown.card}, the picker ${shown.picker ? 'off' : 'on'}); taken out: ${outOfSlot}`);
}

// 45c. The Fruit Jam's ESP32-C6: the wifi_quote demo with the Network card on through its offline stand-ins:
// adafruit_esp32spi joins, adafruit_requests fetches Adafruit's quote (the stand-in's), the Wi-Fi line shows it joined.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam&demo=wifi_quote`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000).catch(() => {});
    await page.check('#netOn');
    await page.selectOption('#netBackend', 'standins');
    await page.click('#run');
    await waitFor(() => /\n {2}- /.test(document.getElementById('console').textContent), null, 30000).catch(() => {});
    await waitFor(() => /joined "/.test(document.getElementById('fjWifi').textContent), null, 5000).catch(() => {});
    const wifi = await page.evaluate(() => ({ con: document.getElementById('console').textContent, line: document.getElementById('fjWifi').textContent,
        log: document.getElementById('netLog').textContent }));
    check(/ESP32-C6 firmware 3\.4\.0/.test(wifi.con) && /Joined, IP address 192\.168\.4\.3/.test(wifi.con) && /\n {2}- \S/.test(wifi.con)
        && /joined "my-network"/.test(wifi.line) && /connect www\.adafruit\.com:443 \(TLS\) -> open/.test(wifi.log),
        `the Fruit Jam's Wi-Fi: the wifi_quote demo through the ESP32-C6 and the stand-ins ("${(wifi.con.match(/\n {2}- .*/) || ['-'])[0].trim()}"); "${wifi.line}"`);
    await page.evaluate(() => localStorage.clear());
}

// 45d. The same ESP32-C6 through CircuitPython's own _airlift on a page without JSPI (?jspi=0, as in Safari): a name
// looked up while the transport waits in C, which can't pause there.  The fetch backend answers lookups at once, so
// the GET (by name, to this page's server) is done in moments, where it waited out the transport's 10 s timeout.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam&demo=wifi_quote&jspi=0`);    // (the demo's libraries)
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000).catch(() => {});
    await page.check('#netOn');
    await page.fill('#netAllow', 'localhost');
    await page.dispatchEvent('#netAllow', 'change');
    const port = new URL(base).port;
    await page.evaluate((port) => { document.getElementById('code').value = [
        'import time, _airlift, adafruit_connection_manager, adafruit_requests',
        'from adafruit_esp32spi import adafruit_esp32spi',
        '_airlift.init()',
        'esp = adafruit_esp32spi.ESP_SPIcontrol()',
        'esp.connect_AP("my-network", "secret")',
        't0 = time.monotonic()',
        'pool = adafruit_connection_manager.get_radio_socketpool(esp)',
        'requests = adafruit_requests.Session(pool, adafruit_connection_manager.get_radio_ssl_context(esp))',
        `print("core got:", requests.get("http://localhost:${port}/api/fruitjam").text, "in %.1f s" % (time.monotonic() - t0))`,
        '_airlift.release()'].join('\n'); }, port);
    await page.click('#run');
    await waitFor(() => /core got:|Error/.test(document.getElementById('console').textContent), null, 30000).catch(() => {});
    const con = await page.evaluate(() => document.getElementById('console').textContent);
    const secs = Number((con.match(/core got: .* in ([\d.]+) s/) || [])[1]);
    check(/core got: hello from the page's server \/api\/fruitjam/.test(con) && secs < 5,
        `without JSPI, _airlift's lookup and GET through the fetch backend: "${(con.match(/core got:.*|\w+Error.*/) || ['-'])[0]}"`);
    await page.evaluate(() => localStorage.clear());
}

// 45e. The Fruit Jam's USB host (?usb=keyboard_mic: a keyboard and a microphone): the monitor clicked, keys typed on
// the page go to the USB keyboard (Shift held over H, then I, Enter: input() gets "Hi" through the keyboard workflow),
// and the USB host line says so; a program recording from the microphone (usb_host_audio) shows it streaming there.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam&usb=keyboard_mic`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000).catch(() => {});
    // (The page says Ready before its first frame, which fills the board's lines: the line is read once it has one.)
    await waitFor(() => document.getElementById('fjUsb').textContent !== '', null, 10000).catch(() => {});
    const before = await page.evaluate(() => document.getElementById('fjUsb').textContent);
    await page.evaluate(() => { document.getElementById('code').value = 'print("ready")\ns = input()\nprint("typed", repr(s))\n'; });
    await page.click('#run');
    await waitFor(() => /ready/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    await page.click('#fjScreen');
    await page.keyboard.down('Shift');
    await page.keyboard.press('KeyH', { delay: 40 });
    await page.keyboard.up('Shift');
    await page.keyboard.press('KeyI', { delay: 40 });
    await page.waitForTimeout(100);
    const typing = await page.evaluate(() => document.getElementById('fjUsb').textContent);
    await page.keyboard.press('Enter', { delay: 40 });
    await waitFor(() => /typed '/.test(document.getElementById('console').textContent), null, 10000).catch(() => {});
    const typed = await page.evaluate(() => (document.getElementById('console').textContent.match(/typed .*/) || ['-'])[0]);
    await page.evaluate(() => { document.getElementById('code').value = [
        'import array, time, usb.core, usb_host_audio',
        'm = usb.core.find(idVendor=0x239a, idProduct=0x8101)',
        'm.set_configuration()',
        'm.ctrl_transfer(0x01, 11, 1, 1, None)',
        'm.ctrl_transfer(0x22, 0x01, 0x0100, 0x81, (16000).to_bytes(3, "little"))',
        'samples = array.array("h", [0] * 32000)',
        'with usb_host_audio.USBIn(m, 0x81, sample_rate=16000, max_packet_size=96) as u:',
        '    print("recording")',
        '    time.sleep(1)',
        '    n = u.record(samples, len(samples))',
        'print("recorded", n, max(samples))'].join('\n'); });
    await page.click('#run');
    await waitFor(() => /recording/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    // (The line while it streams: looked at until it says so, or the recording has ended.  The program waits a second,
    // streaming, before it records: without JSPI, as in Electron 33, record() runs to its end within one frame.)
    await waitFor(() => /microphone: streaming/.test(document.getElementById('fjUsb').textContent)
        || /recorded \d+/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const streaming = await page.evaluate(() => document.getElementById('fjUsb').textContent);
    await shot('45e-fruit-jam-usb.png');
    await waitFor(() => /recorded \d+/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const recorded = await page.evaluate(() => (document.getElementById('console').textContent.match(/recorded .*/) || ['-'])[0]);
    check(/keyboard \(click the monitor to type\) · microphone: idle/.test(before) && /keyboard: typing/.test(typing) && typed === "typed 'Hi'"
        && /microphone: streaming 16 kHz/.test(streaming) && /recorded 32000 16384/.test(recorded),
        `the Fruit Jam's USB host: "${before}"; the monitor clicked and keys typed: "${typing}", ${typed}; recording: "${streaming}", ${recorded}`);
}

// 45g. The Fruit Jam's USB mouse (the default: a keyboard and a mouse): the mouse_paint demo; a click on the monitor
// captures the pointer (or, a browser that won't capture it, such as WebKit here, makes the mouse the pointer's over
// the focused monitor; the USB host line says which), the left button held while the pointer moves right paints a
// line on the monitor; the pointer freed (and the monitor's focus gone), the line says so again.  In Firefox the moves
// are the page's own events, with their movement: under Playwright, Firefox measures a captured pointer's moves from
// the window's centre and keeps its position fixed, so moves Playwright makes don't reach a page as a mouse's do.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam&demo=mouse_paint&autorun`);
    await waitFor(() => window.sim && /mouse_paint:/.test(document.getElementById('console').textContent), null, 60000).catch(() => {});
    const plugs = await page.evaluate(() => [...document.querySelectorAll('#fjView .fj-plug text')].map((t) => t.textContent).join(', '));
    const box = await page.locator('#fjScreen').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.click(cx, cy);
    await waitFor(() => /mouse: the pointer/.test(document.getElementById('fjUsb').textContent), null, 3000).catch(() => {});
    const lock = await page.evaluate(() => ({ locked: document.pointerLockElement?.id || null, line: document.getElementById('fjUsb').textContent }));
    if (ENGINE === 'firefox') {
        const send = (type, o = {}) => page.evaluate(([t, x]) => document.getElementById('fjScreen').dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 1, isPrimary: true, ...x })), [type, o]);
        await send('pointerdown', { button: 0, buttons: 1 });
        for (let i = 1; i <= 10; i++) { await send('pointermove', { movementX: 12, movementY: 0, buttons: 1 }); await page.waitForTimeout(40); }
        await send('pointerup', { button: 0, buttons: 0 });
    } else {
        await page.mouse.down();
        for (let i = 1; i <= 10; i++) { await page.mouse.move(cx + i * 12, cy); await page.waitForTimeout(40); }
        await page.mouse.up();
    }
    await page.waitForTimeout(800);
    // The monitor's picture: the line's colour (the demo's red) below the colour strip at its top, in the longest row
    // of it (where the pointer went depends on how the browser reports a captured pointer's moves).
    const seen = await page.evaluate(() => {
        const c = document.getElementById('fjScreen'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let red = 0;
        for (let y = Math.round(c.height / 16); y < c.height; y++) {
            let row = 0;
            for (let x = 0; x < c.width; x++) { const o = (y * c.width + x) * 4; if (d[o] > 200 && d[o + 1] < 90 && d[o + 2] < 90) row++; }
            red = Math.max(red, row);
        }
        return { red, reports: window.sim.devices.mouse?.reports };
    });
    await shot('45g-fruit-jam-mouse.png');
    await page.evaluate(() => { document.exitPointerLock?.(); document.getElementById('fjScreen').blur(); });
    await page.waitForTimeout(200);
    const freed = await page.evaluate(() => ({ locked: document.pointerLockElement?.id || null, line: document.getElementById('fjUsb').textContent }));
    await page.click('#stop').catch(() => {});
    check(plugs === 'keyboard, mouse' && /mouse: the pointer/.test(lock.line) && seen.red > 20 && /mouse \(click the monitor\)/.test(freed.line) && !freed.locked,
        `the Fruit Jam's USB mouse: in the ports "${plugs}"; the monitor clicked: ${lock.locked ? 'the pointer captured' : 'not captured'} ("${lock.line}"); held and moved right: ${seen.red} red pixels in a row of the painted line on the monitor; freed: "${freed.line}"`);
}

// 45h. The Fruit Jam's IR remote card: Adafruit's Mini Remote's buttons; Play/Pause held reaches a program reading the
// IR receiver (pulseio.PulseIn on board.IR) as an NEC frame.
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000).catch(() => {});
    await page.evaluate(() => { document.getElementById('code').value = [
        'import board, pulseio, time',
        'p = pulseio.PulseIn(board.IR, maxlen=200, idle_state=True)',
        'print("listening")',
        't = time.monotonic()',
        'while len(p) < 67 and time.monotonic() - t < 10:',
        '    time.sleep(0.05)',
        'print("ir pulses", len(p), p[0] if len(p) else 0)'].join('\n'); });
    await page.click('#run');
    await waitFor(() => /listening/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    const buttons = await page.locator('#fjRemote .remote-button').count();
    const play = page.locator('#fjRemote .remote-button[data-ir="Play/Pause"]');
    await play.scrollIntoViewIfNeeded();
    const b = await play.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(150);
    await page.mouse.up();
    await waitFor(() => /ir pulses/.test(document.getElementById('console').textContent), null, 15000).catch(() => {});
    const got = await page.evaluate(() => (document.getElementById('console').textContent.match(/ir pulses.*/) || ['-'])[0]);
    check(buttons === 21 && /ir pulses (6[7-9]|[7-9]\d|1\d\d) 9000/.test(got), `the Fruit Jam's IR remote: ${buttons} buttons; Play/Pause held: "${got}"`);
}

// 45f. The Fruit Jam's wiring view: no part's title runs into the chip (the long ones broken into lines), the DVI
// pins driven by the HSTX (not PIO), and an I2C transfer shown on the SDA line ("activity", the bus's transfers
// carried from the worker).
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_fruit_jam`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000).catch(() => {});
    await page.locator('#wiring').scrollIntoViewIfNeeded();
    await page.evaluate(() => { document.getElementById('code').value = [
        'import board, time',
        'i2c = board.I2C()',
        'print("scanning")',
        'while True:',
        '    while not i2c.try_lock():',
        '        pass',
        '    i2c.scan()',
        '    i2c.unlock()',
        '    time.sleep(0.01)'].join('\n'); });
    await page.click('#run');
    await waitFor(() => /scanning/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    let sda = '';
    for (let i = 0; i < 20 && sda !== 'activity'; i++) {
        await page.waitForTimeout(100);
        sda = await page.evaluate(() => {
            const row = [...document.querySelectorAll('#wiring .wr-signal')].find((t) => t.textContent === 'SDA');
            const y = Number(row.getAttribute('y')) - 7;
            return [...document.querySelectorAll('#wiring .wr-state')].find((t) => Math.abs(Number(t.getAttribute('y')) - y) < 1 && t.textContent)?.textContent || '';
        });
    }
    const layout = await page.evaluate(() => {
        const chip = document.querySelector('#wiring .wr-chip').getBBox();
        const parts = [...document.querySelectorAll('#wiring .wr-part')];
        const over = parts.filter((t) => { const b = t.getBBox(); return b.x < chip.x + chip.width && b.x + b.width > chip.x; }).map((t) => t.textContent);
        const states = [...document.querySelectorAll('#wiring .wr-state')].map((t) => t.textContent);
        return { parts: parts.length, over, hstx: states.filter((t) => t === 'HSTX').length, pio: states.filter((t) => t === 'PIO').length,
            legend: document.querySelector('#wiring .wr-legend').textContent };
    });
    await shot('45f-fruit-jam-wiring.png');
    await page.click('#stop').catch(() => {});
    check(layout.over.length === 0 && layout.parts > 10 && layout.hstx === 4 && layout.pio === 2 && /driven by the HSTX/.test(layout.legend) && sda === 'activity',
        `the Fruit Jam's wiring: ${layout.parts} title lines, ${layout.over.length ? `over the chip: ${layout.over.join(' | ')}` : 'none over the chip'}; ${layout.hstx} HSTX pins, ${layout.pio} PIO (the USB host's); SDA while a program scans I2C: "${sda}"`);
}

// 41. The logic analyzer's directives and filter: a program's comments set CH1 to SDA (without
// starting), a filter (reads from 0x19) and a span, start before an I2C read, mark after it, write
// to 0x42 (no device) and stop; a misplaced directive warns in the console.  > goes to the match
// ("1 of 1"); the list shows it, and with no filter 0x42's NACK too.  The mark is looked for in the
// whole recording (its summary), not in the window shown: it's stamped when its line runs, on the
// simulator's clock, and a frame ending between the read and the mark puts it past the 2 ms the
// program shows (once in 15 runs in Electron 33).
{
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const code = ['# logic: ch1 = SDA', '# logic: filter = 0x19 read', '# logic: trigger = filter', '# logic: span = 2 ms', 'import board, time', 'i2c = board.I2C()',
        'while not i2c.try_lock():', '    pass', 'b = bytearray(1)', 'time.sleep(0.2)', '# logic: start',
        'i2c.writeto_then_readfrom(0x19, bytes([0x0F]), b)  # logic: mark who am i', 'try:', '    i2c.writeto(0x42, b"\\x00")', 'except OSError:', '    pass',
        'i2c.unlock()', '# logic: stop', 'while True:  # logic: mark nope', '    break', 'print("done", hex(b[0]))', ''].join('\n');
    await page.evaluate((c) => { document.getElementById('code').value = c; }, code);
    await page.click('#run');
    await waitFor(() => /done 0x33/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
    let st = null, markLine = null;
    for (let i = 0; i < 40; i++) {
        st = await page.evaluate(() => sim.analyzer.state());
        markLine = (await page.evaluate(async () => (await sim.board.analyzer('summary')) || [])).find((l) => /— mark: /.test(l)) || null;
        if (!st.running && markLine) break;
        await page.waitForTimeout(150);
    }
    const con = await page.evaluate(() => document.getElementById('console').textContent);
    // The program's # logic: trigger = filter fired at the filter's (only) match.
    const trigAt = await page.evaluate(async () => { const s = sim.analyzer.state(); const m = await sim.board.analyzer('matching', s.filter); return { ok: s.triggered !== null && m.length === 1 && Math.abs(s.triggered - m[0].t0) < 1e-6, at: s.triggered, kind: s.trigger?.kind }; });
    await page.click('.la-next');
    await page.waitForTimeout(400);
    const afterJump = await page.evaluate(() => sim.analyzer.state());
    await page.check('.la-showlist');
    await page.waitForTimeout(500);
    const listed = await page.evaluate(() => [...document.querySelectorAll('.la-list tbody tr')].map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
    await page.locator('.card:has(.la-canvas)').scrollIntoViewIfNeeded();
    if (shots) await page.locator('.card:has(.la-canvas)').screenshot({ path: path.join(shots, '41-logic-analyzer-filter.png') });   // (as shot() does: only when a folder is given)
    await page.selectOption('.la-dev', '');
    await page.waitForTimeout(500);
    const all = await page.evaluate(() => [...document.querySelectorAll('.la-list tbody tr')].map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
    check(st && !st.running && st.probes[0] === 33 && st.filter?.address === 0x19 && st.filter?.rw === 'r' && /— mark: who am i \(code\.py:12\)/.test(markLine || '')
        && /\[logic\] code\.py:19: a directive after a block's ':'/.test(con) && /1 of 1 match/.test(afterJump.count) && trigAt.ok
        && listed.length === 1 && /0x19/.test(listed[0]) && /0x0F/.test(listed[0]) && all.some((r) => /0x42/.test(r) && /NACK/.test(r)),
        `directives and the filter: CH1 ${st?.probes?.[0]}, filter 0x${st?.filter?.address?.toString(16)} ${st?.filter?.rw}, a trigger on its match fired there (${trigAt.ok}, ${trigAt.kind}), mark "${markLine?.trim()}", stopped by the program; the warning in the console; > gives "${afterJump.count}"; the list ${listed.length} row (${listed[0]?.slice(0, 40)}), unfiltered ${all.length} (0x42's NACK)`);
}

// 30. Every board's wiring view (with its legend), the Drive card's rows
// inside the card, the Titano's demo filling its 480x320 screen, and the
// Feather's board view (the radio named for the fitted one, BOOT on it).
{
    const wiringBoards = [];
    for (const id of ['adafruit_magtag_2.9_grayscale', 'circuitplayground_express', 'circuitplayground_bluefruit', 'adafruit_pyportal',
        'adafruit_pyportal_titano', 'pimoroni_galactic_unicorn', 'pimoroni_cosmic_unicorn', 'pimoroni_stellar_unicorn',
        'adafruit_feather_rp2040_rfm', 'adafruit_feather_rp2040_rfm69', 'adafruit_fruit_jam']) {
        await page.goto(`${base}/board.html?safemodewait=0&board=${id}`);
        await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
        const w = await page.evaluate(() => ({ wires: document.querySelectorAll('#wiring svg.mt-wiring .wr-line').length,
            legend: document.querySelectorAll('#wiring .wr-legend span').length }));
        if (w.wires >= 10 && w.legend >= 2) wiringBoards.push(id);
    }
    await page.goto(`${base}/board.html?safemodewait=0&board=generic`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const genericNone = await page.evaluate(() => !document.getElementById('wiring'));
    // The Drive card: narrow it, and every row's buttons stay inside it.
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_feather_rp2040_rfm&demo=ping`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    await page.click('#run');
    await page.waitForTimeout(1500);
    await page.click('#driveRefresh');
    await page.waitForTimeout(300);
    const drive = await page.evaluate(() => {
        const card = document.getElementById('driveList').closest('.card');
        card.style.width = '260px';
        const c = card.getBoundingClientRect();
        const rows = [...document.querySelectorAll('#driveList .drive-row')];
        return { rows: rows.length, inside: rows.every((r) => [...r.querySelectorAll('button')].every((b) => b.getBoundingClientRect().right <= c.right + 0.5)) };
    });
    const feather = await page.evaluate(() => ({ can: [...document.querySelectorAll('#featherView text')].some((t) => t.textContent === 'RFM95W'),
        boot: document.getElementById('boot')?.closest('svg') !== null }));
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_feather_rp2040_rfm69`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const rfm69 = await page.evaluate(() => [...document.querySelectorAll('#featherView text')].some((t) => t.textContent === 'RFM69HCW'));
    // The Titano: its demo's background reaches the far corner of the 480x320 screen.
    await page.goto(`${base}/board.html?safemodewait=0&board=adafruit_pyportal_titano&demo=hello&autorun`);
    await waitFor(() => window.sim && /Running/.test(document.getElementById('status').textContent), null, 60000);
    await page.waitForTimeout(4000);
    const corner = await page.evaluate(() => window.sim.devices.display.rgb(470, 310));
    check(wiringBoards.length === 11 && genericNone && drive.rows >= 2 && drive.inside && feather.can && feather.boot && rfm69
        && [16, 32, 64].every((v, i) => Math.abs(corner[i] - v) <= 4),      // 0x102040 through the display's RGB565
        `every board's wiring view with a legend (${wiringBoards.length}/11; none on the generic board); the Drive card's ${drive.rows} rows inside a 260 px card; the Feather's board view (RFM95W, BOOT on it; RFM69HCW on the other); the Titano's demo reaches (470, 310): ${corner}`);
}

// 29. MCP attached to the page (attach_page): an MCP client drives the
// MagTag on this page through the server's bridge: the page shows it's
// controlled; write_file and run_file run a program (the editor shows it),
// console and button work, display returns the glass as a PNG, send_line
// answers input(), and a tool the page doesn't answer says so.
{
    const here = path.join(root, 'sim_tests/browser');   // run from ports/wasm
    const require2 = createRequire(path.join(here, '../../mcp/package.json'));
    // (The MCP TypeScript SDK v2's client, on the 2026-07-28 protocol: the page's tools on the newer era; the MCP
    // test covers both eras.)
    const { Client } = await import(require2.resolve('@modelcontextprotocol/client'));
    const { StdioClientTransport } = await import(require2.resolve('@modelcontextprotocol/client/stdio'));
    const client = new Client({ name: 'browser-test', version: '0.1.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, '../../mcp/server.mjs')] }));
    const call = async (name, args = {}) => {
        const r = await client.callTool({ name, arguments: args });
        const t = r.content?.find((c) => c.type === 'text')?.text ?? '';
        let json = null; try { json = JSON.parse(t); } catch { /* text */ }
        return { r, text: t, json, error: r.isError ? t : null, image: r.content?.find((c) => c.type === 'image') };
    };
    const a = await call('attach_page', { name: 'tab', board: 'adafruit_magtag_2.9_grayscale', base_url: `${base}/board.html` });
    await page.goto(a.json.url);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const shown = await page.waitForSelector('text=Controlled from MCP', { timeout: 10000 }).then(() => true, () => false);
    for (let i = 0; i < 50 && !(await call('state', { target: 'tab' })).json?.connected; i++) await page.waitForTimeout(100);
    const code = 'import board, keypad, displayio, terminalio\nfrom adafruit_display_text import label\nkeys = keypad.Keys((board.BUTTON_A,), value_when_pressed=False, pull=True)\nprint("waiting for A")\nwhile not (e := keys.events.get()) or not e.pressed:\n    pass\nname = input("Name? ")\nprint("hello", name)\n';
    const w = await call('write_file', { target: 'tab', path: 'code.py', content: code });
    const editor = await page.evaluate(() => document.getElementById('code').value);
    await call('run_file', { target: 'tab', path: '/code.py' });
    const waiting = await call('wait', { target: 'tab', until: 'console', pattern: 'waiting for A', timeout_ms: 20000 });
    await call('button', { target: 'tab', name: 'A', action: 'tap', ms: 200 });
    await call('wait', { target: 'tab', until: 'console', pattern: 'Name\\? ', timeout_ms: 10000 });
    const reply = await call('send_line', { target: 'tab', line: 'Ada', wait_ms: 800 });
    const done = { json: { met: /hello Ada/.test(reply.text) } };     // send_line returns what was printed after the line
    const shot = await call('display', { target: 'tab' });
    const files = await call('list_files', { target: 'tab', path: '/' });
    const notHere = await call('pose', { target: 'tab', orientation: 'upright' });
    const pageConsole = await page.evaluate(() => document.getElementById('console').textContent);
    check(shown && !w.error && editor === code && waiting.json?.met && done.json?.met && /hello Ada/.test(pageConsole)
        && shot.image && JSON.parse(shot.text).width === 296 && /code\.py/.test(files.text) && /isn't available for a board on a page/.test(notHere.error || ''),
        `MCP attached to the page: it shows "Controlled from MCP"; write_file put code.py in the editor, run_file ran it, button A and send_line got it to "hello Ada" on the page's console; display gave the ${JSON.parse(shot.text || '{}').width}x${JSON.parse(shot.text || '{}').height} glass; list_files saw code.py; pose said it isn't available`);
    // The page is detached (its card's Disconnect) before the test's MCP server goes.  Left attached
    // it goes on posting its console to the server's address every 200 ms, and the browser logs
    // each refused request as an error: "no page errors" then failed now and then, on /page/push
    // (once the server had gone and before the next section's page had loaded).
    const detachSent = page.waitForResponse((res) => /\/page\/push/.test(res.url()) && /"detached"/.test(res.request().postData() || ''), { timeout: 5000 }).then(() => true, () => false);
    await page.click('#mcpDisconnect');
    const detached = await detachSent && !(await call('state', { target: 'tab' })).json?.connected
        && await page.evaluate(() => !/Controlled from MCP/.test(document.body.textContent));
    check(detached, `MCP attached to the page: Disconnect on its card detached it (the server was told, and sees no page)`);
    await client.close();
}

// 42. The page's own host code (js/board.mjs, js/display.mjs, js/wasi.js, js/env.mjs): review
// findings R36, R37, R38, R39, R40, R41, R11.
{
    const runProgram = async (code, until, ms = 20000) => {
        await page.evaluate((c) => { document.getElementById('code').value = c; }, code);
        await page.click('#run');
        await waitFor(until, null, ms).catch(() => {});
        return page.evaluate(() => document.getElementById('console').textContent);
    };
    const ready = () => waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const done = () => waitFor(() => /Code done/.test(document.getElementById('console').textContent), null, 10000).catch(() => {});
    const both = (seen, f) => `${f(seen.worker)} in the worker mode, ${f(seen['worker=0'])} on the page's own thread`;
    const seen = {};
    for (const mode of ['worker', 'worker=0']) {
        await page.goto(`${base}/board.html?safemodewait=0&board=generic&${mode}`);
        await ready();
        const s = seen[mode] = {};
        // The generic board's canvas has the framebuffer's size (review finding R36: it was a new
        // canvas's 300x150, so only the top-left corner of the 480x360 display showed, stretched).
        await runProgram('import board, displayio, time\ng = displayio.Group()\np = displayio.Palette(1)\np[0] = 0x00FF00\ng.append(displayio.TileGrid(displayio.Bitmap(480, 360, 1), pixel_shader=p))\nboard.DISPLAY.root_group = g\nboard.DISPLAY.refresh()\nprint("green")\ntime.sleep(1.5)\n',
            () => /green/.test(document.getElementById('console').textContent));
        await page.waitForTimeout(700);
        s.canvas = await page.evaluate(async () => {
            const b = await createImageBitmap(document.querySelector('canvas'));
            const probe = Object.assign(document.createElement('canvas'), { width: b.width, height: b.height });
            const ctx = probe.getContext('2d');
            ctx.drawImage(b, 0, 0);
            return { size: `${b.width}x${b.height}`, last: b.width >= 480 && b.height >= 360 ? [...ctx.getImageData(479, 359, 1, 1).data.slice(0, 3)].join(',') : 'outside the canvas' };
        });
        // And what's on the screen there (WebKit reads back black a canvas the worker draws on: its screenshot is
        // what a visitor sees): the shown canvas's bottom-right, just inside its edge.
        const shown = decodePng(await page.locator('canvas').first().screenshot());
        s.canvas.shown = shown.rgb(shown.width - 3, shown.height - 3).join(',');
        await done();
        // microcontroller.delay_us() waits (review finding R37: the browser's poll_oneoff, which
        // wasi-libc's nanosleep calls, did nothing, so it returned at once).
        s.delay = Number((await runProgram('import microcontroller, time\nt = time.monotonic_ns()\nmicrocontroller.delay_us(200000)\nprint("delay_us took", (time.monotonic_ns() - t) // 1000000, "ms")\n',
            () => /delay_us took \d+ ms/.test(document.getElementById('console').textContent))).match(/delay_us took (\d+) ms/)?.[1] ?? -1);
        await done();
        // A typed line reaches the board as UTF-8 (review finding R38: each UTF-16 unit was cut to
        // a byte, so an accented letter broke the line and input() never returned).
        await runProgram('x = input()\nprint("GOT", repr(x))\n', () => window.sim.board.state === 'executing' || /GOT/.test(document.getElementById('console').textContent));
        await page.waitForTimeout(400);
        await page.fill('#serialIn', 'caf\u00e9 \u20ac5');
        await page.press('#serialIn', 'Enter');
        await waitFor(() => /GOT/.test(document.getElementById('console').textContent), null, 4000).catch(() => {});
        s.typed = (await page.evaluate(() => document.getElementById('console').textContent)).match(/GOT (.*)/)?.[1] ?? 'input() did not return';
        await page.evaluate(() => window.sim.board.ctrlC?.());
        await page.waitForTimeout(300);
        // After a reload, when the drive comes back from the browser's storage, Reset runs the
        // drive's code.py and "Code done running." follows (review finding R39: the page looked
        // for code.py in its own copy of the files, which is empty then, and said nothing).
        await page.goto(`${base}/board.html?safemodewait=0&board=generic&${mode}&demo=__drive__`);     // the drive's own code.py, kept by the page
        await ready();
        await page.evaluate(() => window.sim.board.writeFile('/code.py', 'print("hello from the drive")\n'));   // as the Drive card writes it
        await page.waitForTimeout(3000);                 // the drive is saved to the browser's storage
        await page.reload();
        await ready();
        await page.click('#reset');
        await waitFor(() => /hello from the drive/.test(document.getElementById('console').textContent), null, 8000).catch(() => {});
        await waitFor(() => /Code done running/.test(document.getElementById('console').textContent), null, 3000).catch(() => {});
        const afterReset = await page.evaluate(() => document.getElementById('console').textContent);
        s.reset = !/hello from the drive/.test(afterReset) ? 'code.py did not run' : /hello from the drive[\s\S]*Code done running/.test(afterReset) ? 'code.py ran, then "Code done running."' : 'code.py ran, no "Code done running."';
        // Start fresh: the stored drive goes (the page reloads), so what follows starts as on a first visit.
        const accept = (d) => d.accept();
        page.on('dialog', accept);
        await Promise.all([page.waitForNavigation({ timeout: 30000 }), page.click('#startFresh')]).catch(() => {});
        page.off('dialog', accept);
        // (The new page ready before the next goto: its load event comes before its modules have all loaded, and
        // leaving it then, WebKit reported each import cut short as a page error, "Importing a module script failed".)
        await ready().catch(() => {});
    }
    const green = (rgb) => { const [r, g, b] = rgb.split(',').map(Number); return r < 40 && g > 220 && b < 40; };   // (a screenshot's colour, near 0,252,0)
    check(['worker', 'worker=0'].every((m) => seen[m].canvas.size === '480x360' && (seen[m].canvas.last === '0,252,0' || green(seen[m].canvas.shown))),
        `the generic board's canvas: ${both(seen, (s) => `${s.canvas.size}, the display's last pixel ${s.canvas.last} (on the screen ${s.canvas.shown})`)}`);
    check(['worker', 'worker=0'].every((m) => seen[m].delay >= 190 && seen[m].delay < 600), `microcontroller.delay_us(200000) takes ${both(seen, (s) => `${s.delay} ms`)}`);
    check(['worker', 'worker=0'].every((m) => seen[m].typed === "'caf\u00e9 \u20ac5'"), `a typed "caf\u00e9 \u20ac5" reaches input() as ${both(seen, (s) => s.typed)}`);
    check(['worker', 'worker=0'].every((m) => seen[m].reset === 'code.py ran, then "Code done running."'), `Reset on a drive from the browser's storage: ${both(seen, (s) => s.reset)}`);

    // A frame that throws (a device model's bug, a trap in the build) stops the board for good: the
    // console says so, and Reset reloads the page (review finding R40: it stopped silently, the
    // buttons doing nothing).  On the page's own thread, where a test can add a device.
    await page.goto(`${base}/board.html?safemodewait=0&board=generic&worker=0`);
    await ready();
    await page.evaluate(() => { window.sim.board._bus.addPinDevice({ onPinChanged(pin) { if (pin === 13) throw new Error('a device model threw'); } }); });
    const stopped = await runProgram('import board, digitalio\nled = digitalio.DigitalInOut(board.LED)\nled.switch_to_output(True)\nprint("not reached")\n',
        () => /stopped|not reached/.test(document.getElementById('console').textContent), 6000);
    const said = /\[sim\] The board stopped/.test(stopped) && /a device model threw/.test(stopped);
    await page.evaluate(() => { window.__marker = 1; });
    await page.click('#reset').catch(() => {});
    await waitFor(() => !window.__marker && window.sim && /Ready/.test(document.getElementById('status').textContent), null, 30000).catch(() => {});
    const reloaded = await page.evaluate(() => !window.__marker);
    const again = reloaded ? await runProgram('print("runs again", 6 * 7)\n', () => /runs again 42/.test(document.getElementById('console').textContent), 10000) : '';
    check(said && reloaded && /runs again 42/.test(again), `a frame that throws: the console says the board stopped and why (${said}), Reset reloads the page (${reloaded}), and a program runs again (${/runs again 42/.test(again)})`);
    errors.splice(0, errors.length, ...errors.filter((e) => !/a device model threw/.test(e)));   // the error this check made

    // An error that nothing handles (printing a traceback raises: the exception's argument's
    // __repr__ does) stops the board for good, as a board restarts into safe mode: the build
    // prints it, the page says the board stopped, and Reset reloads the page (review finding R35:
    // the build took it for a pause and ran the finished program again).  In both modes.
    const nothingHandles = {};
    for (const mode of ['worker', 'worker=0']) {
        await page.goto(`${base}/board.html?safemodewait=0&board=generic&${mode}`);
        await ready();
        const text = await runProgram('class Bad:\n    def __repr__(self):\n        raise ValueError("bad repr")\nprint("before")\nraise Exception(Bad())\n',
            () => /board stopped|exceptions must derive|Code done/.test(document.getElementById('console').textContent), 10000);
        const st = await page.evaluate(() => window.sim.board.state);
        await page.evaluate(() => { window.__marker = 1; });
        await page.click('#reset').catch(() => {});
        await waitFor(() => !window.__marker && window.sim && /Ready/.test(document.getElementById('status').textContent), null, 30000).catch(() => {});
        nothingHandles[mode] = { said: /An error that nothing handles/.test(text) && /ValueError: bad repr/.test(text) && /\[sim\] The board stopped: an error that nothing handles/.test(text)
            && !/exceptions must derive|Code done/.test(text), state: st, reloaded: await page.evaluate(() => !window.__marker) };
    }
    check(['worker', 'worker=0'].every((m) => nothingHandles[m].said && nothingHandles[m].state === 'stopped' && nothingHandles[m].reloaded),
        `an error that nothing handles: printed, the board stopped, Reset reloads the page: ${both(nothingHandles, (s) => JSON.stringify(s))}`);

    // A build file that isn't there says so (review finding R41: the 404's body went on to
    // WebAssembly.compile, which complained of the bytes).
    await page.goto(`${base}/board.html?safemodewait=0&board=generic&wasm=build-browser-sdk34/no-such-file.wasm`);
    await waitFor(() => /Failed to start/.test(document.getElementById('status').textContent), null, 15000).catch(() => {});
    const missing = await page.evaluate(() => document.getElementById('status').textContent);
    check(/no-such-file\.wasm couldn't be loaded \(404: not found\)/.test(missing), `a build file that isn't there: ${JSON.stringify(missing.slice(0, 160))}`);
    errors.splice(0, errors.length, ...errors.filter((e) => !/couldn't be loaded/.test(e)));   // the errors this check made
    probes404 += 2;

    // board.exec() of a string of code says the build can't run one (review finding R11: the build
    // answered -2 and exec() did nothing, silently).  On the page's own thread, where the board is
    // the page's own object.
    await page.goto(`${base}/board.html?safemodewait=0&board=generic&worker=0`);
    await ready();
    const execSaid = await page.evaluate(() => { try { window.sim.board.exec('print("from a string")'); return 'nothing'; } catch (e) { return String(e.message || e); } });
    check(/can't run a string of code/.test(execSaid), `board.exec() of a string of code: ${execSaid}`);
}

// 43. No build has the JavaScript FFI (review finding R4: removed; and finding R20: every build
// the page loaded was handed its imports, the page's globals).  The generic browser build imports
// nothing from "jsffi" and exports no proxy_c_* function, and the page's own import object has no
// "jsffi" module to give.
{
    const wasm = new WebAssembly.Module(readFileSync(path.join(root, 'build-browser-sdk34/circuitpython.wasm')));
    const ffiImports = WebAssembly.Module.imports(wasm).filter((x) => x.module === 'jsffi').length;
    const ffiExports = WebAssembly.Module.exports(wasm).filter((x) => /^proxy_c_/.test(x.name)).length;
    await page.goto(`${base}/board.html?safemodewait=0&board=generic&worker=0`);
    await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
    const given = await page.evaluate(() => Object.keys(window.sim.board._wasi.getImports()).concat(typeof window.sim.board._jsffi === 'undefined' ? [] : ['_jsffi']).join(' '));
    const fileThere = await page.evaluate(async () => (await fetch('js/ffi.js', { method: 'HEAD' })).ok);
    probes404++;
    check(ffiImports === 0 && ffiExports === 0 && !fileThere, `no JavaScript FFI: the generic browser build imports ${ffiImports} functions from "jsffi" and exports ${ffiExports} proxy_c_* functions; js/ffi.js is ${fileThere ? 'still served' : 'gone'} (the page's WASI imports: ${given})`);
}

// 44. Keys pressed on the page aren't typed into the board (review finding R12).  On the page's
// own thread (?worker=0) js/board.mjs's document keydown handler took every key pressed outside
// a text field and queued it for the board: Tab and Enter on a button did nothing, the bytes
// turned up in a later input(), and Ctrl+C was taken from the browser (no copying the console's
// text).  A worker has no document, so the worker mode never did.  Both modes now take input
// from the serial input line only.
{
    const seen = {};
    for (const mode of ['worker', 'worker=0']) {
        await page.goto(`${base}/board.html?safemodewait=0&board=generic&${mode}`);
        await waitFor(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, 60000);
        await page.focus('#stop');
        for (const key of ['x', 'y', 'Tab']) await page.keyboard.press(key);
        const s = seen[mode] = {};
        s.focusMoved = await page.evaluate(() => document.activeElement?.id !== 'stop');
        s.ctrlCTaken = await page.evaluate(() => {
            const e = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true });
            document.body.dispatchEvent(e);
            return e.defaultPrevented;
        });
        await page.evaluate(() => { document.getElementById('code').value = 'print("got", repr(input("? ")))\n'; });
        await page.click('#run');
        await waitFor(() => /\? $/.test(document.getElementById('console').textContent), null, 20000).catch(() => {});
        await page.fill('#serialIn', 'ok');
        await page.press('#serialIn', 'Enter');
        await waitFor(() => /got /.test(document.getElementById('console').textContent), null, 10000).catch(() => {});
        s.got = (await page.evaluate(() => document.getElementById('console').textContent)).match(/got (.*)/)?.[1] ?? 'nothing';
    }
    const ok = (s) => s.got === "'ok'" && s.focusMoved && !s.ctrlCTaken;
    const says = (s) => `input() got ${s.got}, Tab ${s.focusMoved ? 'moved the focus' : 'did nothing'}, Ctrl+C was ${s.ctrlCTaken ? 'taken from the browser' : 'left to the browser'}`;
    check(ok(seen.worker) && ok(seen['worker=0']),
        `keys pressed on the page (x, y and Tab on a button) aren't typed into the board, and "ok" is then sent on the serial input line: in the worker mode ${says(seen.worker)}; on the page's own thread ${says(seen['worker=0'])}`);
}

{
    const setAside = errors.filter(leftWorker);
    check(realErrors().length === 0, `no page errors${realErrors().length ? ': ' + realErrors().join(' | ') : ''}${setAside.length
        ? ` (set aside: ${setAside.length} reported as its page was left, a worker stopped mid-frame or a fetch of the page's own stopped: ${setAside.join(' | ')})` : ''}`);
}
await app.close();
server.close();
console.log(`(${Math.round((Date.now() - T0) / 1000)} s)`);
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
