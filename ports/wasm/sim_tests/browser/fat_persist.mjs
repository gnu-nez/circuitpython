// The page's kept drive on a FAT build (the MagTag's build): a file the
// page wrote survives a reload (the drive from the browser's own storage, js/fat-store.mjs), and a demo's
// files don't stay on it (back to the drive's code.py, the board starts again from the stored drive); its image the
// MagTag's CIRCUITPY, 960 KB.
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/fat_persist.mjs   (it serves the page itself)
import { adoptNew, tempDir } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import { launchBrowser } from './browser.mjs';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The page, served from the port's folder on a free port (as board_page.mjs serves it).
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
const url = `${base}/board.html?safemodewait=0&board=adafruit_magtag_2.9_grayscale&worker=0&demo=__drive__`;
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const text = (p) => page.evaluate(async (p) => { const b = await sim.board.readFile(p); return b ? new TextDecoder().decode(b) : null; }, p);
await page.goto(url); await ready(); await page.waitForTimeout(800);
await page.evaluate(async () => { await sim.board.writeFile('/persist.txt', 'kept across a reload'); });
await page.waitForTimeout(2500);                                   // the save loop: writes settle, then it's stored
await page.goto(url); await ready(); await page.waitForTimeout(800);
check(await text('/persist.txt') === 'kept across a reload', `a file the page wrote survives a reload (the drive from the browser's storage): "${await text('/persist.txt')}"`);
// A demo's files don't reach the kept drive: run a demo, then back to the drive's code.py.
const demos = await page.$$eval('#demo option', (o) => o.map((x) => x.value).filter((v) => v !== '__drive__'));
await page.selectOption('#demo', demos[0]); await page.click('#run'); await page.waitForTimeout(2500);
const duringDemo = await text('/code.py');
await page.selectOption('#demo', '__drive__');
await page.waitForURL(/demo=__drive__/, { timeout: 10000 }).catch(() => {}); await ready(); await page.waitForTimeout(800);
const after = await text('/code.py');
check(duringDemo !== null && after !== duringDemo && await text('/persist.txt') === 'kept across a reload', `after the demo "${demos[0]}", the drive's code.py is the kept one again (the demo's ${duringDemo?.length} bytes gone), and /persist.txt stayed`);
// Save to a file (the picker stands in a file in the browser's private files: the native dialog can't
// be clicked here), kept up to date; Download; Load; Copy to drive.
// Only where the browser has the file picker (Chrome, Edge): Firefox and Safari have none, and there the button stays
// hidden.  (WebKit's private files, the stand-in, failed there besides: "UnknownError".)
const native = await page.evaluate(() => ({ picker: typeof window.showSaveFilePicker === 'function', hidden: document.getElementById('driveImageSave').hidden }));
if (!native.picker) check(native.hidden, `"Save to a file": this browser has no file picker, and the button stays hidden (${native.hidden})`);
else {
await page.evaluate(() => { window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle('picked.img', { create: true }); });
await page.evaluate(() => document.getElementById('driveImageSave').hidden = false);
await page.click('#driveImageSave'); await page.waitForTimeout(600);
await page.evaluate(async () => { await sim.board.writeFile('/later.txt', 'written after the file was chosen'); });
await page.waitForTimeout(2500);
const picked = await page.evaluate(async () => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle('picked.img')).getFile(); const b = new Uint8Array(await f.arrayBuffer()); return { size: b.length, hasLater: new TextDecoder('latin1').decode(b).includes('written after the file was chosen') }; });
check(picked.size === 983040 && picked.hasLater, `"Save to a file": the image written there (${picked.size} bytes) and kept up to date (a later file in it: ${picked.hasLater})`);
}
// (Electron doesn't hand a page's downloads to the test: what the button would download is read
// from the link it clicks.)
const dl = await page.evaluate(async () => {
    let got = null; const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { got = { href: this.href, name: this.download }; };
    document.getElementById('driveImageDownload').click();
    // (The button awaits the drive's image before it clicks its link, which can take a while on a busy
    // machine: the stand-in stays until it's been clicked, or Electron would follow the link away.)
    for (let i = 0; i < 400 && !got; i++) await new Promise((r) => setTimeout(r, 50));
    if (got) HTMLAnchorElement.prototype.click = orig;
    const blob = await (await fetch(got.href)).blob();
    const b64 = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    return { name: got.name, b64 };
});
const { writeFileSync } = await import('node:fs');
const img = Buffer.from(dl.b64, 'base64');
check(img.length === 983040 && dl.name === 'CIRCUITPY-adafruit_magtag_2.9_grayscale.img', `Download: ${dl.name} (${img.length} bytes)`);
await page.evaluate(async () => { await sim.board.removeFile('/persist.txt'); }); await page.waitForTimeout(2500);
const loadImg = path.join(tempDir('fat-load-'), 'fat-load.img');   // (removed when the test exits, as its folder is)
writeFileSync(loadImg, img);
page.once('dialog', (d) => d.accept());
// (Loading an image reloads the page at the same URL: waiting for the URL passed at once, ready() could pass on the
// page before the reload and the next read run in the new one before its sim existed ("sim is not defined", 2 runs
// in 14).  The reload's load event, asked for before the load starts it.)
await Promise.all([page.waitForEvent('load', { timeout: 15000 }).catch(() => {}), page.setInputFiles('#driveImageLoad', loadImg)]);
await ready(); await page.waitForTimeout(800);
check(await text('/persist.txt') === 'kept across a reload', `Load: the downloaded image is the drive again (/persist.txt, removed since, is back: "${await text('/persist.txt')}")`);
await page.selectOption('#demo', demos[0]); await page.waitForTimeout(300);
await page.evaluate(() => { document.getElementById('code').value = '# copied, with an edit\nprint("copied demo")\n'; });
page.once('dialog', (d) => d.accept());
await page.click('#copyToDrive');
await page.waitForURL(/demo=__drive__/, { timeout: 10000 }).catch(() => {}); await ready(); await page.waitForTimeout(2000);
const copied = await page.evaluate(async () => (await sim.board.listFiles()).map((f) => f.path));
check(await text('/code.py') === '# copied, with an edit\nprint("copied demo")\n' && copied.some((p) => p.startsWith('/images/')), `Copy to drive: the edited demo's code.py and its files on the kept drive (${copied.filter((p) => !p.startsWith('/.')).join(' ')})`);
await page.waitForTimeout(1500);
await page.goto(url); await ready(); await page.waitForTimeout(800);
check(/copied demo/.test(await text('/code.py') || ''), 'the copied demo is still there after a reload');
await app.close();
server.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
