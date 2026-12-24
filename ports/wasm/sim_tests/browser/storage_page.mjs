// The page's drive-size select (each board's CIRCUITPY as large as the real board's, and an option for a larger drive
// for testing, not board-like; the user, 2026-12-24): on the MagTag (960 KB), in a worker and not, the select there and
// on the board's drive by default (a 2 MB file the page puts there doesn't fit); set to the 32 MB drive, the page starts the board again,
// the kept drive's files copied onto the larger one (a line says so), and the file fits; set back, the files that fit
// copied onto the board's drive again, the line naming the one that didn't.  The stored choice and the board's kept
// drive are cleared before and after (Electron keeps its storage between runs).
//   ELECTRON_DIR=~/browser45 node sim_tests/browser/storage_page.mjs        (from ports/wasm; the MagTag built)
import { adoptNew } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import { launchBrowser } from './browser.mjs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (got !== undefined) console.log('   got:', JSON.stringify(got).slice(0, 900)); } };
const srv = spawn('python3', [path.join(root, 'tools/serve.py'), '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((resolve, reject) => {
    let out = '';
    srv.stdout.on('data', (d) => { out += d; const m = out.match(/localhost:(\d+)\//); if (m) resolve(+m[1]); });
    srv.on('exit', () => reject(new Error('tools/serve.py exited: ' + out)));
});
const base = `http://127.0.0.1:${port}`;
adoptNew('playwright-artifacts-');
const app = await launchBrowser({ root });
const page = await app.firstWindow();
await page.setViewportSize({ width: 1300, height: 1000 });
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const log = () => page.evaluate(() => window.sim.log.join(''));
let n = 0;
// A program run from the editor (the drive's code.py, saved and run), its answer tagged as its own.
const runTagged = async (lines) => {
    const tag = `T${++n}`;
    const src = lines.map((l) => l.replaceAll('TAG', tag)).join('\n') + '\n';
    await page.evaluate((s) => { const c = document.getElementById('code'); c.value = s; c.dispatchEvent(new Event('input')); }, src);
    await page.click('#run');
    await page.waitForFunction((t) => new RegExp(`${t} done`).test(window.sim.log.join('')), tag, { timeout: 30000 }).catch(() => {});
    return ((await log()).match(new RegExp(`${tag} [^\\n]*`, 'g')) || []).join('; ');
};
// The drive's size, as a program sees it.
const SIZE = ['import os', 's = os.statvfs("/")', 'print("TAG size", s[0] * s[2], "big", "big.bin" in os.listdir("/"))', 'print("TAG done")'];
const sizeOf = (out) => Number(/size (\d+)/.exec(out)?.[1]);
// A 2 MB file put on the drive by the page (as a computer copies one on): '' or why it couldn't be.
const putBig = () => page.evaluate(async () => {
    try { await sim.board.writeFile('/big.bin', new Uint8Array(2 * 1024 * 1024)); return ''; } catch (e) { return String(e.message || e); }
});
// The select changed: the page saves the drive and starts again (its load event asked for before the change starts it).
const setStorage = async (v) => {
    await Promise.all([page.waitForEvent('load', { timeout: 20000 }).catch(() => {}),
        page.evaluate((x) => { const s = document.getElementById('storage'); s.value = x; s.dispatchEvent(new Event('change')); }, v)]);
    await ready(); await page.waitForTimeout(800);
};
const clear = () => page.evaluate(async () => {
    try { localStorage.removeItem('cpwasm-storage'); } catch { /* none */ }
    await new Promise((r) => { const q = indexedDB.deleteDatabase('cpwasm-drive-images'); q.onsuccess = q.onerror = q.onblocked = () => r(); });
});
try {
    for (const w of ['', '&worker=0']) {
        const mode = w ? 'not in a worker' : 'in a worker';
        const url = `${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&demo=__drive__${w}`;
        await page.goto(url); await ready();
        await clear();
        await page.goto(url); await ready(); await page.waitForTimeout(800);
        const first = await page.evaluate(() => ({ value: document.getElementById('storage')?.value ?? null, disabled: document.getElementById('storage')?.disabled }));
        check(first.value === 'board' && !first.disabled, `${mode}: the drive-size select there, on the board's drive by default`, first);
        await page.evaluate(async () => { await sim.board.writeFile('/A Long File Name.txt', 'long name kept'); });
        const a = await runTagged(SIZE), noRoom = await putBig();
        check(sizeOf(a) > 900000 && sizeOf(a) <= 983040 && /the drive is full/.test(noRoom), `${mode}: the MagTag's own drive, 960 KB: a 2 MB file doesn't fit`, { a, noRoom });
        await page.waitForTimeout(2500);                 // (the save loop: writes settle, then the drive's stored)
        await setStorage('large');
        const note = await log();
        const kept = await page.evaluate(() => document.getElementById('storage').value);
        const fits = await putBig(), b = await runTagged(SIZE);
        check(kept === 'large' && /\[sim\] The drive kept for this board was 960 KB; its drive is 32 MB now, so its files were copied onto a fresh one\./.test(note)
            && sizeOf(b) > 32 * 1024 * 1024 * 0.98 && fits === '' && /big True/.test(b), `${mode}: set to the 32 MB drive: the board started again, the kept drive's files copied onto it (a line says so), and the 2 MB file fits`, { kept, note: note.slice(-600), fits, b });
        await page.waitForTimeout(2500);                 // (the 2 MB file stored with the drive)
        await setStorage('board');
        const note2 = await log();
        const long = await page.evaluate(async () => { const f = await sim.board.readFile('/A Long File Name.txt'); return f ? new TextDecoder().decode(f) : null; });
        const c = await runTagged(SIZE);
        check(/was 32 MB; its drive is 960 KB now, so its files were copied onto a fresh one; these didn't fit: \/big\.bin\./.test(note2)
            && long === 'long name kept' && sizeOf(c) <= 983040 && /big False/.test(c),
            `${mode}: set back: the files that fit copied onto the board's 960 KB drive (the long name kept), the line naming the one that didn't`, { note: note2.slice(-600), long, c });
        await clear();
    }
} finally {
    await app.close();
    srv.kill();
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
