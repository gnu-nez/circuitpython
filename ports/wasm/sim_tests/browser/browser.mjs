// The browser the page tests drive.  Electron by default (Chromium, the engine of Chrome and Edge, which most
// visitors use: Electron 45's has JSPI), or with CPWASM_BROWSER another of Playwright's: firefox, webkit (Safari's
// engine) or chromium.  Those need Playwright's builds of them (npx playwright-core install firefox webkit;
// CI's "other browsers" job), or for chromium a Chrome given by CPWASM_BROWSER_PATH.
//
//   import { launchBrowser } from './browser.mjs';
//   const app = await launchBrowser({ root, args });      // args: Electron's switches (Chromium's for chromium)
//   const page = await app.firstWindow();
//   app.context()                    the browser context: addInitScript, on('console'), pages()
//   app.waitForEvent('window')       a new window (a popped-out card): Electron's event, the context's 'page'
//   await app.close();
//   BROWSER, ENGINE                  'electron' | 'firefox' | 'webkit' | 'chromium'; 'chromium' | 'firefox' | 'webkit'
//
// ELECTRON_DIR is the folder whose node_modules hold playwright-core (and electron, for Electron); by default the
// browser45 folder beside the repository, as before.
import path from 'node:path';
import { createRequire } from 'node:module';

export const BROWSER = process.env.CPWASM_BROWSER || 'electron';
export const ENGINE = BROWSER === 'electron' ? 'chromium' : BROWSER;
if (!['electron', 'firefox', 'webkit', 'chromium'].includes(BROWSER)) throw new Error(`CPWASM_BROWSER: ${BROWSER}? (electron, firefox, webkit or chromium)`);

export async function launchBrowser({ root = process.cwd(), args = [], dir = process.env.ELECTRON_DIR } = {}) {
    const require = createRequire(path.join(dir || path.join(root, '..', '..', '..', 'browser45'), 'package.json'));
    const pw = require('playwright-core');
    if (BROWSER === 'electron') {
        return pw._electron.launch({ executablePath: require('electron'),
            args: ['--no-sandbox', '--disable-gpu', ...args, path.join(root, 'sim_tests/browser/electron-main.cjs')] });
    }
    // The others: one context, its first page the size of electron-main.cjs's window; the microphone and camera
    // faked where the browser can (Firefox and Chromium; WebKit has no fake devices: its tests say so).
    const headless = process.env.CPWASM_HEADED !== '1';
    const options = { headless };
    if (BROWSER === 'firefox') options.firefoxUserPrefs = { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true };
    if (BROWSER === 'chromium') {
        options.args = ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...args];
        if (process.env.CPWASM_BROWSER_PATH) options.executablePath = process.env.CPWASM_BROWSER_PATH;
    }
    const browser = await pw[BROWSER].launch(options);
    const context = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
    const first = await context.newPage();
    return {
        browser,
        firstWindow: async () => first,
        context: () => context,
        windows: () => context.pages(),
        waitForEvent: (event, opts) => context.waitForEvent(event === 'window' ? 'page' : event, opts),
        close: () => browser.close(),
    };
}

// The browser's name and version, for the runner's journal and a test's first line.
export async function browserVersion(app) {
    if (BROWSER === 'electron') return `electron ${await (await app.firstWindow()).evaluate(() => navigator.userAgent.match(/Electron\/(\S+)/)?.[1] || '?')}`;
    return `${BROWSER} ${app.browser.version()}`;
}
