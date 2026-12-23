// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// sim_tests/survey/survey.mjs — run Adafruit Learning Guide programs on a
// simulated board and sort what happens.  The method follows cp-desktop-lab's
// tools/survey_learning_guides.py (MIT, Vladimir Smitka): copy each project
// with the libraries it imports, give it made-up settings, run it for a few
// seconds, classify the outcome.
//
//   node sim_tests/survey/survey.mjs --guides DIR --bundle LIBDIR --out OUT
//        [--board adafruit_magtag_2.9_grayscale] [--panel ssd1680|il0373]
//        [--seconds 20] [--only PATTERN] [--list FILE] [--redo] [--net standins] [--no-sd]
//
//   --net standins: the network on, answered by the stand-ins (js/net/standins.mjs): each result
//           records the requests the stand-ins answered and the hosts it asked for that have none
//           (no_standin), and the report ranks those hosts by how many guides need them.
//
//   DIR     a checkout of adafruit/Adafruit_Learning_System_Guides (the
//           projects to run: every folder with a code.py, filtered by --only)
//   LIBDIR  the lib/ folder of an Adafruit CircuitPython Bundle (py or mpy)
//   OUT     results: one JSON per project (kept, so a run can resume), the
//           display image of each, and report.md / results.json
//
// Outcomes: runs (still running, in deep sleep, or finished cleanly),
// missing-module (a CircuitPython module the port lacks), missing-library
// (not in the bundle), archived-library (one Adafruit archived: the detail
// names what replaced it), missing-device (an I2C/SPI device not modeled),
// needs-network, missing-asset (a file the guide's folder doesn't include),
// error (any other exception).

import { readFileSync } from 'node:fs';
import { readdir, readFile, writeFile, mkdir, rm, cp, stat } from 'node:fs/promises';
import path from 'node:path';
import { attachI2CPart, attachWing } from '../../js/devices/sensors.mjs';
import { SSD1306 } from '../../js/devices/ssd1306.mjs';
import { SSD1327 } from '../../js/devices/ssd1327.mjs';
import { MCP2515 } from '../../js/devices/mcp2515.mjs';
import { DS18B20 } from '../../js/devices/ds18b20.mjs';
import { Simulator, BOARDS } from '../../mcp/simulator.mjs';
import { encodePng, PANEL_PALETTES } from '../../mcp/png.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
}, []));
const GUIDES = path.resolve(args.guides), BUNDLE = path.resolve(args.bundle), OUT = path.resolve(args.out);
const BOARD = args.board || 'adafruit_magtag_2.9_grayscale', PANEL = args.panel || 'ssd1680';
const SECONDS = Number(args.seconds || 20);   // long enough for guides that sleep before their first slide
const NET = typeof args.net === 'string' ? args.net : null;   // a network backend for the guides (standins)

// CircuitPython modules that guides import and this port doesn't have yet.
const NETWORK_MODULES = new Set(['wifi', 'socketpool', 'ssl', 'ipaddress', 'mdns', 'espnow', 'adafruit_requests', 'adafruit_ntp']);
// Libraries Adafruit archived (so no longer in the bundle) and what replaced them: a guide that imports
// one gets the replacement named, as its code needs updating, not a library installing.
const ARCHIVED_LIBRARIES = {
    adafruit_lsm303: 'adafruit_lsm303_accel and adafruit_lsm303dlh_mag (for the LSM303DLH; for the newer LSM303AGR, adafruit_lsm303agr_mag or adafruit_lis2mdl)',
};
const IMPORT = /^\s*(?:import\s+([\w., ]+)|from\s+([\w.]+)\s+import\b)/gm;

function importsOf(source) {
    const names = new Set();
    for (const m of source.matchAll(IMPORT)) {
        if (m[2]) { if (!m[2].startsWith('.')) names.add(m[2].split('.')[0]); }
        else for (const part of m[1].split(',')) names.add(part.trim().split(/\s+/)[0].split('.')[0]);
    }
    return names;
}

