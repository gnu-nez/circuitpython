// The page served cross-origin isolated by tools/serve.py, and not (its --no-isolation, as `python3 -m http.server`):
// it works the same either way and never depends on it (DECISIONS D37).  In each: crossOriginIsolated as the server
// made it; a program runs, in the worker and on the page (worker=0); a card pops out into a window of its own (a blank
// window the page writes, which isolation must leave working); the analyzer's note on a plain pin says the browser
// clock's precision (about 5 us isolated, about 0.1 ms not).  And the recording window, the user's setting: set to 30 s,
// the recorder keeps 30 s (its event cap unchanged, a memory guard), and a reload remembers it.
//   ELECTRON_DIR=... node sim_tests/browser/isolation_page.mjs        (from ports/wasm, the generic browser build built)
import { adoptNew } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; if (got !== undefined) console.log('   got:', JSON.stringify(got)); } };
async function serve(isolated) {
    const p = spawn('python3', [path.join(root, 'tools/serve.py'), '0', ...(isolated ? [] : ['--no-isolation'])], { stdio: ['ignore', 'pipe', 'inherit'] });
    const port = await new Promise((resolve, reject) => {
        let out = '';
        p.stdout.on('data', (d) => { out += d; const m = out.match(/localhost:(\d+)\//); if (m) resolve(+m[1]); });
        p.on('exit', () => reject(new Error('tools/serve.py exited: ' + out)));
    });
    return { proc: p, base: `http://127.0.0.1:${port}` };
}
const require = createRequire(path.join(process.env.ELECTRON_DIR || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
const { _electron: electron } = require('playwright-core');
adoptNew('playwright-artifacts-');      // (Playwright's own folder for this app: removed when the test exits)
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--disable-gpu', path.join(root, 'sim_tests/browser/electron-main.cjs')] });
const page = await app.firstWindow();
await page.setViewportSize({ width: 1300, height: 1000 });
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const runPrints = async (src, re) => {
    await page.evaluate((s) => { const c = document.getElementById('code'); c.value = s; c.dispatchEvent(new Event('input')); }, src);
    await page.click('#run');
    return page.waitForFunction((r) => new RegExp(r).test(window.sim.log.join('')), re.source, { timeout: 20000 }).then(() => true, () => false);
};
for (const isolated of [true, false]) {
    const { proc, base } = await serve(isolated);
    const mode = isolated ? 'isolated (tools/serve.py)' : 'not isolated (--no-isolation)';
    try {
        const ran = {};
        for (const w of ['', '&worker=0']) {
            await page.goto(`${base}/board.html?safemodewait=0&board=generic${w}`); await ready();
            ran[w ? 'page' : 'worker'] = { coi: await page.evaluate(() => globalThis.crossOriginIsolated), out: await runPrints('print("six times seven", 6 * 7)\n', /six times seven 42/) };
        }
        check(ran.worker.coi === isolated && ran.page.coi === isolated && ran.worker.out && ran.page.out, `${mode}: crossOriginIsolated ${isolated}, a program runs in the worker and on the page`, ran);
        await page.goto(`${base}/board.html?safemodewait=0&board=generic`); await ready();
        const [win] = await Promise.all([app.waitForEvent('window', { timeout: 15000 }).catch(() => null), page.click('.card-pop').catch(() => null)]);
        const popped = win ? await win.evaluate(() => document.body && document.body.children.length > 0).catch(() => false) : false;
        if (win) await win.close().catch(() => {});
        check(popped, `${mode}: a card pops out into a window of its own, with its content`);
        const notes = await page.evaluate(async () => {
            const a = (op, ...x) => window.sim.board.analyzer(op, ...x);
            await a('start');
            const s = await a('status');
            const v = await a('view', [5], s.now - 1000, s.now, 200, {});
            await a('stop');
            return (v[0]?.notes || []).join(' | ');
        });
        check(isolated ? /precise here \(the page is cross-origin isolated\): about 5 µs/.test(notes) : /coarsened here to about 0\.1 ms/.test(notes),
            `${mode}: the analyzer's note on a plain pin says the browser clock's precision`, notes);
        if (isolated) {
            await page.evaluate(() => { const s = document.querySelector('.la-keep'); s.value = '30'; s.dispatchEvent(new Event('change')); });
            await page.waitForTimeout(300);
            const st = await page.evaluate(() => window.sim.board.analyzer('status'));
            await page.reload(); await ready(); await page.waitForTimeout(500);
            const after = await page.evaluate(async () => ({ shown: document.querySelector('.la-keep').value, rec: (await window.sim.board.analyzer('status')).seconds,
                title: document.querySelector('.la-rec').title }));
            check(st.seconds === 30 && st.maxEvents === 2000000 && after.shown === '30' && after.rec === 30 && /last 30 seconds are kept, or the last 2,000,000 changes/.test(after.title),
                'the recording window: set to 30 s, the recorder keeps 30 s (its event cap still 2,000,000), and a reload remembers it', { st, after });
        }
    } finally {
        proc.kill();
    }
}
await app.close();
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
