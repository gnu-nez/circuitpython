// The simulator as a download (tools/make_release.sh, what CI attaches to a published release), used as a downloader
// would: the zip's files (the start scripts, executable; the Windows one with its line endings; START-HERE.txt),
// unzipped, started with ./start-linux.sh (the browser it opens is the BROWSER environment variable's: here a command
// that says the address), and the page it serves: the front page with every board, each board running a program,
// cross-origin isolated (the logic analyzer's clock precise to about 5 µs), the library installer's index and the
// licence notices there, nothing missing and no page error; then the server stopped with Ctrl+C.
//   ELECTRON_DIR=~/browser45 node sim_tests/browser/release_page.mjs     (from ports/wasm; every target and mpy-cross built)
//   CPWASM_RELEASE_ZIP=path/to/the.zip ...                              (a zip already made: CI's release job checks its own)
import { adoptNew, tempDir } from '../tmpdir.mjs';      // (the zip's folders and Playwright's removed when it exits)
import { launchBrowser } from './browser.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOARDS } from '../../js/boards/index.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (got !== undefined) console.log('   got:', JSON.stringify(got).slice(0, 800)); } };
const stop = () => { console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)'); process.exit(failed ? 1 : 0); };

// The zip: the one given, or made now with one of the bundle's libraries (the whole bundle takes minutes).
let zip = process.env.CPWASM_RELEASE_ZIP;
if (zip) zip = path.resolve(zip);
else {
    const out = tempDir('release-out-');
    const made = spawnSync('bash', [path.join(root, 'tools/make_release.sh'), out, '--libraries', 'neopixel'], { cwd: root, encoding: 'utf8' });
    const last = (made.stdout.trim().split('\n').pop() || '').replace(out, '<tmp>');
    check(made.status === 0, `tools/make_release.sh made the zip (${last})`, made.stderr.slice(-800));
    if (made.status !== 0) stop();
    zip = path.join(out, readdirSync(out).find((f) => f.endsWith('.zip')));
}
const name = path.basename(zip, '.zip');

// What's in it: each entry's name and mode (zipfile: the Unix mode in the high 16 bits of its external attributes).
const listed = spawnSync('python3', ['-c', `import sys, zipfile
for i in zipfile.ZipFile(sys.argv[1]).infolist(): print('%o' % (i.external_attr >> 16), i.filename)`, zip], { encoding: 'utf8' });
const entries = new Map(listed.stdout.trim().split('\n').map((l) => { const [mode, ...f] = l.split(' '); return [f.join(' '), parseInt(mode, 8)]; }));
const want = ['START-HERE.txt', 'serve.py', 'start-linux.sh', 'start-macos.command', 'start-windows.bat', 'site/index.html', 'site/board.html',
    'site/licenses/NOTICES.txt', 'site/libraries/index.json'];
const absent = want.filter((f) => !entries.has(`${name}/${f}`));
const outside = [...entries.keys()].filter((f) => !f.startsWith(`${name}/`));
const notExec = ['serve.py', 'start-linux.sh', 'start-macos.command'].filter((f) => !((entries.get(`${name}/${f}`) || 0) & 0o100));
check(listed.status === 0 && absent.length === 0 && outside.length === 0 && notExec.length === 0 && !entries.has(`${name}/site/.nojekyll`),
    `the zip: everything in its folder ${name}/ (${entries.size} entries); START-HERE.txt, serve.py, the three start scripts and the site; the scripts and serve.py executable`,
    { absent, outside: outside.slice(0, 5), notExec, err: listed.stderr.slice(-300) });