let bundleIndex = null;
async function bundle() {
    if (!bundleIndex) {
        bundleIndex = new Map();
        for (const e of await readdir(BUNDLE, { withFileTypes: true })) {
            const name = e.isDirectory() ? e.name : e.name.replace(/\.(py|mpy)$/, '');
            bundleIndex.set(name, path.join(BUNDLE, e.name));
        }
    }
    return bundleIndex;
}

async function pyFiles(p) {
    const s = await stat(p);
    if (!s.isDirectory()) return p.endsWith('.py') ? [p] : [];
    const out = [];
    for (const e of await readdir(p)) out.push(...await pyFiles(path.join(p, e)));
    return out;
}

/** The bundle libraries a project needs, following imports inside the libraries too. */
async function librariesFor(sources) {
    const index = await bundle();
    const needed = new Set(), queue = [];
    for (const src of sources) for (const n of importsOf(src)) queue.push(n);
    while (queue.length) {
        const n = queue.pop();
        if (needed.has(n) || !index.has(n)) continue;
        needed.add(n);
        for (const f of await pyFiles(index.get(n))) for (const m of importsOf(await readFile(f, 'utf8'))) queue.push(m);
    }
    return needed;
}

// A made-up value for a setting a guide reads: a real one where the name has a well-known meaning
// (a time zone the services accept, a place), else "survey-<name>".
const madeUp = (k) => (/time_?zone|^tz$/i.test(k) ? 'America/New_York' : /^lat(itude)?$|_lat(itude)?$/i.test(k) ? '40.7128'
    : /^lon(g|gitude)?$|_lon(g|gitude)?$/i.test(k) ? '-74.0060' : /zip/i.test(k) ? '10001'
    : /key/i.test(k) ? Buffer.from(`survey-${k.toLowerCase()}`).toString('base64')     // (a key is valid base64: Azure's signs with it)
    : `survey-${k.toLowerCase()}`);
const SETTINGS = `# Made up by the survey: no real network or accounts.
CIRCUITPY_WIFI_SSID = "survey-ssid"
CIRCUITPY_WIFI_PASSWORD = "survey-password"
ADAFRUIT_AIO_USERNAME = "survey"
ADAFRUIT_AIO_KEY = "aio_survey"
AIO_USERNAME = "survey"
AIO_KEY = "aio_survey"
TIMEZONE = "America/New_York"
`;
const SECRETS = `# Made up by the survey: no real network or accounts.
secrets = {"ssid": "survey-ssid", "password": "survey-password", "aio_username": "survey",
           "aio_key": "aio_survey", "timezone": "America/New_York", "openweather_token": "x",
           "openweather_location": "New York, US"}
`;

function classify(consoleText, state, libsMissing) {
    const tb = consoleText.lastIndexOf('Traceback (most recent call last):');
    if (tb < 0) {
        if (state.deepSleep) return { outcome: 'runs', detail: `deep sleep until ${state.deepSleep}` };
        if (state.running) return { outcome: 'runs', detail: 'still running' };
        return { outcome: 'runs', detail: 'finished' };
    }
    // (Not the lines CircuitPython prints after the program ends: "Code done
    // running." and the REPL prompt.)
    const lines = consoleText.slice(tb).split('\n').map((l) => l.trim()).filter(Boolean)
        .filter((l) => !/^Code done running\.|^Press any key to enter the REPL/.test(l));
    const last = lines.find((l, i) => i > 0 && /^[A-Za-z_.]*(Error|Exception|Exit|Interrupt|Request)\b/.test(l)) || lines[lines.length - 1];
    const where = [...lines].reverse().find((l) => l.startsWith('File ')) || '';
    const mod = last.match(/^ImportError: no module named '([\w.]+)'/);
    if (mod) {
        const name = mod[1].split('.')[0];
        if (NETWORK_MODULES.has(name)) return { outcome: 'needs-network', detail: last, where };
        if (ARCHIVED_LIBRARIES[name]) return { outcome: 'archived-library', detail: `${last}: Adafruit archived ${name}; its replacements are ${ARCHIVED_LIBRARIES[name]}`, where };
        if (libsMissing.has(name)) return { outcome: 'missing-library', detail: last, where };
        return { outcome: 'missing-module', detail: last, where };
    }
    if (/Errno 19|OSError: 19\b|No I2C device|No such device|ENODEV/.test(last)) return { outcome: 'missing-device', detail: last, where };
    // A file the guide expects on the drive but its folder in the guides
    // repository doesn't include (fonts, images, other projects to load).
    if (/No such file|ENOENT|Errno (2|44)\]/.test(last) || /^ImportError: no module named '\//.test(last)) {
        return { outcome: 'missing-asset', detail: last, where };
    }
    if (/wifi|socket|network|ConnectionError|radio|Name or service not known|\(-2,/i.test(last)) return { outcome: 'needs-network', detail: last, where };
    return { outcome: 'error', detail: last, where };
}

