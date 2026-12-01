// sim_tests/browser/custom_builder.mjs — the page's custom board builder (js/ui/custom-builder.mjs),
// as a person uses it: opened from the picker, parts added and their pins chosen, a clash said, the
// file exported, saved and opened (the page becomes the custom board, the picker lists it), a file imported.
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/custom_builder.mjs   (it serves the page itself)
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
await page.setViewportSize({ width: 1300, height: 1000 });
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; workerLines.report(); } };
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const checkText = () => page.evaluate(() => document.querySelector('#cbCheck').textContent.replace(/\s+/g, ' ').trim());

await page.goto(`${base}/board.html?safemodewait=0&board=raspberry_pi_pico2_w&worker=0`); await ready();
await page.evaluate(() => localStorage.removeItem('cpwasm-custom-boards'));
await page.click('#boardFilter');
await page.click('#buildCustom');
check(await page.evaluate(() => document.getElementById('customBuilder').open), 'the picker\'s "Build a custom board…" opens the builder');

await page.fill('#cbName', 'Builder test');
await page.selectOption('#cbBase', 'raspberry_pi_pico2_w');
await page.selectOption('#cbType', 'button'); await page.click('#cbAdd');
await page.selectOption('select[data-i="0"][data-pin="pin"]', 'GP10');
await page.selectOption('#cbType', 'led'); await page.click('#cbAdd');
await page.selectOption('select[data-i="1"][data-pin="pin"]', 'GP10');
const clash = await checkText(), disabled = await page.evaluate(() => document.getElementById('cbOpen').disabled);
check(/pin 10 is already button-1\.pin's/.test(clash) && disabled, `a pin used twice is said, and Save is off: "${clash.slice(0, 90)}"`);
await page.selectOption('select[data-i="1"][data-pin="pin"]', 'GP11');
check(/Ready: 2 parts on raspberry_pi_pico2_w/.test(await checkText()), `fixed: "${await checkText()}"`);

// Export: what the link it clicks would download.
const exported = await page.evaluate(async () => {
    let got = null; const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { got = { href: this.href, name: this.download }; };
    document.getElementById('cbExport').click();
    HTMLAnchorElement.prototype.click = orig;
    return { name: got.name, json: JSON.parse(await (await fetch(got.href)).text()) };
});
check(exported.name === 'Builder_test.json' && exported.json.format === 'cpwasm-custom-board/1' && exported.json.base === 'raspberry_pi_pico2_w'
    && JSON.stringify(exported.json.parts) === JSON.stringify([{ type: 'button', pins: { pin: 'GP10' } }, { type: 'led', pins: { pin: 'GP11' } }]),
    `Export: ${exported.name}: ${JSON.stringify(exported.json.parts)}`);

// Save and open: the page becomes the custom board; the picker lists it.
await Promise.all([page.waitForNavigation({ timeout: 30000 }), page.click('#cbOpen')]);
await ready();
const parts = await page.evaluate(() => Object.keys(window.sim.devices.custom || {}).join(','));
check(/^CUSTOM - Builder test/.test(await page.title()) && parts === 'button-1,led-2' && /custom=/.test(page.url()), `Save and open: "${await page.title()}", parts ${parts}`);
await page.click('#boardFilter');
const listed = await page.evaluate(() => [...document.querySelectorAll('#boardList .board-item b')].map((b) => b.textContent).filter((t) => /CUSTOM|custom board/.test(t)));
check(listed.includes('CUSTOM - Builder test') && listed.includes('✎ Edit this custom board…'), `the picker: ${listed.join(' · ')}`);

// Import a file: its parts in the form.
await page.click('#buildCustom');
await page.setInputFiles('#cbImport', path.join(root, 'sim_tests', 'custom', 'pico-parts.json'));
await page.waitForTimeout(300);
const imported = await page.evaluate(() => ({ name: document.getElementById('cbName').value, parts: document.querySelectorAll('#cbParts fieldset').length }));
check(imported.name === 'Pico parts test' && imported.parts === 5 && /Ready: 5 parts/.test(await checkText()), `Import: "${imported.name}", ${imported.parts} parts, ${await checkText()}`);

// The Parts card on a custom board's page (both modes): the pot's slider, the button held with the
// pointer, the LED and the strip's indicators, as a program reads and drives them.
const { encodeCustomBoard } = await import('../../js/custom/board.mjs');
const { readFileSync: readText } = await import('node:fs');
const link = await encodeCustomBoard(JSON.parse(readText(path.join(root, 'sim_tests', 'custom', 'pico-parts.json'), 'utf8')));
for (const mode of ['', '&worker=0']) {
    await page.goto(`${base}/board.html?safemodewait=0&custom=${link}${mode}`); await ready();
    await page.evaluate((c) => { document.getElementById('code').value = c; }, readText(path.join(root, 'sim_tests', 'custom', 'parts_code.py'), 'utf8').replace('time.sleep(0.4)', 'time.sleep(1.5)'));
    await page.locator('[data-part="pot"] input[type=range]').evaluate((el) => { el.value = '3.3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('#run');
    await page.waitForFunction(() => /button True/.test(document.getElementById('console').textContent), null, { timeout: 15000 }).catch(() => {});
    const b = page.locator('[data-part="button"] button[data-control="Press"]');
    await b.scrollIntoViewIfNeeded();
    const box = await b.boundingBox();
    await page.mouse.move(box.x + 5, box.y + 5); await page.mouse.down();
    const ledWhile = await page.waitForFunction(() => document.querySelector('[data-part="led"] .part-led')?.dataset.on === 'true', null, { timeout: 5000 }).then(() => true).catch(() => false);
    await page.waitForFunction(() => /done|Error/.test(document.getElementById('console').textContent), null, { timeout: 15000 }).catch(() => {});
    await page.mouse.up();
    const px = await page.locator('[data-part="strip"] .part-pixels > span').first().getAttribute('data-rgb');
    const c = await page.evaluate(() => document.getElementById('console').textContent);
    if (!mode) {
        // The wiring view draws the parts (each pin once: out of the free header), the analyzer names their pins.
        const wiring = await page.evaluate(() => ({ parts: [...document.querySelectorAll('.mt-wiring .wr-part')].map((t) => t.textContent),
            header: [...document.querySelectorAll('.mt-wiring text')].map((t) => t.textContent).filter((t) => /^GP1[016]$/.test(t)).length,
            probes: [...new Set([...document.querySelectorAll('#analyzer select option')].map((o) => o.textContent))].filter((t) => /^(pin|wiper|data|SCL|SDA) · GP/.test(t)) }));
        check(['button (button)', 'led (led)', 'pot (potentiometer)', 'sensor (si7021, I2C 0x40)', 'strip (neopixel_strip)'].every((p) => wiring.parts.includes(p)) && wiring.header === 0
            && ['pin · GP10', 'pin · GP11', 'wiper · GP26', 'data · GP16'].every((n) => wiring.probes.some((t) => t.startsWith(n))),
            `the wiring view draws the parts (${wiring.parts.slice(-5).join(', ')}; their pins out of the header) and the analyzer names their pins (${wiring.probes.slice(0, 4).join(', ')})`);
    }
    check(/pot 1\.0/.test(c) && /button False/.test(c) && ledWhile && px === '255,0,0',
        `the Parts card (${mode ? 'page' : 'worker'} mode): the slider set the pot (${c.match(/pot [\d.]+/)?.[0]}), the held button read ${/button False/.test(c) ? 'pressed' : 'NOT pressed'}, the LED indicator ${ledWhile ? 'lit' : 'NOT lit'}, pixel 0 ${px}`);
}

// A FeatherWing's screen on the Parts card (both modes): the 3.5" TFT on a Feather RP2040, filled red by
// a program, drawn; pressed, its TSC2007 touched there, which the program reads over I2C and prints
// (tft_code.py); let go, released, which it prints too.  The press is made robust: the canvas is
// measured right before it, the test records that the canvas got the pointerdown, and presses once
// more if it didn't.  (It failed twice in Electron 45 with the waits at 10 s, "touched at nothing",
// though the worker's path works: the press had likely missed the canvas.)
const tftLink = await encodeCustomBoard(JSON.parse(readText(path.join(root, 'sim_tests', 'custom', 'tft-wing.json'), 'utf8')));
for (const mode of ['', '&worker=0']) {
    await page.goto(`${base}/board.html?safemodewait=0&custom=${tftLink}${mode}`); await ready();
    await page.evaluate((c) => { document.getElementById('code').value = c; }, readText(path.join(root, 'sim_tests', 'custom', 'tft_code.py'), 'utf8'));
    await page.click('#run');
    await page.waitForFunction(() => /drawn|Error/.test(document.getElementById('console').textContent), null, { timeout: 20000 }).catch(() => {});
    const canvas = page.locator('[data-part="wing"] canvas.part-display');
    await page.waitForFunction(() => { const c = document.querySelector('[data-part="wing"] canvas.part-display'); return c && c.getContext('2d').getImageData(240, 160, 1, 1).data[0] === 255; }, null, { timeout: 5000 }).catch(() => {});
    const centre = await canvas.evaluate((c) => Array.from(c.getContext('2d').getImageData(240, 160, 1, 1).data.slice(0, 3)).join(','));
    await canvas.scrollIntoViewIfNeeded();
    // Each pointerdown the canvas gets, where on it (fractions of its size).
    await canvas.evaluate((c) => {
        window.__wingDowns = [];
        c.addEventListener('pointerdown', (e) => { const r = c.getBoundingClientRect(); window.__wingDowns.push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]); });
    });
    let presses = 0, downs = [];
    for (; presses < 2 && downs.length === 0; presses++) {
        if (presses) await page.mouse.up();
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));   // layout settled
        const box = await canvas.boundingBox();                // measured right before the press
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.75);
        await page.mouse.down();
        downs = await page.evaluate(() => window.__wingDowns);
    }
    // (10 s for the touch and for the release to arrive: in the worker mode they cross to the worker
    // and back, and on a loaded machine 3 s wasn't always enough: "touched at nothing", once.)
    await page.waitForFunction(() => window.sim.devices.custom.wing.touch.point !== null, null, { timeout: 10000 }).catch(() => {});
    const point = await page.evaluate(() => window.sim.devices.custom.wing.touch.point);
    await page.waitForFunction(() => /touched at/.test(document.getElementById('console').textContent), null, { timeout: 10000 }).catch(() => {});
    await page.mouse.up();
    await page.waitForFunction(() => window.sim.devices.custom.wing.touch.point === null, null, { timeout: 10000 }).catch(() => {});
    const released = await page.evaluate(() => window.sim.devices.custom.wing.touch.point === null);
    await page.waitForFunction(() => /released|no touch/.test(document.getElementById('console').textContent), null, { timeout: 10000 }).catch(() => {});
    const out = await page.evaluate(() => document.getElementById('console').textContent);
    const saw = out.match(/touched at ([\d.]+) ([\d.]+)/), sawRelease = /released/.test(out);
    const near = (x, y) => Math.abs(x - 0.25) < 0.02 && Math.abs(y - 0.75) < 0.02;
    check(centre === '255,0,0' && downs.length > 0 && near(...downs[0]) && point && near(point.x, point.y) && released
        && saw && near(Number(saw[1]), Number(saw[2])) && sawRelease,
        `a FeatherWing's screen (${mode ? 'page' : 'worker'} mode): drawn red (${centre}); the canvas got the press (${downs.length ? downs[0].map((v) => v.toFixed(2)).join(', ') : 'NOT'}, ${presses === 1 ? 'first press' : 'pressed again'}); the page's copy touched at ${point ? `${point.x.toFixed(2)}, ${point.y.toFixed(2)}` : 'nothing'}, ${released ? 'released' : 'NOT released'}; the program read ${saw ? `"${saw[0]}"` : 'no touch'}${sawRelease ? ' and the release' : ', NOT the release'}`);
}

