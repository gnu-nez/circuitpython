// The page's memory select (the memory model's option to run without the board's memory limits, not board-like; the
// user, 2026-11-30): on the CPX (a 21 KB pool), in a worker and not, the select there and on the board's memory by
// default (a 1 MB bytearray raises MemoryError, as on the board); set to no memory limits, the running board takes 1 MB;
// after a reload, the choice remembered (the browser's storage, cpwasm-memory) and applied.  The stored choice is
// cleared before and after (Electron keeps its storage between runs).
//   ELECTRON_DIR=~/browser45 node sim_tests/browser/memory_page.mjs        (from ports/wasm; the CPX built)
import { adoptNew } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (got !== undefined) console.log('   got:', JSON.stringify(got)); } };
const srv = spawn('python3', [path.join(root, 'tools/serve.py'), '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((resolve, reject) => {
    let out = '';
    srv.stdout.on('data', (d) => { out += d; const m = out.match(/localhost:(\d+)\//); if (m) resolve(+m[1]); });
    srv.on('exit', () => reject(new Error('tools/serve.py exited: ' + out)));
});
const base = `http://127.0.0.1:${port}`;
const require = createRequire(path.join(process.env.ELECTRON_DIR || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
const { _electron: electron } = require('playwright-core');
adoptNew('playwright-artifacts-');
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', path.join(root, 'sim_tests/browser/electron-main.cjs')] });
const page = await app.firstWindow();
await page.setViewportSize({ width: 1300, height: 1000 });
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
let n = 0;
// Run a program that tries 1 MB, tagged so each run's answer is its own (the page's log keeps every run's output).
const tryMegabyte = async () => {
    const tag = `T${++n}`;
    const src = `try:\n    b = bytearray(1000000)\n    print("${tag} fits")\nexcept MemoryError:\n    print("${tag} MemoryError")\n`;
    await page.evaluate((s) => { const c = document.getElementById('code'); c.value = s; c.dispatchEvent(new Event('input')); }, src);
    await page.click('#run');
    const re = `${tag} (fits|MemoryError)`;
    await page.waitForFunction((r) => new RegExp(r).test(window.sim.log.join('')), re, { timeout: 30000 }).catch(() => {});
    return (await page.evaluate((r) => (window.sim.log.join('').match(new RegExp(r)) || [])[1] || null, re));
};
const setMemory = (v) => page.evaluate((x) => { const s = document.getElementById('memory'); s.value = x; s.dispatchEvent(new Event('change')); }, v);
try {
    for (const w of ['', '&worker=0']) {
        const mode = w ? 'not in a worker' : 'in a worker';
        const url = `${base}/board.html?safemodewait=0&board=circuitplayground_express${w}`;
        await page.goto(url); await ready();
        await page.evaluate(() => { try { localStorage.removeItem('cpwasm-memory'); } catch { /* none */ } });
        await page.goto(url); await ready();
        const first = await page.evaluate(() => document.getElementById('memory')?.value ?? null);
        check(first === 'board', `${mode}: the memory select there, on the board's memory by default`, first);
        const a = await tryMegabyte();
        check(a === 'MemoryError', `${mode}: with the board's memory, a 1 MB bytearray raises MemoryError (the CPX's 21 KB pool)`, a);
        await setMemory('unlimited');
        const b = await tryMegabyte();
        check(b === 'fits', `${mode}: set to no memory limits, the running board takes 1 MB`, b);
        await page.goto(url); await ready();
        const kept = await page.evaluate(() => document.getElementById('memory').value);
        const c = await tryMegabyte();
        check(kept === 'unlimited' && c === 'fits', `${mode}: after a reload, the choice remembered and applied (${kept}, ${c})`, { kept, c });
        await setMemory('board');
        await page.evaluate(() => { try { localStorage.removeItem('cpwasm-memory'); } catch { /* none */ } });
    }
} finally {
    await app.close();
    srv.kill();
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
