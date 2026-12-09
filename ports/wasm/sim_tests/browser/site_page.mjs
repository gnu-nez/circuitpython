// The simulator as a website (tools/make_site.sh, what CI publishes to GitHub Pages), served as GitHub Pages serves it:
// a plain static server, no cross-origin isolation headers, the site in a subfolder (/circuitpython/).  Checked: the
// front page lists every board with its link; every board opens from the site and runs a program; nothing the page
// loads is missing (no GET answered 400 or above, no page error); the library installer's index, a board's
// modules.json and the PyPortal's debug build are there; the licence notices are, linked from the front page; and
// the page is not cross-origin isolated, as on Pages.
//   ELECTRON_DIR=~/browser45 node sim_tests/browser/site_page.mjs        (from ports/wasm; every target and mpy-cross built)
import { adoptNew, tempDir } from '../tmpdir.mjs';      // (the site's folder and Playwright's removed when it exits)
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createReadStream, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOARDS } from '../../js/boards/index.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (got !== undefined) console.log('   got:', JSON.stringify(got).slice(0, 600)); } };

// The site, with two of the bundle's libraries (the whole bundle takes minutes; its index is the same kind).
const top = tempDir('site-');
const made = spawnSync('bash', [path.join(root, 'tools/make_site.sh'), path.join(top, 'circuitpython'), '--libraries', 'neopixel'],
    { cwd: root, encoding: 'utf8' });
check(made.status === 0, `tools/make_site.sh made the site (${(made.stdout.trim().split('\n').pop() || '').replace(top, '<tmp>')})`, made.stderr.slice(-600));
if (made.status !== 0) { console.log('== FAILED (1 failed)'); process.exit(1); }

// A plain static server, as GitHub Pages: the files and their types, nothing more.
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json',
    '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.bmp': 'image/bmp',
    '.py': 'text/plain', '.mpy': 'application/octet-stream', '.css': 'text/css', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(top, path.normalize(p));
    let st = null; try { st = statSync(f); } catch { /* none */ }
    if (!f.startsWith(top) || !st || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'content-length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}/circuitpython/`;

const require = createRequire(path.join(process.env.ELECTRON_DIR || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
const { _electron: electron } = require('playwright-core');
adoptNew('playwright-artifacts-');
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', path.join(root, 'sim_tests/browser/electron-main.cjs')] });
const page = await app.firstWindow();
await page.setViewportSize({ width: 1300, height: 1000 });
const missing = [], errors = [];
// (A HEAD that finds nothing is the page looking for a board's firmware among its build locations, the first that
// exists: the generic board's make default, build-browser, before build-browser-sdk34.  Not a missing file.)
page.on('response', (r) => {
    if (r.status() >= 400 && r.request().method() !== 'HEAD' && !/favicon\.ico$/.test(r.url())) missing.push(`${r.status()} ${r.url().replace(site, '')}`);
});
page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
try {
    await page.goto(site);
    const links = await page.$$eval('a', (as) => as.map((a) => a.getAttribute('href')));
    const all = BOARDS.every((b) => links.includes(`board.html?board=${encodeURIComponent(b.id)}`));
    check(all && links.includes('board.html'), `the front page: "Open the simulator" and each of the ${BOARDS.length} boards linked`, links);

    let n = 0;
    for (const b of BOARDS) {
        const before = missing.length + errors.length;
        await page.goto(`${site}board.html?board=${encodeURIComponent(b.id)}&safemodewait=0`);
        let ok = true;
        try { await ready(); } catch { ok = false; }
        const tag = `SITE${++n}`;
        if (ok) {
            await page.evaluate((s) => { const c = document.getElementById('code'); c.value = s; c.dispatchEvent(new Event('input')); }, `print("${tag}", 6 * 7)\n`);
            await page.click('#run');
            ok = await page.waitForFunction((t) => window.sim.log.join('').includes(`${t} 42`), tag, { timeout: 30000 }).then(() => true, () => false);
        }
        const isolated = await page.evaluate(() => self.crossOriginIsolated);
        const extra = [...missing, ...errors].slice(before);
        check(ok && !isolated && extra.length === 0,
            `${b.name}: opens from the site and runs a program (not cross-origin isolated, as on Pages; nothing missing)`, { ok, isolated, extra });
    }
    const got = await page.evaluate(async () => {
        const st = async (u, m = 'GET') => { try { return (await fetch(u, { method: m })).status; } catch { return 0; } };
        const idx = await fetch('libraries/index.json').then((r) => r.json()).catch(() => null);
        return { index: idx && Object.keys(idx.libraries || {}).length, modules: await st('build-adafruit_magtag_2.9_grayscale-browser/modules.json'),
            debug: await st('build-adafruit_pyportal-debug/circuitpython.wasm', 'HEAD'), debuginfo: await st('build-raspberry_pi_pico2_w-browser/circuitpython.debuginfo.wasm', 'HEAD') };
    });
    // The licence notices: linked from the front page, naming what the builds compiled in, with their texts.
    const lic = await page.evaluate(async () => {
        const r = await fetch('licenses/NOTICES.txt'); const t = r.ok ? await r.text() : '';
        const texts = await Promise.all(['texts/LICENSE.txt', 'texts/lib_tinyusb_LICENSE.txt', 'texts/LICENSES_wasi-libc_musl-COPYRIGHT.txt',
            'texts/LICENSES_Apache-2.0.txt'].map(async (f) => (await fetch('licenses/' + f)).status));
        return { status: r.status, names: ['CircuitPython, MicroPython and this port', 'wasi-libc', 'TinyUSB', 'Mbed TLS', 'Helix MP3 decoder',
            "picolibc 1.8.8's libm", 'Espressif ESP-IDF headers', 'Python libraries frozen', "The library installer's libraries", 'neopixel: MIT']
            .filter((n) => !t.includes(n)), texts };
    });
    check(links.includes('licenses/NOTICES.txt') && lic.status === 200 && lic.names.length === 0 && lic.texts.every((s) => s === 200),
        "the licence notices: linked from the front page, naming the components compiled in and the installer's libraries, their texts there", lic);
    check(got.index > 0 && got.modules === 200 && got.debug === 200 && got.debuginfo === 200,
        `the library installer's index (${got.index} libraries), a board's modules.json, the PyPortal's debug build and a debug-info build are there`, got);
    check(missing.length === 0 && errors.length === 0, 'over the whole run: no GET answered 400 or above, no page error', { missing, errors });
} finally {
    await app.close();
    server.close();
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