// The DVI monitor part on a Pico 2 W (picodvi), in worker mode and the page's: the picture the board sends out, on its
// 640x480 screen, doubled (the red bar at 80-239 x 200-219).  In worker mode its twin paints only if the page imported
// its module (DEVICE_MODULES: nine parts' weren't, their screens blank there).
const dviLink = await encodeCustomBoard(JSON.parse(readText(path.join(root, 'sim_tests', 'custom', 'dvi-monitor.json'), 'utf8')));
for (const mode of ['', '&worker=0']) {
    await page.goto(`${base}/board.html?safemodewait=0&custom=${dviLink}${mode}`); await ready();
    await page.evaluate((c) => { document.getElementById('code').value = c; }, readText(path.join(root, 'sim_tests', 'custom', 'dvi_code.py'), 'utf8'));
    await page.click('#run');
    await page.waitForFunction(() => /drawn|Error/.test(document.getElementById('console').textContent), null, { timeout: 20000 }).catch(() => {});
    const sel = '[data-part="mon"] canvas.part-display';
    await page.waitForFunction((s) => { const c = document.querySelector(s); return c && c.getContext('2d').getImageData(120, 205, 1, 1).data[0] === 255; }, sel, { timeout: 10000 }).catch(() => {});
    const px = await page.evaluate((s) => { const c = document.querySelector(s); if (!c) return null; const g = c.getContext('2d'); const at = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3)).join(','); return { size: [c.width, c.height], inside: at(120, 205), edge: at(238, 219), outside: at(242, 205), corner: at(20, 20) }; }, sel);
    check(px && px.size.join('x') === '640x480' && px.inside === '255,0,0' && px.edge === '255,0,0' && px.outside === '0,0,0' && px.corner === '0,0,0',
        `the DVI monitor (${mode ? 'page' : 'worker'} mode): 640x480, the red bar doubled exactly in place (${JSON.stringify(px)})`);
}
await app.close();
server.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
