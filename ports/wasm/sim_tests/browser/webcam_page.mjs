// sim_tests/browser/webcam_page.mjs — the OV5640 part's "Use webcam" on a Pico 2 W, in worker mode and the page's
// (more below, before the checks).
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/webcam_page.mjs   (it serves the page itself)
import { adoptNew } from '../tmpdir.mjs';      // (Playwright's temporary folder removed when it exits)
import { launchBrowser, ENGINE } from './browser.mjs';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The page, served from the port's folder on a free port (as magtag_page.mjs serves it).
import http from 'node:http';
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
const launch = () => launchBrowser({ root, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
// WebKit (Playwright's) has no fake camera: there the page's getUserMedia gives a canvas's stream instead, a red
// picture (Chromium and Firefox give their fake devices, the permission granted).
const camStandIn = () => {
    // (Playwright's WebKit may have no navigator.mediaDevices at all: there is no capture in it.  484's run: the
    // page got WebKit's own refusal, NotAllowedError, so the stand-in goes on the prototype too, and says whether
    // it was asked and what failed: window.__camStub.)
    window.__camStub = { calls: 0, error: null };
    const stub = async () => {
        window.__camStub.calls++;
        try {
            const c = document.createElement('canvas'), g = c.getContext('2d');
            c.width = 320; c.height = 240;
            c.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01';   // (in the page: WebKit captures a canvas it renders)
            document.body.append(c);
            let n = 0;
            const draw = () => { g.fillStyle = 'rgb(200, 40, 40)'; g.fillRect(0, 0, 320, 240); g.fillStyle = n++ % 2 ? '#c82828' : '#be2828'; g.fillRect(0, 0, 8, 8); };
            draw(); setInterval(draw, 50);
            return c.captureStream(20);
        } catch (e) { window.__camStub.error = String(e); throw e; }
    };
    if (typeof MediaDevices === 'function') MediaDevices.prototype.getUserMedia = stub;
    if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
    navigator.mediaDevices.getUserMedia = stub;
};

// The OV5640 part's "Use webcam" (js/ui/webcam.mjs) on a Pico 2 W, in worker mode and the page's, with Chromium's fake
// camera (--use-fake-device-for-media-stream; the permission granted, --use-fake-ui-for-media-stream): a program sets
// the camera to RGB565 160x120 over I2C, as adafruit_ov5640 does, and captures through CircuitPython's imagecapture
// twice a second, printing the mean colour.  The test pattern first; the webcam's picture after the click (the mean
// changes, the camera counts its frames); the pattern again after "Test pattern" (the white first bar).
//   ELECTRON_DIR=... xvfb-run -a node sim_tests/browser/webcam_page.mjs        (from ports/wasm, the Pico 2 W built)
let failed = 0, skipped = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
// (What the page said wrong, and its video's state, printed with a failing check: WebKit's camera gave no frames.)
const pageErrors = [];
const setUp = async (p) => {
    if (ENGINE === 'webkit') await p.addInitScript(camStandIn);
    p.on('pageerror', (e) => pageErrors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') pageErrors.push(`${m.type()}: ${m.text()}`); });
};
let app = await launch();
let page = await app.firstWindow();
await setUp(page);
const videoState = () => page.evaluate(() => { const v = document.querySelector('video'); const t = v?.srcObject?.getVideoTracks?.()[0];
    return { mediaDevices: Boolean(navigator.mediaDevices?.getUserMedia), stub: window.__camStub ?? null, track: t ? { state: t.readyState, muted: t.muted, enabled: t.enabled } : null,
    note: document.querySelector('[data-part="cam"] .part-note')?.textContent || '', video: v ? { readyState: v.readyState, paused: v.paused, size: `${v.videoWidth}x${v.videoHeight}` } : null }; });
const ready = () => page.waitForFunction(() => window.sim && /Ready/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
const { encodeCustomBoard } = await import('../../js/custom/board.mjs');
const link = await encodeCustomBoard({ format: 'cpwasm-custom-board/1', name: 'Pico 2 W with a camera', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'cam', type: 'ov5640', pins: { data0: 'GP6', pclk: 'GP3', vsync: 'GP0', href: 'GP2' } }] });
const code = `import board, busio, imagecapture, time
i2c = busio.I2C(board.GP5, board.GP4)
while not i2c.try_lock():
    pass
for reg, val in ((0x501F, 1), (0x4300, 0x61), (0x3808, 0), (0x3809, 160), (0x380A, 0), (0x380B, 120)):
    i2c.writeto(0x3C, bytes((reg >> 8, reg & 255, val)))
cap = imagecapture.ParallelImageCapture(data_pins=[getattr(board, "GP%d" % n) for n in range(6, 14)], clock=board.GP3, vsync=board.GP0, href=board.GP2)
buf = bytearray(160 * 120 * 2)
n = 0
while True:
    cap.capture(buf)
    r = g = b = k = 0
    for i in range(0, len(buf), 2 * 97):
        v = (buf[i] << 8) | buf[i + 1]
        r += v >> 11; g += (v >> 5) & 63; b += v & 31; k += 1
    n += 1
    print("frame", n, "mean", r * 255 // (31 * k), g * 255 // (63 * k), b * 255 // (31 * k), "first", hex((buf[0] << 8) | buf[1]))
    time.sleep(0.5)
`;
const lastMean = () => page.evaluate(() => { const m = [...document.getElementById('console').textContent.matchAll(/frame (\d+) mean (\d+) (\d+) (\d+) first (0x[0-9a-f]+)/g)].pop(); return m ? { n: +m[1], mean: [+m[2], +m[3], +m[4]], first: m[5] } : null; });
const waitFrames = async (after, more = 2) => { await page.waitForFunction(([a, k]) => { const m = [...document.getElementById('console').textContent.matchAll(/frame (\d+) mean/g)].pop(); return m && +m[1] >= a + k; }, [after, more], { timeout: 20000 }).catch(() => {}); return lastMean(); };
// Playwright's WebKit plays only the first camera stream in a browser: 487's run, the modes page, worker, page again,
// gave frames in the first alone, whichever mode; after it no video got any, a fresh one on a fresh canvas stream
// included, the page's timers running freely and the board paused or not (WebKitGTK 2.52 here plays them all, the
// page navigated between them).  So in WebKit each mode has a browser of its own.
const MODES = ['', '&worker=0'];
// Where WebKit's video gets no frame, still: a fresh video on a fresh canvas stream beside it (is the page's media at
// all working?), the main thread's timers meanwhile (is it starved?), and, in the page mode, the same with the board's
// loop paused (does the VM on the page's thread hold the video back?).
const mediaLook = (pageMode) => page.evaluate(async (pageMode) => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const timers = async (ms) => { let n = 0, max = 0, last = performance.now(); const end = last + ms;
        while (performance.now() < end) { await wait(0); const t = performance.now(); max = Math.max(max, t - last); last = t; n++; } return { n, maxGapMs: Math.round(max) }; };
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = 64; c.height = 48; c.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01';
    document.body.append(c);
    let k = 0;
    const draw = setInterval(() => { g.fillStyle = `rgb(${(k++ * 37) % 256}, 0, 0)`; g.fillRect(0, 0, 64, 48); }, 50);
    const cam = document.querySelector('video');          // (the webcam's, before the fresh one is added)
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.srcObject = c.captureStream(20); v.style.cssText = c.style.cssText;
    document.body.append(v);
    v.play().catch(() => {});
    const out = { running: { timers: await timers(3000), fresh: v.readyState, cam: cam?.readyState ?? null } };
    if (pageMode) {
        sim.board.pause();
        out.paused = { timers: await timers(3000), fresh: v.readyState, cam: cam?.readyState ?? null };
        sim.board.resume();
    }
    clearInterval(draw); v.srcObject.getTracks().forEach((t) => t.stop()); v.remove(); c.remove();
    return out;
}, pageMode);
for (const [pass, mode] of MODES.entries()) {
    const label = `${mode ? 'page' : 'worker'} mode`;
    if (ENGINE === 'webkit' && pass > 0) { await app.close(); app = await launch(); page = await app.firstWindow(); await setUp(page); }
    await page.goto(`${base}/board.html?safemodewait=0&custom=${link}${mode}`); await ready();
    await page.evaluate((c) => { document.getElementById('code').value = c; }, code);
    await page.click('#run');
    const pattern = await waitFrames(0, 2);
    await page.click('[data-part="cam"] button[data-control="Use webcam"]');
    // The webcam's first frame given to the camera, waited for up to 20 s (485's run: WebKit's page mode had none
    // after about 3 s, its video still without data; WebKitGTK 2.52 here gives one within a second in both modes):
    // how long it took is said.
    const clicked = Date.now();
    const firstFrame = await page.waitForFunction(() => (sim.devices.custom.cam.webcamFrames || 0) > 0, null, { timeout: 20000 }).then(() => Date.now() - clicked, () => null);
    const cam = await waitFrames((await lastMean())?.n ?? (pattern ? pattern.n : 0), 3);
    const frames = await page.evaluate(() => sim.devices.custom.cam.webcamFrames || 0);
    const state = await videoState();
    // (Before "Test pattern" stops the webcam: its video is looked at too.)
    const look = frames === 0 && (ENGINE === 'webkit' || process.env.CPWASM_MEDIA_LOOK) ? await mediaLook(Boolean(mode)).catch((e) => String(e)) : null;
    await page.click('[data-part="cam"] button[data-control="Test pattern"]');
    await page.waitForTimeout(500);
    const back = await waitFrames(cam ? cam.n : 0, 3);
    const differ = pattern && cam && pattern.mean.some((v, i) => Math.abs(v - cam.mean[i]) > 20);
    const ok = pattern && pattern.first === '0xffff' && differ && frames > 0 && back && back.first === '0xffff';
    if (!ok) console.log(`   the page: ${JSON.stringify(state)}; its errors: ${pageErrors.join(' | ') || 'none'}`);
    // (Where the browser itself can't give the stand-in a stream, Playwright's WebKit: no camera to test with, said
    // and skipped; the page then says why beside the button, and that is checked.)
    if (!ok && ENGINE === 'webkit' && state.stub && (state.stub.calls === 0 || state.stub.error)) {
        skipped++;
        check(Boolean(state.note), `(${label}) no camera stream in this browser to test with (the stand-in ${state.stub.calls ? `failed: ${state.stub.error}` : 'never asked: the browser refused first'}); the page says so beside the button: "${state.note}"`);
        continue;
    }
    if (look) console.log(`   the page's media: ${JSON.stringify(look)}`);
    check(ok,
        `the webcam as the camera's picture (${label}): pattern mean ${pattern && pattern.mean}, webcam mean ${cam && cam.mean} (${frames} frames given, the first ${firstFrame === null ? 'not within 20 s' : `${(firstFrame / 1000).toFixed(1)} s after the click`}), the pattern again (first ${back && back.first})`);
}
await app.close();
server.close();
console.log(failed ? `== FAILED (${failed} failed)` : skipped === MODES.length ? '== skipped: no camera stream in this browser to test the webcam with (Playwright\'s WebKit)' : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