// --standins: make stand-in files for assets a guide's folder doesn't include
// (standins.mjs), before the run for names its code mentions, and again for
// files a run failed to open, up to 3 runs.
const STANDINS = Boolean(args.standins);
import { standIn, assetsMentioned, STANDIN_TYPES } from './standins.mjs';

async function addStandIns(drive, names, made, display, { replace = false } = {}) {
    for (const name of names) {
        const rel = name.replace(/^\/+/, '');
        if (!STANDIN_TYPES.some((t) => rel.toLowerCase().endsWith(t))) continue;
        const target = path.join(drive, rel);
        if (!replace) { try { await stat(target); continue; } catch { /* missing: make one */ } }
        const data = standIn(rel, display);
        if (!data) continue;
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, data);
        made.push(rel);
    }
}

async function runProject(rel, made = [], round = 1, opts = {}) {
    // A list entry may name a guide's other program (e.g. PyPortal_Calculator/
    // titano_code.py): its folder becomes the drive, with that file as code.py,
    // as the guide says to rename it.
    const program = rel.endsWith('.py') ? path.basename(rel) : null;
    const projectDir = path.join(GUIDES, program ? path.dirname(rel) : rel);
    const drive = path.join(OUT, 'drive');
    await rm(drive, { recursive: true, force: true });
    await cp(projectDir, drive, { recursive: true });
    if (program) await cp(path.join(projectDir, program), path.join(drive, 'code.py'));
    const display = { ...(BOARD.startsWith('adafruit_magtag') ? { width: 296, height: 128 } : BOARD === 'adafruit_pyportal' ? { width: 320, height: 240 } : BOARD === 'adafruit_pyportal_titano' ? { width: 480, height: 320 } : {}), ...opts };
    if (made.length) await addStandIns(drive, made, [], display, { replace: true });      // a rerun keeps the stand-ins made so far
    const sources = [];
    for (const f of await pyFiles(drive)) sources.push(await readFile(f, 'utf8'));
    const all = sources.join('\n');
    // Made-up settings: the usual Wi-Fi and Adafruit IO names, plus every
    // other name the code reads with os.getenv() (an API token, a location).
    try { await stat(path.join(drive, 'settings.toml')); } catch {
        // (Not a name the code reads with a default, getenv("x", "NY"): left unset, as a reader who
        // doesn't set it, so the code's own default applies.)
        const withDefault = new Set([...all.matchAll(/getenv\(\s*["']([A-Za-z_][A-Za-z0-9_-]*)["']\s*,/g)].map((m) => m[1]));
        const extra = [...new Set([...all.matchAll(/getenv\(\s*["']([A-Za-z_][A-Za-z0-9_-]*)["']/g)].map((m) => m[1]))]
            .filter((k) => !withDefault.has(k))
            .filter((k) => !new RegExp(`^${k}\\s*=`, 'm').test(SETTINGS))
            .map((k) => `${k} = "${madeUp(k)}"`);
        await writeFile(path.join(drive, 'settings.toml'), SETTINGS + extra.join('\n') + '\n');
    }
    // secrets.py (the older guides): the usual names, plus every other key the code reads from it.
    if (/\bsecrets\b/.test(all)) {
        try { await stat(path.join(drive, 'secrets.py')); } catch {
            const keys = [...new Set([...all.matchAll(/secrets(?:\[\s*|\.get\(\s*)["']([^"']+)["']/g)].map((m) => m[1]))]
                .filter((k) => !new RegExp(`"${k}"\\s*:`).test(SECRETS));
            const more = keys.length ? `secrets.update({${keys.map((k) => `"${k}": "${madeUp(k)}"`).join(', ')}})\n` : '';
            await writeFile(path.join(drive, 'secrets.py'), SECRETS + more);
        }
    }
    const index = await bundle();
    // A module the guide imports that's in neither its folder nor the bundle,
    // but in a folder beside it (the Spirit Board's Titano version uses the
    // PyPortal folder's spirit_board.py): copy it, as the guide says to.
    {
        const index = await bundle();
        const parent = path.dirname(projectDir);
        const siblings = (await readdir(parent, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => path.join(parent, e.name));
        for (const n of new Set(sources.flatMap((src) => [...importsOf(src)]))) {
            if (index.has(n)) continue;
            try { await stat(path.join(drive, n + '.py')); continue; } catch { /* not in the guide's folder */ }
            for (const dir of siblings) {
                try {
                    await stat(path.join(dir, n + '.py'));
                    await cp(path.join(dir, n + '.py'), path.join(drive, n + '.py'));
                    sources.push(await readFile(path.join(drive, n + '.py'), 'utf8'));
                    made.push(`copied ${path.basename(dir)}/${n}.py (beside the guide)`);
                    break;
                } catch { /* not there */ }
            }
        }
    }
    const libs = await librariesFor(sources);
    await mkdir(path.join(drive, 'lib'), { recursive: true });
    for (const n of libs) await cp(index.get(n), path.join(drive, 'lib', path.basename(index.get(n))), { recursive: true });
    const wanted = new Set([...sources.flatMap((s) => [...importsOf(s)])]);
    const libsMissing = new Set([...wanted].filter((n) => !index.has(n) && /^adafruit_|^circuitpython_/.test(n)));

    if (STANDINS) await addStandIns(drive, sources.flatMap(assetsMentioned), made, display);
    // A guide that uses an SD card (mounts /sd) gets one with two stand-in
    // images at its top and in images/, as slideshows expect, and two MP3s, as
    // players do (sdcardio's card
    // is the /.sdcard folder).
    // An image folder a guide reads (IMAGE_ROOT = "/img", the POV poi's /img/<name>/*.bmp)
    // that the repository doesn't hold: a folder with two stand-in BMPs.
    for (const m of all.matchAll(/^[A-Z_]*(?:IMAGE|IMG|BMP)[A-Z_]*\s*=\s*["'](\/[\w-]+)["']/gm)) {
        const dir = m[1].slice(1);
        try { await stat(path.join(drive, dir)); } catch {
            await addStandIns(drive, [`${dir}/default/standin-1.bmp`, `${dir}/default/standin-2.bmp`], made, display);
        }
    }
    if (STANDINS && /["']\/sd["'\/]/.test(all) && !made.some((f) => f.startsWith('.sdcard/'))) {
        await mkdir(path.join(drive, 'sd'), { recursive: true });
        await addStandIns(drive, ['.sdcard/standin-1.bmp', '.sdcard/standin-2.bmp', '.sdcard/images/standin-1.bmp', '.sdcard/images/standin-2.bmp', '.sdcard/standin-1.mp3', '.sdcard/standin-2.mp3'], made, display);
    }
    // A guide that ships unsafe_boot.py asks for it to be renamed boot.py (CIRCUITPY writable by the code,
    // as it saves to the drive): done here, so it runs at the board's start, as on the board.
    try { await stat(path.join(drive, 'boot.py')); } catch {
        try { await cp(path.join(drive, 'unsafe_boot.py'), path.join(drive, 'boot.py')); made.push('boot.py (the guide\'s unsafe_boot.py)'); } catch { /* none */ }
    }
    // The PyPortals: a card in the SD slot (the drive's .sdcard folder), as the guides that fetch pictures
    // ask for (adafruit_pyportal saves each to /sd; with no card it can't: "Insert an SD card").  --no-sd: none.
    // (And any board whose guide uses an SD card itself: sdcardio, adafruit_sdcard, as its hardware has one.)
    if ((BOARD.startsWith('adafruit_pyportal') || /\bsdcardio\b|adafruit_sdcard/.test(all)) && !args['no-sd']) {
        await mkdir(path.join(drive, '.sdcard'), { recursive: true });
        await mkdir(path.join(drive, 'sd'), { recursive: true });      // (the mount point, which CircuitPython makes on a fresh drive)
    }
    const sim = new Simulator({ board: BOARD, drive, boardOptions: BOARD.startsWith('adafruit_magtag') ? { panel: PANEL } : {},
        network: NET ? { backend: NET, ioFeedsExist: true, guideFile: (rel) => { try { return readFileSync(path.join(args.guides, rel)); } catch { return null; } } } : null });
    await sim.start();
    // External sensors a guide's code uses (D7: attach what it needs), on the
    // board's I2C bus: the STEMMA Soil Sensor, the MCP9600 thermocouple amplifier.
    const scl = BOARDS[BOARD]?.pins?.scl;
    if (/moisture_read\(/.test(all)) { attachI2CPart(sim.bus, 'soil', { scl }); made.push('part: soil sensor (0x36)'); }
    if (/adafruit_mcp9600|MCP9600\(/.test(all)) { attachI2CPart(sim.bus, 'mcp9600', { scl }); made.push('part: MCP9600 (0x67)'); }
    // A guide that makes its own I2C bus on other pins (busio.I2C(board.GP1, board.GP0), the Pico guides'):
    // its parts answer on any bus (by address alone), so the guide's own bus finds them.
    const ownBus = /busio\.I2C\(\s*board\.(?!SCL\b|STEMMA)/.test(all);
    const partScl = ownBus ? undefined : scl;
    for (const [lib, part] of [['adafruit_si7021', 'si7021'], ['adafruit_max1704x', 'max17048'], ['adafruit_stcc4', 'stcc4'], ['adafruit_ahtx0', 'aht20'], ['adafruit_mcp9808', 'mcp9808'], ['adafruit_pcf8523', 'pcf8523'], ['adafruit_aw9523', 'aw9523']]) {
        if (all.includes(lib)) { attachI2CPart(sim.bus, part, { scl: partScl }); made.push(`part: ${part}`); }
    }
    // An SSD1306 OLED (adafruit_displayio_ssd1306), at the address and height the code gives.
    if (all.includes('adafruit_displayio_ssd1306')) {
        const address = Number((/device_address\s*=\s*(0x3[cCdD])/.exec(all) || [])[1] || 0x3C), height = Number((/SSD1306\([^)]*height\s*=\s*(\d+)/s.exec(all) || [])[1] || 64);
        sim.bus.addI2C(address, new SSD1306({ width: 128, height }), partScl === undefined ? {} : { bus: partScl });
        made.push(`part: SSD1306 128x${height} (0x${address.toString(16)})`);
    }
    // IS31FL3731 matrices (adafruit_is31fl3731): one at each address the code names, on each I2C bus it
    // makes (by their SCL pins, named directly or through a name: I2C1_SCL = board.GP19), so the same
    // addresses on two buses (Little Connection Machine's eight) don't meet.
    if (all.includes('adafruit_is31fl3731')) {
        const named = Object.fromEntries([...all.matchAll(/^\s*(\w+)\s*=\s*board\.GP(\d+)/gm)].map((m) => [m[1], Number(m[2])]));
        const scls = [...new Set([...all.matchAll(/busio\.I2C\(\s*(?:board\.GP(\d+)|(\w+))/g)].map((m) => (m[1] ? Number(m[1]) : named[m[2]])).filter((n) => n !== undefined))];
        const addrs = [...new Set([...all.matchAll(/address\s*=\s*(0x7[4-7])/g)].map((m) => Number(m[1])))];
        for (const a of addrs.length ? addrs : [0x74]) for (const b of scls.length ? scls : [undefined]) attachI2CPart(sim.bus, 'is31fl3731', { scl: b, address: a });
        made.push(`part: IS31FL3731 x${(addrs.length || 1) * (scls.length || 1)}`);
    }
    // An MCP2515 CAN controller (adafruit_mcp2515) on the chip select the code makes (cs = DigitalInOut(board.GPn)).
    const can = /\bcs\s*=\s*DigitalInOut\(\s*board\.(?:GP)?(\d+)/.exec(all);
    if (all.includes('adafruit_mcp2515') && can) {
        const dev = new MCP2515({ cs: Number(can[1]) }); sim.bus.addSPI(dev); sim.bus.addPinDevice(dev);
        made.push(`part: MCP2515 (CS GP${can[1]})`);
    }
    // An SSD1327 grayscale OLED (adafruit_ssd1327), at the address the code gives.
    if (all.includes('adafruit_ssd1327')) {
        const address = Number((/device_address\s*=\s*(0x3[cCdD])/.exec(all) || [])[1] || 0x3D);
        sim.bus.addI2C(address, new SSD1327(), partScl === undefined ? {} : { bus: partScl });
        made.push(`part: SSD1327 (0x${address.toString(16)})`);
    }
    // A DS18B20 on the pin the code's OneWireBus names (adafruit_ds18x20).
    const ow = /OneWireBus\(\s*board\.GP(\d+)/.exec(all);
    if (all.includes('adafruit_ds18x20') && ow) { sim.bus.addOneWire(Number(ow[1]), new DS18B20()); made.push(`part: DS18B20 (GP${ow[1]})`); }
    if (/Seesaw\([^)]*0x50/s.test(all) || /0x50[^\n]*[Gg]amepad|[Gg]amepad[^\n]*0x50/.test(all)) { attachI2CPart(sim.bus, 'gamepad', { scl }); made.push('part: Mini I2C Gamepad (0x50)'); }
    // A TFT Gizmo on a Circuit Playground: its SPI on SCL (clock) and SDA, CS RX, D/C TX.
    const cpPins = BOARDS[BOARD]?.pins;
    if (/tft_gizmo|TFT_Gizmo/.test(all) && cpPins?.touch?.A6 !== undefined) {
        attachWing(sim.bus, 'tft_gizmo', { cs: cpPins.touch.A6, dc: cpPins.touch.A7 ?? cpPins.touch.TX, clock: cpPins.scl });
        made.push('part: TFT Gizmo');
    }
    // FeatherWings, on the Feather's D9 (CS) and D10 (D/C), as the guides wire them.
    const fp = BOARDS[BOARD]?.pins;
    if (fp?.d9 !== undefined) {
        if (all.includes('adafruit_hx8357')) { attachWing(sim.bus, 'tft35', { cs: fp.d9, dc: fp.d10, clock: fp.sck, scl }); made.push('part: 3.5" TFT FeatherWing'); }
        else if (all.includes('adafruit_tsc2007')) { attachI2CPart(sim.bus, 'tsc2007', { scl }); made.push('part: TSC2007'); }
        // A LoRa Radio FeatherWing, on the D pins the guide wires its CS, IRQ and RST jumpers to.
        const wire = (name) => (all.match(new RegExp(`\\b${name}\\s*=\\s*digitalio\\.DigitalInOut\\(board\\.D(\\d+)\\)`, 'i')) || [])[1];
        if (/adafruit_tinylora|adafruit_rfm9x/.test(all) && wire('cs') && !/board\.RFM_CS/.test(all)) {
            const pin = (d) => (d === undefined ? null : fp[`d${d}`] ?? null);
            attachWing(sim.bus, 'lorawing', { cs: pin(wire('cs')), dc: pin(wire('irq')), busy: pin(wire('rst') ?? wire('reset')), clock: fp.sck });
            made.push(`part: LoRa Radio FeatherWing (CS D${wire('cs')})`);
        }
        if (all.includes('adafruit_ssd1683')) { attachWing(sim.bus, 'eink42', { cs: fp.d9, dc: fp.d10, clock: fp.sck }); made.push('part: 4.2" e-ink'); }
    }
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: SECONDS * 1000, until: () => sim.state().phase !== 'code' && sim.state().uptimeS > 1 });
    const sleeps = sim.sleepReport();         // each time.sleep() against the clock (port/vm_abort.c)
    const state = sim.state();
    const consoleText = sim.readConsole({ all: true });
    sim.close();
    const outcome = classify(consoleText, state, libsMissing);
    if (STANDINS && outcome.outcome === 'missing-asset' && round < 3) {
        const before = made.length;
        await addStandIns(drive, sim.missingFiles, made, display);
        if (made.length > before) return runProject(rel, made, round + 1, opts);
    }
    // A stand-in image of the wrong size: the code wants an exact height (the
    // POV poi's images are as high as its LED strip: 36 pixels) or width.
    const size = /must be exactly (\d+) pixels (high|wide)/.exec(outcome.detail || '');
    if (STANDINS && made.some((f) => /\.bmp$/i.test(f)) && size && round < 4 && !opts[size[2] === 'high' ? 'height' : 'width']) {
        const want = { ...opts, [size[2] === 'high' ? 'height' : 'width']: Number(size[1]) };
        if (size[2] === 'high' && !want.width) want.width = 64;
        if (size[2] === 'wide' && !want.height) want.height = 64;
        return runProject(rel, made, round + 1, want);
    }
    // A stand-in sprite sheet the program cuts into tiles: a whole number of
    // tiles (the code's tile_width x tile_height, 4 across).
    if (STANDINS && made.some((f) => /\.bmp$/i.test(f)) && /Tile (width|height) must exactly divide/.test(outcome.detail || '') && !opts.tiles) {
        const tw = Number((all.match(/tile_width\s*=\s*(\d+)/) || [])[1] || 16), th = Number((all.match(/tile_height\s*=\s*(\d+)/) || [])[1] || tw);
        return runProject(rel, made, round + 1, { ...opts, tiles: true, width: tw * 4, height: th });
    }
    // A stand-in image of the wrong kind: the code wants 24-bit color.
    if (STANDINS && made.some((f) => /\.bmp$/i.test(f)) && /24-bit/.test(outcome.detail || '') && !display.bits) {
        return runProject(rel, made, round + 1, { ...opts, bits: 24 });
    }
    const result = { project: rel, board: BOARD, panel: PANEL, seconds: SECONDS, libraries: [...libs].sort(),
        ...outcome, ...(made.length ? { standins: made } : {}), ...(sleeps ? { sleeps } : {}), refreshes: sim.devices.panel?.refreshCount ?? null,
        console_tail: consoleText.split('\n').slice(-25).join('\n') };
    if (NET) {
        result.requests = [...consoleText.matchAll(/\[net\] stand-in (GET|POST|PUT|PATCH|DELETE|HEAD) (\S+) -> (\d+)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
        result.no_standin = [...new Set([...consoleText.matchAll(/\[net\] stand-in no stand-in for (\S+?):? it doesn't resolve/g)].map((m) => m[1]))];
    }
    if (sim.devices.display?.frame && sim.devices.display.updates > 1) {      // a TFT (the PyPortal's ILI9341)
        const d = sim.devices.display;
        const img = `${rel.replace(/[\\/]/g, '__')}.png`;
        await writeFile(path.join(OUT, 'images', img), encodePng(d.width, d.height, (x, y) => d.rgb(x, y), 1));
        result.image = `images/${img}`;
    }
    if (sim.devices.panel?.refreshCount) {
        const { width, height, levels } = sim.devices.panel.landscape();
        const img = `${rel.replace(/[\\/]/g, '__')}.png`;
        await writeFile(path.join(OUT, 'images', img), encodePng(width, height, (x, y) => PANEL_PALETTES.exact[levels[y * width + x]], 2));
        result.image = `images/${img}`;
    }
    return result;
}

async function main() {
    await mkdir(path.join(OUT, 'results'), { recursive: true });
    await mkdir(path.join(OUT, 'images'), { recursive: true });
    const projects = [];
    async function walk(d) {
        for (const e of await readdir(path.join(GUIDES, d), { withFileTypes: true })) {
            if (e.name.startsWith('.')) continue;
            const rel = path.join(d, e.name);
            if (e.isDirectory()) await walk(rel);
            else if (e.name === 'code.py') projects.push(d);
        }
    }
    await walk('');
    const only = args.only ? new RegExp(args.only, 'i') : null;
    // --list FILE: only the projects named in FILE (one folder, or folder/program.py, per line).
    const listed = args.list ? new Set((await readFile(args.list, 'utf8')).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) : null;   // (# lines: comments
    // A listed guide program other than code.py (folder/other.py) is run too.
    const extra = listed ? [...listed].filter((l) => l.endsWith('.py')) : [];
    const todo = [...projects.filter((p) => (!only || only.test(p)) && (!listed || listed.has(p))), ...extra].sort();
    for (const rel of todo) {
        const file = path.join(OUT, 'results', `${rel.replace(/[\\/]/g, '__')}.json`);
        if (!args.redo) { try { await stat(file); continue; } catch { /* not done yet */ } }
        let r;
        try { r = await runProject(rel); } catch (e) { r = { project: rel, outcome: 'survey-error', detail: String(e.message || e) }; }
        await writeFile(file, JSON.stringify(r, null, 2));
        console.log(`${r.outcome.padEnd(16)} ${rel}  ${r.detail || ''}`);
    }
    await report();
}

async function report() {
    const results = [];
    for (const f of (await readdir(path.join(OUT, 'results'))).sort()) results.push(JSON.parse(await readFile(path.join(OUT, 'results', f), 'utf8')));
    const counts = {};
    for (const r of results) counts[r.outcome] = (counts[r.outcome] || 0) + 1;
    const lines = [`# Learning Guide survey: ${BOARD} (${PANEL}), ${SECONDS} s each`, '',
        `${results.length} programs. ` + Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(', '), '',
        ...(results.some((r) => r.standins) ? [`${results.filter((r) => r.standins).length} ran with stand-in files for assets their folders don't include (images, sounds, fonts: sim_tests/survey/standins.mjs).`, ''] : []),
        '| Project | Outcome | Detail | Refreshes |', '|---|---|---|---|'];
    for (const r of results) {
        const detail = ((r.detail || '') + (r.standins ? ` (stand-ins: ${r.standins.join(', ')})` : '')).replace(/\|/g, '\\|');
        lines.push(`| ${r.project} | ${r.outcome} | ${detail}${r.image ? ` ([display](${r.image}))` : ''} | ${r.refreshes ?? ''} |`);
    }
    // The sleep checks: guides whose time.sleep() ended early (a simulator bug,
    // as the slideshow's once was) or well past its time.
    const odd = results.filter((r) => r.sleeps && (r.sleeps.early || r.sleeps.late));
    const slept = results.filter((r) => r.sleeps?.count).length;
    lines.push('', `## Sleep checks`, '', `${slept} programs slept (time.sleep()); ${odd.length} had a sleep end early or late.`);
    if (odd.length) {
        lines.push('', '| Project | sleeps | early (worst ms) | late (worst ms) |', '|---|---|---|---|');
        for (const r of odd) lines.push(`| ${r.project} | ${r.sleeps.count} | ${r.sleeps.early} (${r.sleeps.worstEarlyMs}) | ${r.sleeps.late} (${r.sleeps.worstLateMs}) |`);
    }
    if (NET) {
        const need = new Map();
        for (const r of results) for (const h of r.no_standin || []) need.set(h, [...(need.get(h) || []), r.project]);
        lines.push('', `## Network (${NET})`, '', `${results.filter((r) => (r.requests || []).length).length} programs had requests answered; ${need.size} hosts have no stand-in yet:`, '');
        lines.push('| Host | Programs |', '|---|---|');
        for (const [h, ps] of [...need].sort((a, b) => b[1].length - a[1].length)) lines.push(`| ${h} | ${ps.length}: ${ps.join(', ')} |`);
        lines.push('', '| Project | Requests answered |', '|---|---|');
        for (const r of results) if ((r.requests || []).length) lines.push(`| ${r.project} | ${[...new Set(r.requests)].join('; ')} |`);
    }
    await writeFile(path.join(OUT, 'report.md'), lines.join('\n') + '\n');
    await writeFile(path.join(OUT, 'results.json'), JSON.stringify({ board: BOARD, panel: PANEL, seconds: SECONDS, counts, results }, null, 2));
    console.log(`== ${results.length} programs: ${JSON.stringify(counts)}`);
}

await main();
process.exit(0);