// Unzipped as a downloader would (unzip gives the modes back; Python's zipfile doesn't, so they're set from the list).
const top = tempDir('release-');
if (spawnSync('unzip', ['-q', zip, '-d', top]).status !== 0) {
    spawnSync('python3', ['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, top]);
    for (const [f, mode] of entries) if (!f.endsWith('/') && mode) chmodSync(path.join(top, f), mode & 0o777);
}
const dir = path.join(top, name);
const text = (f) => { try { return readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
const bat = text('start-windows.bat'), here = text('START-HERE.txt');
const version = (here.match(/^Firmware: Adafruit CircuitPython (\S+)/m) || [])[1];
const boardsListed = BOARDS.filter((b) => here.includes(`  ${b.name}\n`)).length;
check(bat.includes('serve.py --open') && bat.split('\n').slice(0, -1).every((l) => l.endsWith('\r')) && text('start-linux.sh').includes('serve.py --open')
    && text('start-macos.command').includes('python3 serve.py --open') && here.startsWith(`CircuitPython WASM simulator (${name})`) && version
    && boardsListed === BOARDS.length && /python3 serve\.py --open/.test(here),
    `the start scripts run serve.py --open (start-windows.bat with Windows line endings); START-HERE.txt names the release, the firmware (${version}) and the ${boardsListed} boards`,
    { bat: bat.slice(0, 200), here: here.slice(0, 300) });

// Started with its Linux script, as a downloader would: the address it serves and opens (the BROWSER variable's
// command prints it).
const server = spawn(path.join(dir, 'start-linux.sh'), [], { cwd: top, env: { ...process.env, BROWSER: 'echo OPENED %s' }, stdio: ['ignore', 'pipe', 'pipe'] });
process.on('exit', () => { try { server.kill('SIGKILL'); } catch { /* gone */ } });   // (not left behind, whatever happens)
let said = '';
server.stdout.on('data', (d) => { said += d; });
server.stderr.on('data', (d) => { said += d; });
const started = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 15000);
    const look = () => { const m = said.match(/Serving (.+) on (http:\/\/localhost:(\d+)\/), cross-origin isolated/); const o = said.match(/OPENED (\S+)/);
        if (m && o) { clearTimeout(t); resolve({ root: m[1], url: m[2], opened: o[1] }); } };
    server.stdout.on('data', look); server.stderr.on('data', look);
    server.on('exit', () => { clearTimeout(t); resolve(null); });
});
check(started && started.root === path.join(dir, 'site') && started.opened === started.url,
    `./start-linux.sh: serves site/ cross-origin isolated on ${started?.url || '(nothing)'} and opens that in the browser`, { said: said.slice(0, 600) });
if (!started) { server.kill('SIGKILL'); stop(); }
const base = started.url;

adoptNew('playwright-artifacts-');
const app = await launchBrowser({ root });
const page = await app.firstWindow();
await page.setViewportSize({ width: 1300, height: 1000 });
const missing = [], errors = [];
// (A HEAD that finds nothing is the page looking for a board's firmware among its build locations: not missing.)
page.on('response', (r) => {
    if (r.status() >= 400 && r.request().method() !== 'HEAD' && !/favicon\.ico$/.test(r.url())) missing.push(`${r.status()} ${r.url().replace(base, '')}`);
});
page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const runs = async (tag) => {
    await page.evaluate((s) => { const c = document.getElementById('code'); c.value = s; c.dispatchEvent(new Event('input')); }, `print("${tag}", 6 * 7)\n`);
    await page.click('#run');
    return page.waitForFunction((t) => window.sim.log.join('').includes(`${t} 42`), tag, { timeout: 30000 }).then(() => true, () => false);
};
try {
    await page.goto(base);
    const links = await page.$$eval('a', (as) => as.map((a) => a.getAttribute('href')));
    check(BOARDS.every((b) => links.includes(`board.html?board=${encodeURIComponent(b.id)}`)) && links.includes('board.html') && links.includes('licenses/NOTICES.txt'),
        `the front page: "Open the simulator", each of the ${BOARDS.length} boards and the licence notices linked`, links);

    // The generic board on the page's own thread, then every board in the worker mode (the last, whose analyzer is
    // asked below: the worker's).
    let n = 0;
    for (const [id, mode] of [['generic', '&worker=0'], ...BOARDS.map((b) => [b.id, ''])]) {
        const before = missing.length + errors.length;
        await page.goto(`${base}board.html?board=${encodeURIComponent(id)}&safemodewait=0${mode}`);
        let ok = await ready().then(() => true, () => false);
        if (ok) ok = await runs(`REL${++n}`);
        const isolated = await page.evaluate(() => self.crossOriginIsolated);
        const extra = [...missing, ...errors].slice(before);
        check(ok && isolated && extra.length === 0,
            `${BOARDS.find((b) => b.id === id).name}${mode ? ' on the page\'s own thread' : ''}: runs a program, cross-origin isolated, nothing missing`, { ok, isolated, extra });
    }
    const got = await page.evaluate(async () => {
        const a = (op, ...x) => window.sim.board.analyzer(op, ...x);
        await a('start');
        const s = await a('status');
        const v = await a('view', [5], s.now - 1000, s.now, 200, {});
        await a('stop');
        const idx = await fetch('libraries/index.json').then((r) => r.json()).catch(() => null);
        const notices = await fetch('licenses/NOTICES.txt').then((r) => (r.ok ? r.text() : '')).catch(() => '');
        return { note: (v[0]?.notes || []).join(' | '), libraries: idx ? Object.keys(idx.libraries || {}).length : 0, neopixel: Boolean(idx?.libraries?.neopixel),
            notices: notices.includes('CircuitPython, MicroPython and this port') && notices.includes("The library installer's libraries") };
    });
    check(/precise here \(the page is cross-origin isolated\): about 5 µs/.test(got.note) && got.libraries > 0 && got.neopixel && got.notices,
        `the analyzer's clock precise (about 5 µs); the library installer's index (${got.libraries} libraries, neopixel among them); the notices`, got);
    check(missing.length === 0 && errors.length === 0, 'over the whole run: no GET answered 400 or above, no page error', { missing, errors });
} finally {
    await app.close();
}

// Ctrl+C stops it, at once and cleanly.
const exited = new Promise((resolve) => server.on('exit', (code, signal) => resolve({ code, signal })));
server.kill('SIGINT');
const end = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 5000))]);
if (!end) server.kill('SIGKILL');
check(end && end.code === 0, 'Ctrl+C stops the server (exit status 0)', end);
stop();
